import type { ConfigService } from '../config/config-service.js';
import type { CounterEventOutcome, CounterService } from '../counter/counter-service.js';
import type { CounterState } from '../counter/counter-state.js';
import type { DomainEvent } from '../events/domain-event.js';
import type { GoalOutcome, GoalService, GoalState } from '../goals/goal-service.js';
import type { FreezeRequest, FreezeSchedule, FreezeView } from '../freeze/freeze-schedule.js';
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

export const SCHEDULE_ACTOR: ManualActionActor = { origin: 'schedule' };

// Le libellé écrit après le compte suit le mode : un compte d'abonnements ne se lit pas en points.
const GOAL_MODE_UNIT_LABELS = { points: 'points', subs: 'abo.' } as const;

const NO_EFFECT: ManualActionEffect = { remainingMsAfter: null, goalCountAfter: null };

// Le test de l'overlay se demande avec l'événement à simuler, et se consigne avec ce que le barème
// en a fait : c'est le seul geste dont la demande et la trace diffèrent.
export interface OverlayTestRequest {
  readonly action: 'overlay.test';
  readonly event: DomainEvent;
}

// La reprise seule se demande sans début : c'est l'heure de pose, que la trace consigne.
export type FreezeScheduleRequest = { readonly action: 'freeze.schedule' } & FreezeRequest;

export type ManualActionRequest =
  | Exclude<ManualActionGesture, { action: 'overlay.test' | 'freeze.schedule' }>
  | OverlayTestRequest
  | FreezeScheduleRequest;

type ManualActionName = ManualActionRequest['action'];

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
  readonly 'freeze.schedule': FreezeView;
  readonly 'freeze.cancel': undefined;
  readonly 'overlay.test': CounterEventOutcome;
}

export interface ManualActionService {
  perform<R extends ManualActionRequest>(
    request: R,
    actor: ManualActionActor,
  ): Promise<ManualActionResults[R['action']]>;
}

export interface ManualActionServiceOptions {
  readonly counter: CounterService;
  readonly goals: GoalService;
  readonly config: ConfigService;
  readonly happyHourSchedule: HappyHourSchedule;
  readonly freezeSchedule: FreezeSchedule;
  readonly history: EventHistoryService;

  // Crédite un événement comme s'il venait de Twitch — barème, barre, diffusion — sans le consigner
  // comme soutien.
  readonly creditEvent: (event: DomainEvent) => Promise<CounterEventOutcome>;

  readonly clock: Clock;
  readonly generateId: () => string;
  readonly logger: Logger;

  // Appelé après chaque geste qui a laissé une trace : ce qui se calcule depuis l'historique peut
  // alors se remettre à jour.
  readonly onTraced?: (gesture: ManualActionGesture, actor: ManualActionActor) => void;
}

interface Trace {
  readonly gesture: ManualActionGesture;
  readonly effect: ManualActionEffect;
}

// Une trace `null` dit que le geste n'a rien changé : il ne laisse alors rien dans l'historique.
interface Performed<R> {
  readonly result: R;
  readonly trace: Trace | null;
}

type Handlers = {
  readonly [A in ManualActionName]: (
    request: Extract<ManualActionRequest, { action: A }>,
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
  const {
    counter,
    goals,
    config,
    happyHourSchedule,
    freezeSchedule,
    history,
    creditEvent,
    clock,
    generateId,
  } = options;
  const scoped = options.logger.child('manual-actions');

  async function onCounter(
    gesture: ManualActionGesture,
    change: () => Promise<CounterState>,
  ): Promise<Performed<CounterState>> {
    const state = await change();
    return { result: state, trace: { gesture, effect: counterEffect(state) } };
  }

  async function onCounterStatus(
    gesture: ManualActionGesture,
    change: () => Promise<CounterState>,
  ): Promise<Performed<CounterState>> {
    const before = counter.getState().status;
    const state = await change();
    const trace = state.status === before ? null : { gesture, effect: counterEffect(state) };
    return { result: state, trace };
  }

  const handlers: Handlers = {
    'counter.pause': (request) => onCounterStatus(request, () => counter.pause()),
    'counter.resume': (request) => onCounterStatus(request, () => counter.resume()),
    'counter.reset': (request) => onCounter(request, () => counter.reset()),
    'counter.add': (request) =>
      onCounter(request, () => counter.addTime(request.seconds, request.reason)),
    'counter.remove': (request) =>
      onCounter(request, () => counter.removeTime(request.seconds, request.reason)),
    'counter.initial': (request) =>
      onCounter(request, () => counter.setInitialSeconds(request.seconds)),

    'goal.set': async (request) => {
      const state = await goals.setSubs(request.count);
      return { result: state, trace: { gesture: request, effect: goalEffect(state.subs) } };
    },
    'goal.add': async (request) => {
      const outcome = await goals.addSubs(request.amount);
      return {
        result: outcome,
        trace: { gesture: request, effect: goalEffect(outcome.snapshot.subs) },
      };
    },
    'goal.remove': async (request) => {
      const outcome = await goals.removeSubs(request.amount);
      return {
        result: outcome,
        trace: { gesture: request, effect: goalEffect(outcome.snapshot.subs) },
      };
    },
    'goal.reset': async (request) => {
      const state = await goals.reset();
      return { result: state, trace: { gesture: request, effect: goalEffect(state.subs) } };
    },

    // Le compte change d'unité avec le mode et ne veut plus rien dire : il repart de zéro. Les
    // paliers restent, au streamer de les relire. Redemander le mode courant n'efface rien.
    'goal.mode': async (request) => {
      const { mode } = request;
      if (config.get().goals.mode === mode) {
        return { result: undefined, trace: null };
      }
      await config.update({ goals: { mode, unitLabel: GOAL_MODE_UNIT_LABELS[mode] } });
      const state = await goals.reset();
      scoped.info('mode de la barre d’objectif changé', { mode });
      return { result: undefined, trace: { gesture: request, effect: goalEffect(state.subs) } };
    },

    'happy-hour.schedule': async (request) => {
      const window = await happyHourSchedule.set({
        startAt: request.startAt,
        endAt: request.endAt,
      });
      return { result: window, trace: { gesture: request, effect: NO_EFFECT } };
    },
    'happy-hour.cancel': async (request) => {
      await happyHourSchedule.cancel();
      return { result: undefined, trace: { gesture: request, effect: NO_EFFECT } };
    },

    'freeze.schedule': async ({ action: _action, ...request }) => {
      const posted = await freezeSchedule.set(request);
      const { mode, startAt, endAt } = posted;
      return {
        result: posted,
        trace: { gesture: { action: 'freeze.schedule', mode, startAt, endAt }, effect: NO_EFFECT },
      };
    },
    'freeze.cancel': async (request) => {
      await freezeSchedule.cancel();
      return { result: undefined, trace: { gesture: request, effect: NO_EFFECT } };
    },

    'overlay.test': async ({ event }) => {
      const outcome = await creditEvent(event);
      return {
        result: outcome,
        trace: {
          gesture: {
            action: 'overlay.test',
            eventType: event.type,
            userName: event.userName,
            rewardSeconds: outcome.reward.seconds,
          },
          effect: {
            remainingMsAfter: outcome.state.remainingMs,
            goalCountAfter: goals.getSnapshot().subs,
          },
        },
      };
    },
  };

  async function record(trace: Trace, actor: ManualActionActor): Promise<void> {
    try {
      const entry = buildManualActionEntry({
        id: generateId(),
        recordedAt: clock.now(),
        actor,
        gesture: trace.gesture,
        effect: trace.effect,
      });
      await history.recordAction(entry);
    } catch (error) {
      scoped.error('geste manuel appliqué mais non tracé', {
        action: trace.gesture.action,
        cause: error,
      });
    }
  }

  return {
    async perform<R extends ManualActionRequest>(
      request: R,
      actor: ManualActionActor,
    ): Promise<ManualActionResults[R['action']]> {
      // TypeScript ne relie pas le type d'un gestionnaire à celui de la demande qui l'indexe : la
      // table `Handlers` garantit pourtant que chaque geste a le sien, et qu'il rend le bon résultat.
      const handler = handlers[request.action] as (
        demand: R,
      ) => Promise<Performed<ManualActionResults[R['action']]>>;

      const performed = await handler(request);

      if (performed.trace !== null) {
        await record(performed.trace, actor);
        options.onTraced?.(performed.trace.gesture, actor);
      }

      return performed.result;
    },
  };
}
