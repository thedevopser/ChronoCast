import { z } from 'zod';

import type { Clock } from '../app/ports.js';
import type { CounterStatus } from '../counter/counter-state.js';
import type { Logger } from '../logging/logger.js';
import {
  assertSchedulable,
  stepWindow,
  type OneShotWindow,
  type WindowTransition,
} from '../schedule/one-shot-window.js';
import type { AtomicJsonStore } from '../storage/atomic-json-store.js';

/**
 * `freeze` gèle à une heure et relance à une autre ; `resume` gèle dès la pose et relance à
 * l'heure dite, en prenant à son compte une pause déjà posée : c'est le streamer qui la lui confie.
 */
export const FREEZE_MODES = ['freeze', 'resume'] as const;

export type FreezeMode = (typeof FREEZE_MODES)[number];

export interface FreezeState {
  readonly window: OneShotWindow;
  readonly started: boolean;
  readonly mode: FreezeMode;

  // La reprise ne lève que la pause que la plage possède : jamais celle d'un geste manuel.
  readonly holdsPause: boolean;
}

export interface FreezeView {
  readonly mode: FreezeMode;
  readonly startAt: number;
  readonly endAt: number;
  readonly holdsPause: boolean;
}

export type FreezeRequest =
  | { readonly mode: 'freeze'; readonly startAt: number; readonly endAt: number }
  | { readonly mode: 'resume'; readonly endAt: number };

export interface FreezeSchedule {
  start(): Promise<void>;

  get(): FreezeView | null;

  /** Pose la plage, en remplaçant la précédente. Lève `InvalidWindowError` si elle est invalide. */
  set(request: FreezeRequest): Promise<FreezeView>;

  /** Efface la plage sans toucher au compteur. */
  cancel(): Promise<void>;

  /** Un geste manuel sur le compteur reprend la main : la plage ne relancera plus rien. */
  release(): Promise<void>;

  /** À appeler à chaque battement du ticker : ne fait rien tant qu'aucune transition n'est due. */
  tick(): void;

  /** Résolue une fois les opérations en cours appliquées. */
  settled(): Promise<void>;
}

export interface FreezeScheduleOptions {
  readonly store: AtomicJsonStore<FreezeState | null>;
  readonly clock: Clock;
  readonly getStatus: () => CounterStatus;
  readonly pause: () => Promise<void>;
  readonly resume: () => Promise<void>;
  readonly onChange: (view: FreezeView | null) => void;
  readonly logger: Logger;
}

const stateSchema = z.object({
  window: z.object({
    startAt: z.number().int().nonnegative(),
    endAt: z.number().int().nonnegative(),
  }),
  started: z.boolean(),
  mode: z.enum(FREEZE_MODES),
  holdsPause: z.boolean(),
});

export function parseFreezeState(raw: unknown): FreezeState | null {
  const parsed = stateSchema.safeParse(raw);

  return parsed.success && parsed.data.window.endAt > parsed.data.window.startAt
    ? parsed.data
    : null;
}

function viewOf(state: FreezeState | null): FreezeView | null {
  if (state === null) {
    return null;
  }

  const { window, mode, holdsPause } = state;
  return { mode, startAt: window.startAt, endAt: window.endAt, holdsPause };
}

function adoptsPause(mode: FreezeMode, status: CounterStatus): boolean {
  return mode === 'resume' && status === 'paused';
}

export function createFreezeSchedule(options: FreezeScheduleOptions): FreezeSchedule {
  const { store, clock, getStatus, pause, resume, onChange, logger } = options;

  let state: FreezeState | null = null;

  // Poses, annulations, gestes et transitions passent par la même file : une transition en cours
  // ne doit pas voir la plage changer sous elle.
  let queue: Promise<void> = Promise.resolve();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function persist(): Promise<void> {
    try {
      await store.write(state);
    } catch (error) {
      logger.error('plage de gel non sauvegardée', { cause: error });
    }
  }

  async function freezeNow(mode: FreezeMode): Promise<boolean> {
    const status = getStatus();
    if (adoptsPause(mode, status)) {
      return true;
    }
    if (status !== 'running') {
      return false;
    }

    try {
      await pause();
      return true;
    } catch (error) {
      logger.error('gel programmé en échec', { cause: error });
      return false;
    }
  }

  async function resumeIfHeld(held: boolean): Promise<void> {
    if (!held || getStatus() !== 'paused') {
      return;
    }

    try {
      await resume();
    } catch (error) {
      logger.error('reprise programmée en échec', { cause: error });
    }
  }

  async function apply(
    transition: WindowTransition,
    current: FreezeState,
  ): Promise<FreezeState | null> {
    if (transition === 'start') {
      return { ...current, started: true, holdsPause: await freezeNow(current.mode) };
    }

    await resumeIfHeld(current.holdsPause);
    return null;
  }

  async function advance(): Promise<void> {
    if (state === null) {
      return;
    }

    const previous = state;
    const step = stepWindow(previous, clock.now());
    if (step.next === previous) {
      return;
    }

    let next: FreezeState | null = previous;
    for (const transition of step.transitions) {
      next = next === null ? null : await apply(transition, next);
    }
    state = step.next === null ? null : next;

    await persist();

    if (state === null) {
      logger.info('plage de gel terminée', { endAt: previous.window.endAt });
    }
    onChange(viewOf(state));
  }

  return {
    async start(): Promise<void> {
      state = await store.read();
      await enqueue(advance);
    },

    get(): FreezeView | null {
      return viewOf(state);
    },

    set(request: FreezeRequest): Promise<FreezeView> {
      return enqueue(async () => {
        const now = clock.now();
        const window: OneShotWindow = {
          startAt: request.mode === 'resume' ? now : request.startAt,
          endAt: request.endAt,
        };
        assertSchedulable(window, now);

        state = { window, started: false, mode: request.mode, holdsPause: false };
        await persist();

        logger.info('plage de gel posée', { mode: request.mode, ...window });
        onChange(viewOf(state));

        await advance();

        const posted = viewOf(state);
        if (posted === null) {
          throw new Error('plage de gel consommée à sa pose');
        }
        return posted;
      });
    },

    cancel(): Promise<void> {
      return enqueue(async () => {
        if (state === null) {
          return;
        }

        state = null;
        await persist();

        logger.info('plage de gel annulée');
        onChange(null);
      });
    },

    release(): Promise<void> {
      return enqueue(async () => {
        if (state === null || !state.started || !state.holdsPause) {
          return;
        }

        state = { ...state, holdsPause: false };
        await persist();

        logger.info('gel repris en main');
        onChange(viewOf(state));
      });
    },

    tick(): void {
      if (state === null || stepWindow(state, clock.now()).next === state) {
        return;
      }

      void enqueue(advance).catch((error: unknown) => {
        logger.error('transition de la plage de gel en échec', { cause: error });
      });
    },

    settled(): Promise<void> {
      return queue;
    },
  };
}
