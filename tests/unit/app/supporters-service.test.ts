import { describe, expect, it } from 'vitest';

import type { AppEvents } from '../../../src/core/app/app-events.js';
import { createEventBus } from '../../../src/core/app/event-bus.js';
import {
  createSupportersService,
  SUPPORTERS_REFRESH_INTERVAL_MS,
} from '../../../src/core/app/supporters-service.js';
import { configSchema } from '../../../src/core/config/schema.js';
import { createInitialState, type CounterState } from '../../../src/core/counter/counter-state.js';
import type { HistoryEntry, SupportEntry } from '../../../src/core/history/event-history-service.js';
import { createLogger, type LogSink } from '../../../src/core/logging/logger.js';
import type { SupportersFeed } from '../../../src/core/summary/supporters-feed.js';

const SILENT_SINK: LogSink = { name: 'silencieux', write: () => undefined };
const STARTED_AT = 1_700_000_000_000;

function support(id: string, userName: string): SupportEntry {
  return {
    kind: 'support',
    id,
    type: 'sub',
    occurredAt: STARTED_AT + 1,
    recordedAt: STARTED_AT + 1,
    userId: id,
    userName,
    source: 'eventsub',
    detail: 'tier1',
    rewardSeconds: 180,
    applied: true,
    reason: 'sub',
    remainingMsAfter: 3_600_000,
    goalPoints: 500,
  };
}

interface Pending {
  readonly id: number;
  readonly handler: () => void;
  readonly ms: number;
}

function createHarness(options: { failReads?: boolean } = {}) {
  const pending: Pending[] = [];
  let nextId = 1;
  let monotonic = 0;
  let reads = 0;
  let entries: HistoryEntry[] = [];
  let counter: CounterState = {
    ...createInitialState({ initialMs: 3_600_000, now: STARTED_AT }),
    status: 'running',
    startedAt: STARTED_AT,
  };
  const published: SupportersFeed[] = [];

  const bus = createEventBus<AppEvents>();
  bus.on('supporters:changed', (feed) => {
    published.push(feed);
  });

  const service = createSupportersService({
    history: {
      listSince: () => {
        reads += 1;
        return options.failReads === true
          ? Promise.reject(new Error('disque illisible'))
          : Promise.resolve([...entries]);
      },
    },
    getCounter: () => counter,
    getGoals: () => configSchema.parse({}).goals,
    clock: { now: () => STARTED_AT + 60_000, monotonicMs: () => monotonic },
    timers: {
      setTimeout: (handler, ms) => {
        const id = nextId;
        nextId += 1;
        pending.push({ id, handler, ms });
        return id;
      },
      clearTimeout: (id) => {
        const index = pending.findIndex((entry) => entry.id === id);
        if (index >= 0) {
          pending.splice(index, 1);
        }
      },
    },
    bus,
    logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
  });

  async function settle(): Promise<void> {
    for (let round = 0; round < 5; round += 1) {
      await Promise.resolve();
    }
  }

  return {
    service,
    published,
    pending,
    reads: () => reads,
    setEntries: (next: HistoryEntry[]) => {
      entries = next;
    },
    setCounter: (next: CounterState) => {
      counter = next;
    },
    advance: (ms: number) => {
      monotonic += ms;
    },
    async fireNext(): Promise<void> {
      const next = pending.shift();
      next?.handler();
      await settle();
    },
    settle,
  };
}

describe('createSupportersService', () => {
  it('calcule les soutiens au démarrage et les publie', async () => {
    const harness = createHarness();
    harness.setEntries([support('a', 'Alice')]);

    await harness.service.start();

    expect(harness.service.current().recent.map((line) => line.userName)).toEqual(['Alice']);
    expect(harness.published).toHaveLength(1);
  });

  it('rend des listes vides avant tout calcul', () => {
    expect(createHarness().service.current()).toEqual({ recent: [], top: [] });
  });

  it('recalcule sans attendre quand le dernier calcul est assez ancien', async () => {
    const harness = createHarness();
    await harness.service.start();
    harness.advance(SUPPORTERS_REFRESH_INTERVAL_MS);
    harness.setEntries([support('a', 'Alice')]);

    harness.service.refresh();

    expect(harness.pending[0]?.ms).toBe(0);
    await harness.fireNext();
    expect(harness.published.at(-1)?.recent).toHaveLength(1);
  });

  it('regroupe une rafale en un seul calcul, qui voit le dernier soutien', async () => {
    const harness = createHarness();
    await harness.service.start();
    harness.advance(200);

    harness.setEntries([support('a', 'Alice')]);
    harness.service.refresh();
    harness.setEntries([support('a', 'Alice'), support('b', 'Bob')]);
    harness.service.refresh();
    harness.service.refresh();

    expect(harness.pending).toHaveLength(1);
    expect(harness.pending[0]?.ms).toBe(SUPPORTERS_REFRESH_INTERVAL_MS - 200);

    await harness.fireNext();

    expect(harness.reads()).toBe(2);
    expect(harness.published.at(-1)?.recent.map((line) => line.userName)).toEqual(['Bob', 'Alice']);
  });

  it('recalcule une fois de plus quand un soutien arrive pendant un calcul', async () => {
    const harness = createHarness();
    harness.advance(SUPPORTERS_REFRESH_INTERVAL_MS);
    harness.service.refresh();
    const running = harness.pending.shift();
    running?.handler();

    harness.service.refresh();
    await harness.settle();

    expect(harness.pending).toHaveLength(1);
  });

  it('ne lit pas l’historique hors subathon', async () => {
    const harness = createHarness();
    harness.setCounter({ ...createInitialState({ initialMs: 1, now: STARTED_AT }), startedAt: null });

    await harness.service.start();

    expect(harness.reads()).toBe(0);
    expect(harness.service.current()).toEqual({ recent: [], top: [] });
  });

  it('garde le dernier résultat quand l’historique ne se lit pas', async () => {
    const harness = createHarness({ failReads: true });

    await expect(harness.service.start()).resolves.toBeUndefined();

    expect(harness.service.current()).toEqual({ recent: [], top: [] });
    expect(harness.published).toEqual([]);
  });

  it('annule le calcul en attente à l’arrêt', async () => {
    const harness = createHarness();
    await harness.service.start();
    harness.service.refresh();

    harness.service.stop();

    expect(harness.pending).toEqual([]);
  });
});
