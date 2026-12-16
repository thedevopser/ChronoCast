import type { GoalsConfig } from '../config/schema.js';
import type { CounterState } from '../counter/counter-state.js';
import type { DomainEventType } from '../events/domain-event.js';
import type { HistoryEntry, SupportEntry } from '../history/event-history-service.js';
import type { ManualActionEntry } from '../history/manual-action-entry.js';
import { supportPoints } from './support-points.js';

export interface SupportCounts {
  readonly subs: number;
  readonly resubs: number;
  readonly giftedSubs: number;
  readonly bits: number;
  readonly commands: number;
}

export type CreditedSeconds = Readonly<Record<DomainEventType | 'total', number>>;

export interface Contributor {
  readonly userId: string;
  readonly userName: string;
  readonly points: number;
}

export interface SubathonSummary {
  readonly active: boolean;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly durationMs: number;
  readonly counts: SupportCounts;
  readonly creditedSeconds: CreditedSeconds;
  readonly manualAddedSeconds: number;
  readonly manualRemovedSeconds: number;
  readonly contributors: readonly Contributor[];
  readonly totalPoints: number;
}

export interface SummaryInput {
  readonly entries: readonly HistoryEntry[];
  readonly counter: CounterState;
  readonly now: number;
  readonly goals: GoalsConfig;
}

// L'identifiant que le mappeur EventSub donne aux dons anonymes : personne à remercier.
const ANONYMOUS_USER_ID = 'anonymous';

// La source des tests de l'overlay d'avant le chantier 1 : de faux soutiens, jamais comptés.
const TEST_SOURCE = 'manual';

const NO_COUNTS: SupportCounts = { subs: 0, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 };

const NO_CREDIT: CreditedSeconds = { sub: 0, resub: 0, gift: 0, bits: 0, command: 0, total: 0 };

const EMPTY_SUMMARY: SubathonSummary = {
  active: false,
  startedAt: null,
  endedAt: null,
  durationMs: 0,
  counts: NO_COUNTS,
  creditedSeconds: NO_CREDIT,
  manualAddedSeconds: 0,
  manualRemovedSeconds: 0,
  contributors: [],
  totalPoints: 0,
};

function quantityOf(entry: SupportEntry): number {
  return typeof entry.detail === 'number' && entry.detail > 0 ? entry.detail : 0;
}

function countSupport(counts: SupportCounts, entry: SupportEntry): SupportCounts {
  switch (entry.type) {
    case 'sub':
      return { ...counts, subs: counts.subs + 1 };
    case 'resub':
      return { ...counts, resubs: counts.resubs + 1 };
    case 'gift':
      return { ...counts, giftedSubs: counts.giftedSubs + quantityOf(entry) };
    case 'bits':
      return { ...counts, bits: counts.bits + quantityOf(entry) };
    case 'command':
      return { ...counts, commands: counts.commands + 1 };
  }
}

function creditSupport(credited: CreditedSeconds, entry: SupportEntry): CreditedSeconds {
  if (!entry.applied) {
    return credited;
  }
  return {
    ...credited,
    [entry.type]: credited[entry.type] + entry.rewardSeconds,
    total: credited.total + entry.rewardSeconds,
  };
}

function manualSeconds(entry: ManualActionEntry): { added: number; removed: number } {
  const { gesture } = entry;
  if (gesture.action === 'counter.add') {
    return { added: gesture.seconds, removed: 0 };
  }
  if (gesture.action === 'counter.remove') {
    return { added: 0, removed: gesture.seconds };
  }
  if (gesture.action === 'overlay.test') {
    return { added: gesture.rewardSeconds, removed: 0 };
  }
  return { added: 0, removed: 0 };
}

interface RankedContributor extends Contributor {
  readonly firstSeenAt: number;
}

// Le classement est propre à un calcul : il s'enrichit sur place plutôt que d'être recopié à
// chaque soutien, ce qui coûterait cher sur un subathon de plusieurs milliers de lignes.
function rank(ranking: Map<string, RankedContributor>, entry: SupportEntry, points: number): void {
  if (entry.userId === ANONYMOUS_USER_ID) {
    return;
  }

  const known = ranking.get(entry.userId);
  ranking.set(entry.userId, {
    userId: entry.userId,
    userName: entry.userName,
    points: (known?.points ?? 0) + points,
    firstSeenAt: known?.firstSeenAt ?? entry.recordedAt,
  });
}

function byGenerosityThenSeniority(left: RankedContributor, right: RankedContributor): number {
  return right.points - left.points || left.firstSeenAt - right.firstSeenAt;
}

function isCountedSupport(entry: HistoryEntry): entry is SupportEntry {
  return entry.kind === 'support' && entry.source !== TEST_SOURCE;
}

/**
 * Ce que le subathon en cours a produit, recalculé à chaque lecture depuis l'historique : rien
 * n'est maintenu ni persisté. Les points de chaque soutien sont ceux de la barre, jamais un cumul
 * converti après coup.
 */
export function summarizeSubathon(input: SummaryInput): SubathonSummary {
  const { counter, now, goals } = input;
  const { startedAt } = counter;

  if (startedAt === null) {
    return EMPTY_SUMMARY;
  }

  const endedAt = counter.finishedAt;
  const entries = input.entries.filter((entry) => entry.recordedAt >= startedAt);

  let counts = NO_COUNTS;
  let creditedSeconds = NO_CREDIT;
  let manualAddedSeconds = 0;
  let manualRemovedSeconds = 0;
  let totalPoints = 0;
  const ranking = new Map<string, RankedContributor>();

  for (const entry of entries) {
    if (entry.kind === 'action') {
      const manual = manualSeconds(entry);
      manualAddedSeconds += manual.added;
      manualRemovedSeconds += manual.removed;
      continue;
    }

    if (!isCountedSupport(entry)) {
      continue;
    }

    const points = supportPoints(entry, goals);
    counts = countSupport(counts, entry);
    creditedSeconds = creditSupport(creditedSeconds, entry);
    totalPoints += points;
    rank(ranking, entry, points);
  }

  const contributors = [...ranking.values()]
    .filter((contributor) => contributor.points > 0)
    .sort(byGenerosityThenSeniority)
    .map(({ userId, userName, points }) => ({ userId, userName, points }));

  return {
    active: true,
    startedAt,
    endedAt,
    durationMs: Math.max(0, (endedAt ?? now) - startedAt),
    counts,
    creditedSeconds,
    manualAddedSeconds,
    manualRemovedSeconds,
    contributors,
    totalPoints,
  };
}
