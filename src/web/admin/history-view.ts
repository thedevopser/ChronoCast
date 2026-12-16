import { formatRemaining, formatReward } from '../shared/time-format.js';
import { EVENT_LABELS } from './dashboard-model.js';

type SupportType = 'sub' | 'resub' | 'gift' | 'bits' | 'command';

export interface SupportEntry {
  readonly kind: 'support';
  readonly id: string;
  readonly type: SupportType;
  readonly occurredAt: number;
  readonly recordedAt: number;
  readonly userId: string;
  readonly userName: string;
  readonly source: 'eventsub' | 'chat-notification' | 'manual' | 'chat-command';
  readonly detail: string | number | null;
  readonly rewardSeconds: number;
  readonly applied: boolean;
  readonly reason: string;
  readonly remainingMsAfter: number;
  readonly goalPoints?: number | undefined;
}

export type ManualActionGesture =
  | { readonly action: 'counter.pause' }
  | { readonly action: 'counter.resume' }
  | { readonly action: 'counter.reset' }
  | { readonly action: 'counter.add'; readonly seconds: number; readonly reason: string }
  | { readonly action: 'counter.remove'; readonly seconds: number; readonly reason: string }
  | { readonly action: 'counter.initial'; readonly seconds: number }
  | { readonly action: 'goal.set'; readonly count: number }
  | { readonly action: 'goal.add'; readonly amount: number }
  | { readonly action: 'goal.remove'; readonly amount: number }
  | { readonly action: 'goal.mode'; readonly mode: 'points' | 'subs' }
  | { readonly action: 'goal.reset' }
  | { readonly action: 'happy-hour.schedule'; readonly startAt: number; readonly endAt: number }
  | { readonly action: 'happy-hour.cancel' }
  | {
      readonly action: 'freeze.schedule';
      readonly mode: 'freeze' | 'resume';
      readonly startAt: number;
      readonly endAt: number;
    }
  | { readonly action: 'freeze.cancel' }
  | {
      readonly action: 'overlay.test';
      readonly eventType: SupportType;
      readonly userName: string;
      readonly rewardSeconds: number;
    };

export type ManualActionActor =
  | { readonly origin: 'panel' }
  | { readonly origin: 'schedule' }
  | { readonly origin: 'chat'; readonly userId: string; readonly userName: string };

export interface ManualActionEntry {
  readonly kind: 'action';
  readonly id: string;
  readonly recordedAt: number;
  readonly actor: ManualActionActor;
  readonly gesture: ManualActionGesture;
  readonly effect: {
    readonly remainingMsAfter: number | null;
    readonly goalCountAfter: number | null;
  };
}

export type HistoryEntry = SupportEntry | ManualActionEntry;

// Les valeurs du filtre de type qui ne sont pas un type de soutien.
export const ALL_SUPPORTS_FILTER = 'support';
export const MANUAL_ACTIONS_FILTER = 'action';

export interface HistoryFilter {
  readonly type?: string;
  readonly applied?: boolean;
  readonly search?: string;
}

const PANEL_AUTHOR = 'Panneau';
const SCHEDULE_AUTHOR = 'Plage programmée';

function authorOf(entry: HistoryEntry): string {
  if (entry.kind === 'support') {
    return entry.userName;
  }

  switch (entry.actor.origin) {
    case 'chat':
      return entry.actor.userName;
    case 'schedule':
      return SCHEDULE_AUTHOR;
    case 'panel':
      return PANEL_AUTHOR;
  }
}

function matchesType(entry: HistoryEntry, type: string): boolean {
  if (type === '') {
    return true;
  }
  if (type === MANUAL_ACTIONS_FILTER) {
    return entry.kind === 'action';
  }
  if (entry.kind !== 'support') {
    return false;
  }
  return type === ALL_SUPPORTS_FILTER || entry.type === type;
}

// Le crédit ne concerne que les soutiens : filtrer dessus écarte les gestes.
function matchesApplied(entry: HistoryEntry, applied: boolean | undefined): boolean {
  if (applied === undefined) {
    return true;
  }
  return entry.kind === 'support' && entry.applied === applied;
}

export function filterHistory<T extends HistoryEntry>(
  entries: readonly T[],
  filter: HistoryFilter,
): readonly T[] {
  const search = filter.search?.trim().toLowerCase() ?? '';
  const type = filter.type ?? '';

  return entries.filter(
    (entry) =>
      matchesType(entry, type) &&
      matchesApplied(entry, filter.applied) &&
      (search === '' || authorOf(entry).toLowerCase().includes(search)),
  );
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageCount: number;
}

export function paginate<T>(items: readonly T[], page: number, size: number): Page<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(0, Math.trunc(page)), pageCount - 1);
  const start = current * size;

  return { items: items.slice(start, start + size), page: current, pageCount };
}

const TIER_LABELS: Readonly<Record<string, string>> = {
  tier1: 'Tier 1',
  tier2: 'Tier 2',
  tier3: 'Tier 3',
  prime: 'Prime',
};

export function formatDetail(entry: SupportEntry): string {
  if (entry.detail === null) {
    return '';
  }

  switch (entry.type) {
    case 'sub':
    case 'resub':
      return TIER_LABELS[String(entry.detail)] ?? String(entry.detail);
    case 'bits':
      return `${String(entry.detail)} bits`;
    case 'gift':
      return `${String(entry.detail)} abonnements offerts`;
    case 'command':
      return `!${String(entry.detail)}`;
  }
}

const ACTION_LABELS: Readonly<Record<ManualActionGesture['action'], string>> = {
  'counter.pause': 'Pause',
  'counter.resume': 'Reprise',
  'counter.reset': 'Remise à zéro',
  'counter.add': 'Ajout de temps',
  'counter.remove': 'Retrait de temps',
  'counter.initial': 'Valeur de départ',
  'goal.set': 'Barre écrite',
  'goal.add': 'Points ajoutés',
  'goal.remove': 'Points retirés',
  'goal.mode': 'Mode de la barre',
  'goal.reset': 'Barre à zéro',
  'happy-hour.schedule': 'Happy Hour programmé',
  'happy-hour.cancel': 'Happy Hour annulé',
  'freeze.schedule': 'Gel programmé',
  'freeze.cancel': 'Gel annulé',
  'overlay.test': 'Test de l’overlay',
};

const GOAL_MODE_LABELS = { points: 'en points', subs: 'en abonnements' } as const;

// Une durée de compteur, toujours lisible jusqu'aux heures, comme sur le tableau de bord.
const DURATION_FORMAT = { showDays: true, hideEmptyHours: false } as const;

const MILLISECONDS_PER_SECOND = 1_000;

export interface HistoryRow {
  readonly id: string;
  readonly at: number;
  readonly scope: string;
  readonly title: string;
  readonly detail: string;
  readonly outcome: string;
  readonly skipped: boolean;
  readonly manual: boolean;
}

function describeGesture(
  gesture: ManualActionGesture,
  formatTime: (timestamp: number) => string,
): string {
  switch (gesture.action) {
    case 'counter.pause':
    case 'counter.resume':
    case 'counter.reset':
    case 'goal.reset':
    case 'happy-hour.cancel':
    case 'freeze.cancel':
      return '';
    case 'counter.add':
    case 'counter.remove':
      return gesture.reason;
    case 'counter.initial':
      return `départ à ${formatRemaining(gesture.seconds * MILLISECONDS_PER_SECOND, DURATION_FORMAT)}`;
    case 'goal.set':
      return `compte fixé à ${String(gesture.count)}`;
    case 'goal.add':
      return `+${String(gesture.amount)}`;
    case 'goal.remove':
      return `-${String(gesture.amount)}`;
    case 'goal.mode':
      return GOAL_MODE_LABELS[gesture.mode];
    case 'happy-hour.schedule':
      return `de ${formatTime(gesture.startAt)} à ${formatTime(gesture.endAt)}`;
    case 'freeze.schedule':
      return gesture.mode === 'resume'
        ? `reprise à ${formatTime(gesture.endAt)}`
        : `de ${formatTime(gesture.startAt)} à ${formatTime(gesture.endAt)}`;
    case 'overlay.test':
      return `${EVENT_LABELS[gesture.eventType]} · ${gesture.userName}`;
  }
}

function describeOutcome(entry: ManualActionEntry): string {
  const { gesture, effect } = entry;

  if (gesture.action === 'counter.add') {
    return formatReward(gesture.seconds);
  }
  if (gesture.action === 'counter.remove') {
    return formatReward(-gesture.seconds);
  }
  if (gesture.action === 'overlay.test') {
    return formatReward(gesture.rewardSeconds);
  }

  if (effect.goalCountAfter !== null) {
    return `barre : ${String(effect.goalCountAfter)}`;
  }
  if (effect.remainingMsAfter !== null) {
    return `reste ${formatRemaining(effect.remainingMsAfter, DURATION_FORMAT)}`;
  }
  return '';
}

function describeSupport(entry: SupportEntry): HistoryRow {
  return {
    id: entry.id,
    at: entry.occurredAt,
    scope: EVENT_LABELS[entry.type],
    title: entry.userName,
    detail: [formatDetail(entry), entry.reason].filter((part) => part !== '').join(' · '),
    outcome: entry.applied ? formatReward(entry.rewardSeconds) : 'non crédité',
    skipped: !entry.applied,
    manual: false,
  };
}

export function describeEntry(
  entry: HistoryEntry,
  formatTime: (timestamp: number) => string,
): HistoryRow {
  if (entry.kind === 'support') {
    return describeSupport(entry);
  }

  return {
    id: entry.id,
    at: entry.recordedAt,
    scope: ACTION_LABELS[entry.gesture.action],
    title: authorOf(entry),
    detail: describeGesture(entry.gesture, formatTime),
    outcome: describeOutcome(entry),
    skipped: false,
    manual: true,
  };
}
