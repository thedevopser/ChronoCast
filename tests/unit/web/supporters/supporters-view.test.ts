import { describe, expect, it } from 'vitest';

import { configSchema } from '../../../../src/core/config/schema.js';
import type { SupportersConfig, SupportersMessage } from '../../../../src/web/shared/protocol.js';
import {
  WAITING_TEXT,
  supportersDisplay,
} from '../../../../src/web/supporters/supporters-view.js';

function config(patch: Record<string, unknown> = {}): SupportersConfig {
  return configSchema.parse({ supporters: patch }).supporters;
}

const MESSAGE: SupportersMessage = {
  type: 'supporters',
  recent: [
    { id: 'e6', userName: 'Frank', type: 'sub', amount: null },
    { id: 'e5', userName: 'Eve', type: 'resub', amount: null },
    { id: 'e4', userName: 'Dave', type: 'bits', amount: 1_500 },
    { id: 'e3', userName: 'Carol', type: 'gift', amount: 5 },
    { id: 'e2', userName: 'Bob', type: 'bits', amount: 1 },
    { id: 'e1', userName: 'Alice', type: 'gift', amount: 1 },
  ],
  top: [
    { userId: '1', userName: 'Alice', points: 12_500 },
    { userId: '2', userName: 'Bob', points: 500 },
  ],
};

describe('supportersDisplay', () => {
  it('décrit chaque soutien par ce qui a été donné, au singulier comme au pluriel', () => {
    const { recent } = supportersDisplay(MESSAGE, config({ recent: { count: 10 } }));

    expect(recent.lines.map((line) => [line.name, line.detail])).toEqual([
      ['Frank', 'abonnement'],
      ['Eve', 'réabonnement'],
      ['Dave', '1 500 bits'],
      ['Carol', '5 subs offerts'],
      ['Bob', '1 bit'],
      ['Alice', '1 sub offert'],
    ]);
  });

  it('n’affiche que le nombre de lignes réglé', () => {
    expect(supportersDisplay(MESSAGE, config({ recent: { count: 2 } })).recent.lines).toHaveLength(2);
    expect(supportersDisplay(MESSAGE, config({ top: { count: 1 } })).top.lines).toHaveLength(1);
  });

  it('numérote le top et écrit ses points', () => {
    const { top } = supportersDisplay(MESSAGE, config());

    expect(top.lines[0]).toEqual({ key: '1', rank: '1.', name: 'Alice', detail: '12 500' });
  });

  it('masque les points du top quand le streamer le demande', () => {
    const { top } = supportersDisplay(MESSAGE, config({ top: { showPoints: false } }));

    expect(top.lines[0]?.detail).toBe('');
  });

  it('écrit un don sans montant connu sans chiffre', () => {
    const message: SupportersMessage = {
      ...MESSAGE,
      recent: [{ id: 't', userName: 'Essai', type: 'bits', amount: null }],
    };

    expect(supportersDisplay(message, config()).recent.lines[0]?.detail).toBe('bits');
  });

  it('cache un bloc désactivé', () => {
    const display = supportersDisplay(MESSAGE, config({ top: { enabled: false } }));

    expect(display.top.visible).toBe(false);
    expect(display.recent.visible).toBe(true);
  });

  it('reprend le titre réglé, vide compris', () => {
    const display = supportersDisplay(MESSAGE, config({ recent: { title: '' }, top: { title: 'Merci !' } }));

    expect(display.recent.title).toBe('');
    expect(display.top.title).toBe('Merci !');
  });

  it('attend les premiers soutiens tant qu’aucun n’est arrivé', () => {
    const display = supportersDisplay({ type: 'supporters', recent: [], top: [] }, config());

    expect(display.recent).toMatchObject({ waiting: true, lines: [] });
    expect(display.top).toMatchObject({ waiting: true, lines: [] });
    expect(WAITING_TEXT).toBe('En attente des premiers soutiens');
  });

  it('attend aussi tant qu’aucun message n’est arrivé', () => {
    expect(supportersDisplay(null, config()).recent.waiting).toBe(true);
  });
});
