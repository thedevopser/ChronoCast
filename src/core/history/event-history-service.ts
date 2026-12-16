import { z } from 'zod';

import type { CounterState } from '../counter/counter-state.js';
import type { RewardComputation } from '../counter/reward-engine.js';
import type { DomainEvent } from '../events/domain-event.js';
import type { Logger } from '../logging/logger.js';
import { createJsonlStore, type JsonlStore } from '../storage/jsonl-store.js';
import { manualActionEntrySchema, type ManualActionEntry } from './manual-action-entry.js';

const BASE_NAME = 'events';

const supportEntrySchema = z.object({
  kind: z.literal('support'),
  id: z.string(),
  type: z.enum(['sub', 'resub', 'gift', 'bits', 'command']),
  occurredAt: z.number(),
  recordedAt: z.number(),
  userId: z.string(),
  userName: z.string(),
  source: z.enum(['eventsub', 'chat-notification', 'manual', 'chat-command']),
  detail: z.union([z.string(), z.number()]).nullable(),
  rewardSeconds: z.number(),
  applied: z.boolean(),
  reason: z.string(),
  remainingMsAfter: z.number(),
  // Les points rapportés à la barre d'objectif, au barème en vigueur à l'arrivée du soutien. Absent
  // des lignes écrites avant que le bilan en ait besoin.
  goalPoints: z.number().nonnegative().optional(),
});

// Les lignes écrites avant les gestes manuels n'ont pas de nature : ce sont toutes des soutiens.
function withLegacyKind(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || 'kind' in raw) {
    return raw;
  }
  return { kind: 'support', ...raw };
}

const historyEntrySchema = z.preprocess(
  withLegacyKind,
  z.discriminatedUnion('kind', [supportEntrySchema, manualActionEntrySchema]),
);

export type SupportEntry = z.infer<typeof supportEntrySchema>;

export type HistoryEntry = SupportEntry | ManualActionEntry;

export interface EventHistoryService {
  record(
    event: DomainEvent,
    reward: RewardComputation,
    state: CounterState,
    goalPoints: number,
  ): Promise<void>;

  recordAction(entry: ManualActionEntry): Promise<void>;

  list(limit: number): Promise<HistoryEntry[]>;

  listSince(timestamp: number): Promise<HistoryEntry[]>;

  purge(): Promise<number>;
}

export interface EventHistoryServiceOptions {
  readonly directory: string;
  readonly logger: Logger;
  readonly retentionDays: number;
  readonly now?: () => Date;
}

function detailOf(event: DomainEvent): string | number | null {
  switch (event.type) {
    case 'sub':
    case 'resub':
      return event.tier;
    case 'gift':
      return event.total;
    case 'bits':
      return event.bits;
    case 'command':
      return event.command;
  }
}

export function createEventHistoryService(
  options: EventHistoryServiceOptions,
): EventHistoryService {
  const { directory, logger, retentionDays } = options;
  const scoped = logger.child('history');
  const now = options.now ?? (() => new Date());

  const store: JsonlStore<HistoryEntry> = createJsonlStore<HistoryEntry>({
    directory,
    baseName: BASE_NAME,
    parse: (raw) => historyEntrySchema.parse(raw),
    logger: scoped,
    retentionDays,
    now,
  });

  return {
    async record(
      event: DomainEvent,
      reward: RewardComputation,
      state: CounterState,
      goalPoints: number,
    ): Promise<void> {
      const entry: SupportEntry = {
        kind: 'support',
        id: event.id,
        type: event.type,
        occurredAt: event.occurredAt,
        recordedAt: now().getTime(),
        userId: event.userId,
        userName: event.userName,
        source: event.source,
        detail: detailOf(event),
        rewardSeconds: reward.seconds,
        applied: reward.applied,
        reason: reward.reason,
        remainingMsAfter: state.remainingMs,
        goalPoints,
      };

      try {
        await store.append(entry);
      } catch (error) {
        scoped.error('événement non consigné dans l’historique', {
          eventId: event.id,
          cause: error,
        });
      }
    },

    async recordAction(entry: ManualActionEntry): Promise<void> {
      try {
        await store.append(entry);
      } catch (error) {
        scoped.error('geste manuel non consigné dans l’historique', {
          actionId: entry.id,
          action: entry.gesture.action,
          cause: error,
        });
      }
    },

    async list(limit: number): Promise<HistoryEntry[]> {
      const entries = await store.tail(limit);
      return entries.reverse();
    },

    async listSince(timestamp: number): Promise<HistoryEntry[]> {
      const entries = await store.readFrom(new Date(timestamp));
      return entries.filter((entry) => entry.recordedAt >= timestamp);
    },

    purge(): Promise<number> {
      return store.purge();
    },
  };
}
