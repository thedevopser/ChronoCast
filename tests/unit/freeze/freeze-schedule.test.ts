import { beforeEach, describe, expect, it } from 'vitest';

import type { Clock } from '../../../src/core/app/ports.js';
import type { CounterStatus } from '../../../src/core/counter/counter-state.js';
import {
  createFreezeSchedule,
  parseFreezeState,
  type FreezeSchedule,
  type FreezeState,
  type FreezeView,
} from '../../../src/core/freeze/freeze-schedule.js';
import { createLogger, type LogSink } from '../../../src/core/logging/logger.js';
import { InvalidWindowError } from '../../../src/core/schedule/one-shot-window.js';
import type { AtomicJsonStore } from '../../../src/core/storage/atomic-json-store.js';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const SILENT_SINK: LogSink = { name: 'silencieux', write: () => undefined };

function createFakeClock(): Clock & { advance(ms: number): void } {
  let epoch = NOW;
  return {
    now: () => epoch,
    monotonicMs: () => epoch - NOW,
    advance(ms: number): void {
      epoch += ms;
    },
  };
}

describe('gel programmé', () => {
  let clock: ReturnType<typeof createFakeClock>;
  let persisted: FreezeState | null;
  let status: CounterStatus;
  let gestures: ('pause' | 'resume')[];
  let published: (FreezeView | null)[];
  let store: AtomicJsonStore<FreezeState | null>;

  function build(): FreezeSchedule {
    return createFreezeSchedule({
      store,
      clock,
      getStatus: () => status,
      pause: () => {
        gestures.push('pause');
        status = 'paused';
        return Promise.resolve();
      },
      resume: () => {
        gestures.push('resume');
        status = 'running';
        return Promise.resolve();
      },
      onChange: (view) => {
        published.push(view);
      },
      logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
    });
  }

  async function started(): Promise<FreezeSchedule> {
    const schedule = build();
    await schedule.start();
    return schedule;
  }

  async function tickAfter(schedule: FreezeSchedule, elapsedMs: number): Promise<void> {
    clock.advance(elapsedMs);
    schedule.tick();
    await schedule.settled();
  }

  function freezeFromTo(startInMs: number, endInMs: number) {
    return { mode: 'freeze', startAt: NOW + startInMs, endAt: NOW + endInMs } as const;
  }

  beforeEach(() => {
    clock = createFakeClock();
    persisted = null;
    status = 'running';
    gestures = [];
    published = [];
    store = {
      filePath: '/mémoire/freeze-schedule.json',
      read: () => Promise.resolve(persisted),
      write: (value) => {
        persisted = value;
        return Promise.resolve();
      },
    };
  });

  describe('gel à deux heures', () => {
    it('met en pause à l’heure de gel puis relance à l’heure de reprise', async () => {
      const schedule = await started();
      await schedule.set(freezeFromTo(HOUR, 3 * HOUR));

      await tickAfter(schedule, HOUR - 1);
      expect(gestures).toEqual([]);

      await tickAfter(schedule, 1);
      expect(gestures).toEqual(['pause']);
      expect(schedule.get()?.holdsPause).toBe(true);

      await tickAfter(schedule, 2 * HOUR);
      expect(gestures).toEqual(['pause', 'resume']);
      expect(schedule.get()).toBeNull();
      expect(persisted).toBeNull();
    });

    it('ne relance jamais une pause posée à la main avant l’heure de gel', async () => {
      const schedule = await started();
      await schedule.set(freezeFromTo(HOUR, 3 * HOUR));
      status = 'paused';

      await tickAfter(schedule, HOUR);
      expect(schedule.get()?.holdsPause).toBe(false);

      await tickAfter(schedule, 2 * HOUR);
      expect(gestures).toEqual([]);
      expect(status).toBe('paused');
    });

    it.each<CounterStatus>(['idle', 'finished'])('laisse un compteur %s tel quel', async (initial) => {
      status = initial;
      const schedule = await started();
      await schedule.set(freezeFromTo(HOUR, 3 * HOUR));

      await tickAfter(schedule, HOUR);
      await tickAfter(schedule, 2 * HOUR);

      expect(gestures).toEqual([]);
    });

    it('ne fait rien d’une plage manquée en entier', async () => {
      const schedule = await started();
      await schedule.set(freezeFromTo(HOUR, 2 * HOUR));

      await tickAfter(schedule, 3 * HOUR);

      expect(gestures).toEqual([]);
      expect(schedule.get()).toBeNull();
    });
  });

  describe('raccourci « Reprendre à »', () => {
    it('gèle tout de suite un compteur qui tourne, puis le relance à l’heure dite', async () => {
      const schedule = await started();

      const view = await schedule.set({ mode: 'resume', endAt: NOW + 8 * HOUR });

      expect(view).toEqual({ mode: 'resume', startAt: NOW, endAt: NOW + 8 * HOUR, holdsPause: true });
      expect(gestures).toEqual(['pause']);

      await tickAfter(schedule, 8 * HOUR);
      expect(gestures).toEqual(['pause', 'resume']);
    });

    it('prend à son compte une pause déjà posée et la lève à l’heure dite', async () => {
      status = 'paused';
      const schedule = await started();

      await schedule.set({ mode: 'resume', endAt: NOW + 8 * HOUR });
      expect(gestures).toEqual([]);
      expect(schedule.get()?.holdsPause).toBe(true);

      await tickAfter(schedule, 8 * HOUR);
      expect(gestures).toEqual(['resume']);
    });

    it('ne relance pas un compteur au repos', async () => {
      status = 'idle';
      const schedule = await started();

      await schedule.set({ mode: 'resume', endAt: NOW + HOUR });
      await tickAfter(schedule, HOUR);

      expect(schedule.get()).toBeNull();
      expect(gestures).toEqual([]);
    });
  });

  describe('geste manuel', () => {
    it('rend la main : la reprise programmée ne relance plus rien', async () => {
      const schedule = await started();
      await schedule.set({ mode: 'resume', endAt: NOW + 8 * HOUR });

      status = 'running';
      await schedule.release();
      status = 'paused';
      expect(schedule.get()?.holdsPause).toBe(false);

      await tickAfter(schedule, 8 * HOUR);
      expect(gestures).toEqual(['pause']);
      expect(status).toBe('paused');
    });

    it('ne change rien à une plage pas encore commencée', async () => {
      const schedule = await started();
      await schedule.set(freezeFromTo(HOUR, 3 * HOUR));
      const before = published.length;

      await schedule.release();

      expect(published).toHaveLength(before);
      await tickAfter(schedule, HOUR);
      expect(schedule.get()?.holdsPause).toBe(true);
    });

    it('ne relance pas un compteur déjà relancé à la main', async () => {
      const schedule = await started();
      await schedule.set(freezeFromTo(0, HOUR));
      status = 'running';

      await tickAfter(schedule, HOUR);

      expect(gestures).toEqual(['pause']);
    });
  });

  describe('pose et annulation', () => {
    it('refuse une plage invalide sans rien enregistrer', async () => {
      const schedule = await started();

      await expect(schedule.set(freezeFromTo(2 * HOUR, HOUR))).rejects.toBeInstanceOf(
        InvalidWindowError,
      );
      await expect(schedule.set({ mode: 'resume', endAt: NOW - MINUTE })).rejects.toBeInstanceOf(
        InvalidWindowError,
      );

      expect(persisted).toBeNull();
      expect(published).toEqual([]);
    });

    it('remplace la plage précédente, sans hériter de sa pause', async () => {
      const schedule = await started();
      await schedule.set({ mode: 'resume', endAt: NOW + HOUR });

      await schedule.set(freezeFromTo(2 * HOUR, 3 * HOUR));
      expect(schedule.get()).toEqual({
        mode: 'freeze',
        startAt: NOW + 2 * HOUR,
        endAt: NOW + 3 * HOUR,
        holdsPause: false,
      });

      await tickAfter(schedule, HOUR);
      expect(gestures).toEqual(['pause']);
    });

    it('annule sans toucher au compteur', async () => {
      const schedule = await started();
      await schedule.set({ mode: 'resume', endAt: NOW + HOUR });

      await schedule.cancel();

      expect(schedule.get()).toBeNull();
      expect(persisted).toBeNull();
      expect(published.at(-1)).toBeNull();
      expect(status).toBe('paused');
      await tickAfter(schedule, HOUR);
      expect(gestures).toEqual(['pause']);
    });

    it('publie la plage à la pose, au gel et à la fin', async () => {
      const schedule = await started();
      await schedule.set(freezeFromTo(HOUR, 2 * HOUR));
      await tickAfter(schedule, HOUR);
      await tickAfter(schedule, HOUR);

      expect(published.map((view) => view?.holdsPause ?? null)).toEqual([false, true, null]);
    });
  });

  describe('redémarrage', () => {
    it('relit la plage et sa pause au démarrage', async () => {
      const first = await started();
      await first.set({ mode: 'resume', endAt: NOW + HOUR });

      const second = await started();

      expect(second.get()).toEqual({ mode: 'resume', startAt: NOW, endAt: NOW + HOUR, holdsPause: true });
    });

    it('relance au démarrage une pause qu’elle possédait, quand l’heure de reprise est passée', async () => {
      const first = await started();
      await first.set({ mode: 'resume', endAt: NOW + HOUR });
      gestures = [];

      clock.advance(2 * HOUR);
      const second = await started();

      expect(gestures).toEqual(['resume']);
      expect(second.get()).toBeNull();
    });
  });

  describe('parseFreezeState', () => {
    const valid: FreezeState = {
      window: { startAt: NOW, endAt: NOW + HOUR },
      started: true,
      mode: 'resume',
      holdsPause: true,
    };

    it('accepte un état bien formé', () => {
      expect(parseFreezeState(valid)).toEqual(valid);
    });

    it('écarte un état illisible plutôt que d’agir dessus', () => {
      expect(parseFreezeState(null)).toBeNull();
      expect(parseFreezeState({ ...valid, mode: 'autre' })).toBeNull();
      expect(parseFreezeState({ ...valid, holdsPause: 'oui' })).toBeNull();
      expect(parseFreezeState({ ...valid, window: { startAt: NOW + HOUR, endAt: NOW } })).toBeNull();
    });
  });
});
