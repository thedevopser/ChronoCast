import { beforeEach, describe, expect, it } from 'vitest';

import {
  createManualActionService,
  PANEL_ACTOR,
  type ManualActionService,
} from '../../../src/core/app/manual-action-service.js';
import type {
  CounterEventOutcome,
  CounterService,
} from '../../../src/core/counter/counter-service.js';
import type { CounterState } from '../../../src/core/counter/counter-state.js';
import type { DomainEvent } from '../../../src/core/events/domain-event.js';
import type { EventHistoryService } from '../../../src/core/history/event-history-service.js';
import type { ManualActionEntry } from '../../../src/core/history/manual-action-entry.js';
import { createLogger, type LogSink } from '../../../src/core/logging/logger.js';
import { API_NOW, createApiDoubles, type ApiDoubles } from '../../helpers/api-context.js';

const SILENT_SINK: LogSink = { name: 'silencieux', write: () => undefined };

const RECORDED_AT = 1_700_000_500_000;

interface Harness {
  readonly service: ManualActionService;
  readonly traces: ManualActionEntry[];
  readonly doubles: ApiDoubles;
}

function withStatus(state: CounterState, status: CounterState['status']): CounterState {
  return { ...state, status };
}

function createHarness(
  overrides: {
    counter?: Partial<CounterService>;
    history?: Partial<EventHistoryService>;
    creditEvent?: (event: DomainEvent) => Promise<CounterEventOutcome>;
  } = {},
  traced: string[] = [],
  tracedActors: string[] = [],
): Harness {
  const doubles = createApiDoubles();
  const traces: ManualActionEntry[] = [];
  let sequence = 0;

  const history: EventHistoryService = {
    ...doubles.context.history,
    recordAction: (entry) => {
      traces.push(entry);
      return Promise.resolve();
    },
    ...overrides.history,
  };

  const service = createManualActionService({
    counter: { ...doubles.context.counter, ...overrides.counter },
    goals: doubles.context.goals,
    config: doubles.context.config,
    happyHourSchedule: doubles.context.happyHourSchedule,
    freezeSchedule: doubles.context.freezeSchedule,
    history,
    creditEvent:
      overrides.creditEvent ??
      ((event) => {
        doubles.calls.push(`credit:${event.type}`);
        return Promise.resolve({
          reward: { seconds: 180, applied: true, reason: 'sub tier1' },
          state: doubles.counterState,
        });
      }),
    onTraced: (gesture, actor) => {
      traced.push(gesture.action);
      tracedActors.push(actor.origin);
    },
    clock: { now: () => RECORDED_AT, monotonicMs: () => 0 },
    generateId: () => {
      sequence += 1;
      return `action-${String(sequence)}`;
    },
    logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
  });

  return { service, traces, doubles };
}

describe('createManualActionService', () => {
  let harness: Harness;

  beforeEach(() => {
    harness = createHarness();
  });

  it('trace un ajout de temps du panneau avec sa durée, sa raison et le restant après coup', async () => {
    const state = await harness.service.perform(
      { action: 'counter.add', seconds: 300, reason: 'ajout manuel' },
      PANEL_ACTOR,
    );

    expect(state).toBe(harness.doubles.counterState);
    expect(harness.doubles.calls).toContain('counter.addTime:300:ajout manuel');
    expect(harness.traces).toEqual([
      {
        kind: 'action',
        id: 'action-1',
        recordedAt: RECORDED_AT,
        actor: { origin: 'panel' },
        gesture: { action: 'counter.add', seconds: 300, reason: 'ajout manuel' },
        effect: { remainingMsAfter: state.remainingMs, goalCountAfter: null },
      },
    ]);
  });

  it('trace un retrait de temps', async () => {
    await harness.service.perform(
      { action: 'counter.remove', seconds: 60, reason: 'retrait manuel' },
      PANEL_ACTOR,
    );

    expect(harness.doubles.calls).toContain('counter.removeTime:60:retrait manuel');
    expect(harness.traces[0]?.gesture).toEqual({
      action: 'counter.remove',
      seconds: 60,
      reason: 'retrait manuel',
    });
  });

  it('trace la valeur de départ écrite', async () => {
    await harness.service.perform({ action: 'counter.initial', seconds: 7_200 }, PANEL_ACTOR);

    expect(harness.doubles.calls).toContain('counter.setInitialSeconds:7200');
    expect(harness.traces[0]?.gesture).toEqual({ action: 'counter.initial', seconds: 7_200 });
  });

  it('trace une remise à zéro du compteur', async () => {
    await harness.service.perform({ action: 'counter.reset' }, PANEL_ACTOR);

    expect(harness.doubles.calls).toContain('counter.reset');
    expect(harness.traces[0]?.gesture).toEqual({ action: 'counter.reset' });
  });

  it('trace une pause qui arrête un compteur en marche', async () => {
    const running = withStatus(harness.doubles.counterState, 'running');
    const paused = withStatus(running, 'paused');
    harness = createHarness({
      counter: { getState: () => running, pause: () => Promise.resolve(paused) },
    });

    const state = await harness.service.perform({ action: 'counter.pause' }, PANEL_ACTOR);

    expect(state).toBe(paused);
    expect(harness.traces).toHaveLength(1);
    expect(harness.traces[0]?.effect.remainingMsAfter).toBe(paused.remainingMs);
  });

  it('ne trace pas une pause demandée sur un compteur déjà en pause', async () => {
    const paused = withStatus(harness.doubles.counterState, 'paused');
    harness = createHarness({
      counter: { getState: () => paused, pause: () => Promise.resolve(paused) },
    });

    await expect(harness.service.perform({ action: 'counter.pause' }, PANEL_ACTOR)).resolves.toBe(
      paused,
    );
    expect(harness.traces).toEqual([]);
  });

  it('trace une reprise qui relance un compteur en pause', async () => {
    const paused = withStatus(harness.doubles.counterState, 'paused');
    const running = withStatus(paused, 'running');
    harness = createHarness({
      counter: { getState: () => paused, resume: () => Promise.resolve(running) },
    });

    await harness.service.perform({ action: 'counter.resume' }, PANEL_ACTOR);

    expect(harness.traces[0]?.gesture).toEqual({ action: 'counter.resume' });
  });

  it('ne trace pas une reprise demandée sur un compteur déjà en marche', async () => {
    const running = withStatus(harness.doubles.counterState, 'running');
    harness = createHarness({
      counter: { getState: () => running, resume: () => Promise.resolve(running) },
    });

    await harness.service.perform({ action: 'counter.resume' }, PANEL_ACTOR);

    expect(harness.traces).toEqual([]);
  });

  it('trace le compte de la barre écrit à la main', async () => {
    const state = await harness.service.perform({ action: 'goal.set', count: 12 }, PANEL_ACTOR);

    expect(state.subs).toBe(12);
    expect(harness.traces[0]).toMatchObject({
      gesture: { action: 'goal.set', count: 12 },
      effect: { remainingMsAfter: null, goalCountAfter: 12 },
    });
  });

  it('trace un ajout de points avec le compte de la barre après coup', async () => {
    const outcome = await harness.service.perform({ action: 'goal.add', amount: 3 }, PANEL_ACTOR);

    expect(outcome.snapshot.subs).toBe(10);
    expect(harness.traces[0]).toMatchObject({
      gesture: { action: 'goal.add', amount: 3 },
      effect: { goalCountAfter: 10 },
    });
  });

  it('trace un retrait de points', async () => {
    await harness.service.perform({ action: 'goal.remove', amount: 2 }, PANEL_ACTOR);

    expect(harness.doubles.calls).toContain('goals.removeSubs:2');
    expect(harness.traces[0]?.effect.goalCountAfter).toBe(5);
  });

  it('trace une remise à zéro de la barre', async () => {
    await harness.service.perform({ action: 'goal.reset' }, PANEL_ACTOR);

    expect(harness.traces[0]).toMatchObject({
      gesture: { action: 'goal.reset' },
      effect: { goalCountAfter: 0 },
    });
  });

  it('change le mode de la barre, remet son compte à zéro et trace un seul geste', async () => {
    await harness.service.perform({ action: 'goal.mode', mode: 'subs' }, PANEL_ACTOR);

    expect(harness.doubles.config.goals.mode).toBe('subs');
    expect(harness.doubles.config.goals.unitLabel).toBe('abo.');
    expect(harness.doubles.calls).toContain('goals.reset');
    expect(harness.traces).toHaveLength(1);
    expect(harness.traces[0]).toMatchObject({
      gesture: { action: 'goal.mode', mode: 'subs' },
      effect: { goalCountAfter: 0 },
    });
  });

  it('ne touche à rien et ne trace rien quand le mode demandé est déjà le mode courant', async () => {
    await harness.service.perform({ action: 'goal.mode', mode: 'points' }, PANEL_ACTOR);

    expect(harness.doubles.calls).not.toContain('config.update');
    expect(harness.doubles.calls).not.toContain('goals.reset');
    expect(harness.traces).toEqual([]);
  });

  it('trace la programmation du Happy Hour avec ses deux bornes', async () => {
    const window = { startAt: API_NOW + 60_000, endAt: API_NOW + 3_660_000 };

    const scheduled = await harness.service.perform(
      { action: 'happy-hour.schedule', ...window },
      PANEL_ACTOR,
    );

    expect(scheduled).toEqual(window);
    expect(harness.traces[0]).toMatchObject({
      gesture: { action: 'happy-hour.schedule', ...window },
      effect: { remainingMsAfter: null, goalCountAfter: null },
    });
  });

  it('ne trace pas une programmation refusée du Happy Hour', async () => {
    await expect(
      harness.service.perform(
        { action: 'happy-hour.schedule', startAt: API_NOW + 60_000, endAt: API_NOW },
        PANEL_ACTOR,
      ),
    ).rejects.toThrow();

    expect(harness.traces).toEqual([]);
  });

  it('trace l’annulation du Happy Hour', async () => {
    await harness.service.perform({ action: 'happy-hour.cancel' }, PANEL_ACTOR);

    expect(harness.traces[0]?.gesture).toEqual({ action: 'happy-hour.cancel' });
  });

  describe('test de l’overlay', () => {
    const TEST_EVENT: DomainEvent = {
      id: 'test-1',
      type: 'sub',
      tier: 'tier1',
      occurredAt: RECORDED_AT,
      userId: 'test',
      userName: 'Essai',
      source: 'manual',
    };

    it('crédite l’événement simulé et rend ce que le barème en a fait', async () => {
      const outcome = await harness.service.perform(
        { action: 'overlay.test', event: TEST_EVENT },
        PANEL_ACTOR,
      );

      expect(harness.doubles.calls).toContain('credit:sub');
      expect(outcome.reward.seconds).toBe(180);
    });

    it('le trace comme un test, avec le type simulé, le pseudo et les secondes créditées', async () => {
      await harness.service.perform({ action: 'overlay.test', event: TEST_EVENT }, PANEL_ACTOR);

      expect(harness.traces).toEqual([
        expect.objectContaining({
          actor: { origin: 'panel' },
          gesture: {
            action: 'overlay.test',
            eventType: 'sub',
            userName: 'Essai',
            rewardSeconds: 180,
          },
          effect: {
            remainingMsAfter: harness.doubles.counterState.remainingMs,
            goalCountAfter: 7,
          },
        }),
      ]);
    });

    it('accepte des secondes fractionnaires, le barème des bits arrondissant à la milliseconde', async () => {
      harness = createHarness({
        creditEvent: () =>
          Promise.resolve({
            reward: { seconds: 0.6, applied: true, reason: 'bits' },
            state: createApiDoubles().counterState,
          }),
      });

      await harness.service.perform(
        { action: 'overlay.test', event: { ...TEST_EVENT, type: 'bits', bits: 1 } },
        PANEL_ACTOR,
      );

      expect(harness.traces[0]?.gesture).toMatchObject({ rewardSeconds: 0.6 });
    });
  });

  it('prévient après chaque geste consigné, et seulement alors', async () => {
    const traced: string[] = [];
    const paused = withStatus(harness.doubles.counterState, 'paused');
    harness = createHarness(
      { counter: { getState: () => paused, pause: () => Promise.resolve(paused) } },
      traced,
    );

    await harness.service.perform({ action: 'counter.reset' }, PANEL_ACTOR);
    await harness.service.perform({ action: 'counter.pause' }, PANEL_ACTOR);

    expect(traced).toEqual(['counter.reset']);
  });

  it('dit qui a fait le geste consigné', async () => {
    const tracedActors: string[] = [];
    harness = createHarness({}, [], tracedActors);

    await harness.service.perform({ action: 'counter.reset' }, { origin: 'schedule' });
    await harness.service.perform({ action: 'counter.reset' }, PANEL_ACTOR);

    expect(tracedActors).toEqual(['schedule', 'panel']);
  });

  describe('gel programmé', () => {
    const FREEZE = { mode: 'freeze', startAt: API_NOW + 60_000, endAt: API_NOW + 3_660_000 } as const;

    it('trace la plage de gel avec son mode et ses deux bornes', async () => {
      const posted = await harness.service.perform({ action: 'freeze.schedule', ...FREEZE }, PANEL_ACTOR);

      expect(posted).toEqual({ ...FREEZE, holdsPause: false });
      expect(harness.traces[0]).toMatchObject({
        actor: { origin: 'panel' },
        gesture: { action: 'freeze.schedule', ...FREEZE },
        effect: { remainingMsAfter: null, goalCountAfter: null },
      });
    });

    it('trace la reprise seule avec l’heure de pose comme début', async () => {
      await harness.service.perform(
        { action: 'freeze.schedule', mode: 'resume', endAt: API_NOW + 60_000 },
        PANEL_ACTOR,
      );

      expect(harness.traces.at(-1)?.gesture).toEqual({
        action: 'freeze.schedule',
        mode: 'resume',
        startAt: API_NOW,
        endAt: API_NOW + 60_000,
      });
    });

    it('ne trace pas une plage de gel refusée', async () => {
      await expect(
        harness.service.perform(
          { action: 'freeze.schedule', mode: 'resume', endAt: API_NOW - 1 },
          PANEL_ACTOR,
        ),
      ).rejects.toThrow();

      expect(harness.traces).toEqual([]);
    });

    it('trace l’annulation du gel', async () => {
      await harness.service.perform({ action: 'freeze.cancel' }, PANEL_ACTOR);

      expect(harness.traces[0]?.gesture).toEqual({ action: 'freeze.cancel' });
    });
  });

  it('donne à chaque trace son propre identifiant', async () => {
    await harness.service.perform({ action: 'counter.reset' }, PANEL_ACTOR);
    await harness.service.perform({ action: 'goal.reset' }, PANEL_ACTOR);

    expect(harness.traces.map((trace) => trace.id)).toEqual(['action-1', 'action-2']);
  });

  it('applique le geste et rend son résultat même si sa trace ne peut pas s’écrire', async () => {
    harness = createHarness({
      history: { recordAction: () => Promise.reject(new Error('disque plein')) },
    });

    await expect(
      harness.service.perform({ action: 'goal.add', amount: 1 }, PANEL_ACTOR),
    ).resolves.toMatchObject({ snapshot: { subs: 8 } });
    expect(harness.doubles.calls).toContain('goals.addSubs:1');
  });
});
