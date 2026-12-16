import type { ConfigService } from '../config/config-service.js';
import type { CounterService } from '../counter/counter-service.js';
import type { CounterState } from '../counter/counter-state.js';
import type { GoalOutcome, GoalService, GoalState } from '../goals/goal-service.js';
import type { HappyHourSchedule } from '../happy-hour/happy-hour-schedule.js';
import type { EventHistoryService } from '../history/event-history-service.js';
import {
  buildManualActionEntry,
  type ManualActionActor,
  type ManualActionEffect,
  type ManualActionGesture,
} from '../history/manual-action-entry.js';
import type { Logger } from '../logging/logger.js';
import type { OneShotWindow } from '../schedule/one-shot-window.js';
import type { Clock } from './ports.js';

export const PANEL_ACTOR: ManualActionActor = { origin: 'panel' };

// Le libellé écrit après le compte suit le mode : un compte d'abonnements ne se lit pas en points.
const GOAL_MODE_UNIT_LABELS = { points: 'points', subs: 'abo.' } as const;

const NO_EFFECT: ManualActionEffect = { remainingMsAfter: null, goalCountAfter: null };

// Le test de l'overlay passe par l'application, qui seule sait appliquer un événement sans le
// consigner comme soutien : il rejoint ce service avec l'US-04.
export type PerformableGesture = Exclude<ManualActionGesture, { action: 'overlay.test' }>;

type PerformableAction = PerformableGesture['action'];

export interface ManualActionResults {
  readonly 'counter.pause': CounterState;
  readonly 'counter.resume': CounterState;
  readonly 'counter.reset': CounterState;
  readonly 'counter.add': CounterState;
  readonly 'counter.remove': CounterState;
  readonly 'counter.initial': CounterState;
  readonly 'goal.set': GoalState;
  readonly 'goal.add': GoalOutcome;
  readonly 'goal.remove': GoalOutcome;
  readonly 'goal.mode': undefined;
  readonly 'goal.reset': GoalState;
  readonly 'happy-hour.schedule': OneShotWindow;
  readonly 'happy-hour.cancel': undefined;
}

export interface ManualActionService {
  perform<G extends PerformableGesture>(
    gesture: G,
    actor: ManualActionActor,
  ): Promise<ManualActionResults[G['action']]>;
}

export interface ManualActionServiceOptions {
  readonly counter: CounterService;
  readonly goals: GoalService;
  readonly config: ConfigService;
  readonly happyHourSchedule: HappyHourSchedule;
  readonly history: EventHistoryService;
  readonly clock: Clock;
  readonly generateId: () => string;
  readonly logger: Logger;
}

// Un effet `null` dit que le geste n'a rien changé : il ne laisse alors aucune trace.
interface Performed<R> {
  readonly result: R;
  readonly effect: ManualActionEffect | null;
}

type Handlers = {
  readonly [A in PerformableAction]: (
    gesture: Extract<PerformableGesture, { action: A }>,
  ) => Promise<Performed<ManualActionResults[A]>>;
};

function counterEffect(state: CounterState): ManualActionEffect {
  return { remainingMsAfter: state.remainingMs, goalCountAfter: null };
}

function goalEffect(count: number): ManualActionEffect {
  return { remainingMsAfter: null, goalCountAfter: count };
}

export function createManualActionService(
  options: ManualActionServiceOptions,
): ManualActionService {
  const { counter, goals, config, happyHourSchedule, history, clock, generateId } = options;
  const scoped = options.logger.child('manual-actions');

  async function onCounter(change: () => Promise<CounterState>): Promise<Performed<CounterState>> {
    const state = await change();
    return { result: state, effect: counterEffect(state) };
  }

  async function onCounterStatus(
    change: () => Promise<CounterState>,
  ): Promise<Performed<CounterState>> {
    const before = counter.getState().status;
    const state = await change();
    return { result: state, effect: state.status === before ? null : counterEffect(state) };
  }

  const handlers: Handlers = {
    'counter.pause': () => onCounterStatus(() => counter.pause()),
    'counter.resume': () => onCounterStatus(() => counter.resume()),
    'counter.reset': () => onCounter(() => counter.reset()),
    'counter.add': ({ seconds, reason }) => onCounter(() => counter.addTime(seconds, reason)),
    'counter.remove': ({ seconds, reason }) => onCounter(() => counter.removeTime(seconds, reason)),
    'counter.initial': ({ seconds }) => onCounter(() => counter.setInitialSeconds(seconds)),

    'goal.set': async ({ count }) => {
      const state = await goals.setSubs(count);
      return { result: state, effect: goalEffect(state.subs) };
    },
    'goal.add': async ({ amount }) => {
      const outcome = await goals.addSubs(amount);
      return { result: outcome, effect: goalEffect(outcome.snapshot.subs) };
    },
    'goal.remove': async ({ amount }) => {
      const outcome = await goals.removeSubs(amount);
      return { result: outcome, effect: goalEffect(outcome.snapshot.subs) };
    },
    'goal.reset': async () => {
      const state = await goals.reset();
      return { result: state, effect: goalEffect(state.subs) };
    },

    // Le compte change d'unité avec le mode et ne veut plus rien dire : il repart de zéro. Les
    // paliers restent, au streamer de les relire. Redemander le mode courant n'efface rien.
    'goal.mode': async ({ mode }) => {
      if (config.get().goals.mode === mode) {
        return { result: undefined, effect: null };
      }
      await config.update({ goals: { mode, unitLabel: GOAL_MODE_UNIT_LABELS[mode] } });
      const state = await goals.reset();
      scoped.info('mode de la barre d’objectif changé', { mode });
      return { result: undefined, effect: goalEffect(state.subs) };
    },

    'happy-hour.schedule': async ({ startAt, endAt }) => {
      const window = await happyHourSchedule.set({ startAt, endAt });
      return { result: window, effect: NO_EFFECT };
    },
    'happy-hour.cancel': async () => {
      await happyHourSchedule.cancel();
      return { result: undefined, effect: NO_EFFECT };
    },
  };

  async function trace(
    gesture: PerformableGesture,
    actor: ManualActionActor,
    effect: ManualActionEffect,
  ): Promise<void> {
    try {
      const entry = buildManualActionEntry({
        id: generateId(),
        recordedAt: clock.now(),
        actor,
        gesture,
        effect,
      });
      await history.recordAction(entry);
    } catch (error) {
      scoped.error('geste manuel appliqué mais non tracé', { action: gesture.action, cause: error });
    }
  }

  return {
    async perform<G extends PerformableGesture>(
      gesture: G,
      actor: ManualActionActor,
    ): Promise<ManualActionResults[G['action']]> {
      // TypeScript ne relie pas le type d'un gestionnaire à celui du geste qui l'indexe : la table
      // `Handlers` garantit pourtant que chaque geste a le sien, et qu'il rend le bon résultat.
      const handler = handlers[gesture.action] as (
        request: G,
      ) => Promise<Performed<ManualActionResults[G['action']]>>;

      const performed = await handler(gesture);

      if (performed.effect !== null) {
        await trace(gesture, actor, performed.effect);
      }

      return performed.result;
    },
  };
}
