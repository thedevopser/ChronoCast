import { describe, expect, it } from 'vitest';

import { configSchema, type GoalsConfig } from '../../../src/core/config/schema.js';
import { createInitialState, type CounterState } from '../../../src/core/counter/counter-state.js';
import type { HistoryEntry, SupportEntry } from '../../../src/core/history/event-history-service.js';
import {
  buildManualActionEntry,
  type ManualActionGesture,
} from '../../../src/core/history/manual-action-entry.js';
import { supportersFeed } from '../../../src/core/summary/supporters-feed.js';

const GOALS: GoalsConfig = configSchema.parse({}).goals;
const STARTED_AT = 1_700_000_000_000;

function counter(startedAt: number | null = STARTED_AT): CounterState {
  return {
    ...createInitialState({ initialMs: 3_600_000, now: STARTED_AT }),
    status: startedAt === null ? 'idle' : 'running',
    startedAt,
  };
}

let sequence = 0;

function support(overrides: Partial<SupportEntry> = {}): SupportEntry {
  sequence += 1;
  return {
    kind: 'support',
    id: `evt-${String(sequence)}`,
    type: 'sub',
    occurredAt: STARTED_AT + sequence,
    recordedAt: STARTED_AT + sequence,
    userId: `user-${String(sequence)}`,
    userName: `Viewer${String(sequence)}`,
    source: 'eventsub',
    detail: 'tier1',
    rewardSeconds: 180,
    applied: true,
    reason: 'sub',
    remainingMsAfter: 3_600_000,
    goalPoints: 500,
    ...overrides,
  };
}

function gesture(value: ManualActionGesture): HistoryEntry {
  sequence += 1;
  return buildManualActionEntry({
    id: `action-${String(sequence)}`,
    recordedAt: STARTED_AT + sequence,
    actor: { origin: 'panel' },
    gesture: value,
    effect: { remainingMsAfter: null, goalCountAfter: null },
  });
}

function feed(entries: readonly HistoryEntry[], state: CounterState = counter()) {
  return supportersFeed({ entries, counter: state, now: STARTED_AT + 3_600_000, goals: GOALS });
}

describe('supportersFeed', () => {
  it('liste les derniers soutiens, du plus récent au plus ancien, avec ce qui a été donné', () => {
    const { recent } = feed([
      support({ id: 'a', userName: 'Alice', type: 'sub', detail: 'tier1' }),
      support({ id: 'b', userName: 'Bob', type: 'bits', detail: 500 }),
      support({ id: 'c', userName: 'Carol', type: 'gift', detail: 5 }),
      support({ id: 'd', userName: 'Dave', type: 'resub', detail: 'tier2' }),
    ]);

    expect(recent).toEqual([
      { id: 'd', userName: 'Dave', type: 'resub', amount: null },
      { id: 'c', userName: 'Carol', type: 'gift', amount: 5 },
      { id: 'b', userName: 'Bob', type: 'bits', amount: 500 },
      { id: 'a', userName: 'Alice', type: 'sub', amount: null },
    ]);
  });

  it('n’en garde que les dix plus récents', () => {
    const entries = Array.from({ length: 14 }, (_, index) => support({ id: `evt-${String(index)}` }));

    const { recent } = feed(entries);

    expect(recent).toHaveLength(10);
    expect(recent[0]?.id).toBe('evt-13');
  });

  it('écarte les commandes de chat et les anciens tests consignés comme soutiens', () => {
    const { recent } = feed([
      support({ type: 'command', detail: 'addtime', goalPoints: 0 }),
      support({ source: 'manual', userName: 'Essai' }),
    ]);

    expect(recent).toEqual([]);
  });

  it('montre les tests de l’overlay, pour juger la page dans OBS', () => {
    const test = gesture({ action: 'overlay.test', eventType: 'bits', userName: 'Essai', rewardSeconds: 1 });

    expect(feed([test]).recent).toEqual([
      { id: test.id, userName: 'Essai', type: 'bits', amount: null },
    ]);
  });

  it('ne montre pas les autres gestes manuels', () => {
    expect(feed([gesture({ action: 'counter.pause' })]).recent).toEqual([]);
  });

  it('montre un don anonyme sous le pseudo de l’historique', () => {
    const { recent } = feed([
      support({ userId: 'anonymous', userName: 'Anonyme', type: 'gift', detail: 3 }),
    ]);

    expect(recent[0]).toMatchObject({ userName: 'Anonyme', amount: 3 });
  });

  it('rend le top du bilan, limité aux dix premiers', () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      support({ userId: `u${String(index)}`, userName: `U${String(index)}`, goalPoints: 100 + index }),
    );

    const { top } = feed(entries);

    expect(top).toHaveLength(10);
    expect(top[0]).toEqual({ userId: 'u11', userName: 'U11', points: 111 });
  });

  it('ne rend rien hors subathon', () => {
    expect(feed([support()], counter(null))).toEqual({ recent: [], top: [] });
  });

  it('ignore ce qui précède le démarrage', () => {
    expect(feed([support({ recordedAt: STARTED_AT - 1 })]).recent).toEqual([]);
  });
});
