import type { DomainEventType } from '../events/domain-event.js';
import type { HistoryEntry, SupportEntry } from '../history/event-history-service.js';
import type { ManualActionEntry } from '../history/manual-action-entry.js';
import { summarizeSubathon, type Contributor, type SummaryInput } from './subathon-summary.js';

export type SupporterType = Exclude<DomainEventType, 'command'>;

export interface SupporterLine {
  readonly id: string;
  readonly userName: string;
  readonly type: SupporterType;

  // Les bits donnés, ou les subs offerts ; rien pour un abonnement, dont le tier ne se montre pas.
  readonly amount: number | null;
}

export interface SupportersFeed {
  readonly recent: readonly SupporterLine[];
  readonly top: readonly Contributor[];
}

// Ce que la page reçoit au plus pour chaque bloc ; elle n'en affiche que le nombre réglé.
export const SUPPORTERS_FEED_SIZE = 10;

const TEST_SOURCE = 'manual';

function amountOf(type: SupporterType, detail: SupportEntry['detail']): number | null {
  if (type !== 'bits' && type !== 'gift') {
    return null;
  }
  return typeof detail === 'number' && detail > 0 ? detail : null;
}

function supportLine(entry: SupportEntry): SupporterLine | null {
  if (entry.type === 'command' || entry.source === TEST_SOURCE) {
    return null;
  }
  return {
    id: entry.id,
    userName: entry.userName,
    type: entry.type,
    amount: amountOf(entry.type, entry.detail),
  };
}

// Les tests de l'overlay y figurent : c'est le seul moyen de juger la page dans OBS sans attendre
// un vrai soutien. Les autres gestes manuels n'y ont pas leur place.
function testLine(entry: ManualActionEntry): SupporterLine | null {
  const { gesture } = entry;
  if (gesture.action !== 'overlay.test' || gesture.eventType === 'command') {
    return null;
  }
  return { id: entry.id, userName: gesture.userName, type: gesture.eventType, amount: null };
}

function lineOf(entry: HistoryEntry): SupporterLine | null {
  return entry.kind === 'support' ? supportLine(entry) : testLine(entry);
}

/** Les derniers soutiens et le top du subathon en cours, tels que la page `/supporters` les montre. */
export function supportersFeed(input: SummaryInput): SupportersFeed {
  const { startedAt } = input.counter;
  if (startedAt === null) {
    return { recent: [], top: [] };
  }

  const recent = input.entries
    .filter((entry) => entry.recordedAt >= startedAt)
    .map(lineOf)
    .filter((line): line is SupporterLine => line !== null)
    .slice(-SUPPORTERS_FEED_SIZE)
    .reverse();

  const top = summarizeSubathon(input).contributors.slice(0, SUPPORTERS_FEED_SIZE);

  return { recent, top };
}
