import { describe, expect, it } from 'vitest';

import {
  buildManualActionEntry,
  InvalidManualActionError,
  MANUAL_ACTIONS,
  type ManualActionDraft,
} from '../../../src/core/history/manual-action-entry.js';

const NO_EFFECT = { remainingMsAfter: null, goalCountAfter: null } as const;

function draft(overrides: Partial<ManualActionDraft> = {}): ManualActionDraft {
  return {
    id: 'action-1',
    recordedAt: 1_700_000_000_000,
    actor: { origin: 'panel' },
    gesture: { action: 'counter.add', seconds: 300, reason: 'ajout manuel' },
    effect: { remainingMsAfter: 3_900_000, goalCountAfter: null },
    ...overrides,
  };
}

describe('buildManualActionEntry', () => {
  it('construit une entrée de nature « action » à partir du geste, de son auteur et de son effet', () => {
    expect(buildManualActionEntry(draft())).toEqual({
      kind: 'action',
      id: 'action-1',
      recordedAt: 1_700_000_000_000,
      actor: { origin: 'panel' },
      gesture: { action: 'counter.add', seconds: 300, reason: 'ajout manuel' },
      effect: { remainingMsAfter: 3_900_000, goalCountAfter: null },
    });
  });

  it('signe un geste du chat du modérateur qui l’a fait', () => {
    const entry = buildManualActionEntry(
      draft({
        actor: { origin: 'chat', userId: '77', userName: 'Modo' },
        gesture: { action: 'counter.pause' },
      }),
    );

    expect(entry.actor).toEqual({ origin: 'chat', userId: '77', userName: 'Modo' });
  });

  it('signe de la plage programmée la pause et la reprise qu’elle fait', () => {
    const entry = buildManualActionEntry(
      draft({ actor: { origin: 'schedule' }, gesture: { action: 'counter.resume' } }),
    );

    expect(entry.actor).toEqual({ origin: 'schedule' });
  });

  it('consigne une plage de gel avec son mode et ses deux bornes', () => {
    const gesture = { action: 'freeze.schedule', mode: 'resume', startAt: 10, endAt: 20 } as const;

    expect(buildManualActionEntry(draft({ gesture, effect: NO_EFFECT })).gesture).toEqual(gesture);
    expect(
      buildManualActionEntry(draft({ gesture: { action: 'freeze.cancel' }, effect: NO_EFFECT }))
        .gesture,
    ).toEqual({ action: 'freeze.cancel' });
  });

  it('refuse une plage de gel d’un mode inconnu', () => {
    const gesture = { action: 'freeze.schedule', mode: 'toujours', startAt: 10, endAt: 20 };

    expect(() =>
      buildManualActionEntry(draft({ gesture: gesture as never, effect: NO_EFFECT })),
    ).toThrow(InvalidManualActionError);
  });

  it('accepte un geste sans effet mesurable', () => {
    const entry = buildManualActionEntry(
      draft({ gesture: { action: 'happy-hour.cancel' }, effect: NO_EFFECT }),
    );

    expect(entry.effect).toEqual(NO_EFFECT);
  });

  it('porte le compte de la barre après un ajustement de points', () => {
    const entry = buildManualActionEntry(
      draft({
        gesture: { action: 'goal.add', amount: 5 },
        effect: { remainingMsAfter: null, goalCountAfter: 42 },
      }),
    );

    expect(entry.effect.goalCountAfter).toBe(42);
  });

  it('connaît chacun des gestes du périmètre', () => {
    expect(MANUAL_ACTIONS).toEqual([
      'counter.pause',
      'counter.resume',
      'counter.reset',
      'counter.add',
      'counter.remove',
      'counter.initial',
      'goal.set',
      'goal.add',
      'goal.remove',
      'goal.mode',
      'goal.reset',
      'happy-hour.schedule',
      'happy-hour.cancel',
      'freeze.schedule',
      'freeze.cancel',
      'overlay.test',
    ]);
  });

  it('refuse un identifiant vide', () => {
    expect(() => buildManualActionEntry(draft({ id: '' }))).toThrow(InvalidManualActionError);
  });

  it('refuse un horodatage négatif ou non entier', () => {
    expect(() => buildManualActionEntry(draft({ recordedAt: -1 }))).toThrow(
      InvalidManualActionError,
    );
    expect(() => buildManualActionEntry(draft({ recordedAt: 1.5 }))).toThrow(
      InvalidManualActionError,
    );
  });

  it('refuse un geste du chat sans pseudo', () => {
    expect(() =>
      buildManualActionEntry(
        draft({
          actor: { origin: 'chat', userId: '77', userName: '' },
          gesture: { action: 'counter.pause' },
        }),
      ),
    ).toThrow(InvalidManualActionError);
  });

  it('refuse un ajout de temps nul', () => {
    expect(() =>
      buildManualActionEntry(
        draft({ gesture: { action: 'counter.add', seconds: 0, reason: 'ajout manuel' } }),
      ),
    ).toThrow(InvalidManualActionError);
  });

  it('refuse un geste inconnu', () => {
    const unknown = { action: 'config.import' } as unknown as ManualActionDraft['gesture'];

    expect(() => buildManualActionEntry(draft({ gesture: unknown }))).toThrow(
      InvalidManualActionError,
    );
  });

  it('accepte un restant fractionnaire, le décompte avançant sur une horloge monotone', () => {
    const entry = buildManualActionEntry(
      draft({ effect: { remainingMsAfter: 3_899_987.4, goalCountAfter: null } }),
    );

    expect(entry.effect.remainingMsAfter).toBe(3_899_987.4);
  });

  it('refuse un restant négatif', () => {
    expect(() =>
      buildManualActionEntry(draft({ effect: { remainingMsAfter: -1, goalCountAfter: null } })),
    ).toThrow(InvalidManualActionError);
  });

  it('nomme le geste refusé dans le message d’erreur', () => {
    expect(() =>
      buildManualActionEntry(draft({ gesture: { action: 'goal.remove', amount: -3 } })),
    ).toThrow(/goal\.remove/u);
  });
});
