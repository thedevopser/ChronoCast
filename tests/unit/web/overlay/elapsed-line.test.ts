import { describe, expect, it } from 'vitest';

import { elapsedLineText } from '../../../../src/web/overlay/elapsed-line.js';

const STARTED_AT = Date.UTC(2026, 11, 12, 18, 0, 0);
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const FORMAT = { showDays: true, hideEmptyHours: false };

describe('elapsedLineText', () => {
  it('ne montre rien tant que le subathon n’a pas démarré', () => {
    const text = elapsedLineText({
      counter: { startedAt: null, finishedAt: null },
      now: STARTED_AT,
      label: 'En live depuis',
      format: FORMAT,
    });

    expect(text).toBeNull();
  });

  it('écrit le libellé puis la durée écoulée depuis le départ', () => {
    const text = elapsedLineText({
      counter: { startedAt: STARTED_AT, finishedAt: null },
      now: STARTED_AT + DAY_MS + 4 * HOUR_MS + 12 * 60_000 + 33_000,
      label: 'En live depuis',
      format: FORMAT,
    });

    expect(text).toBe('En live depuis 1j 04:12:33');
  });

  it('suit le format du décompte', () => {
    const text = elapsedLineText({
      counter: { startedAt: STARTED_AT, finishedAt: null },
      now: STARTED_AT + 26 * HOUR_MS,
      label: 'Depuis',
      format: { showDays: false, hideEmptyHours: false },
    });

    expect(text).toBe('Depuis 26:00:00');
  });

  it('fige la durée au passage à zéro, comme le bilan', () => {
    const text = elapsedLineText({
      counter: { startedAt: STARTED_AT, finishedAt: STARTED_AT + 2 * HOUR_MS },
      now: STARTED_AT + 9 * HOUR_MS,
      label: 'En live depuis',
      format: FORMAT,
    });

    expect(text).toBe('En live depuis 02:00:00');
  });

  it('ne donne jamais une durée négative quand l’horloge recule', () => {
    const text = elapsedLineText({
      counter: { startedAt: STARTED_AT, finishedAt: null },
      now: STARTED_AT - HOUR_MS,
      label: 'En live depuis',
      format: FORMAT,
    });

    expect(text).toBe('En live depuis 00:00:00');
  });

  it('montre la durée seule quand le libellé est vide', () => {
    const text = elapsedLineText({
      counter: { startedAt: STARTED_AT, finishedAt: null },
      now: STARTED_AT + 90_000,
      label: '',
      format: FORMAT,
    });

    expect(text).toBe('00:01:30');
  });

  it('ignore les espaces autour du libellé', () => {
    const text = elapsedLineText({
      counter: { startedAt: STARTED_AT, finishedAt: null },
      now: STARTED_AT + 90_000,
      label: '  En live depuis  ',
      format: FORMAT,
    });

    expect(text).toBe('En live depuis 00:01:30');
  });
});
