import { describe, expect, it } from 'vitest';

import { configSchema, type GoalsConfig } from '../../../src/core/config/schema.js';
import type { SupportEntry } from '../../../src/core/history/event-history-service.js';
import { supportPoints } from '../../../src/core/summary/support-points.js';

const POINTS_GOALS: GoalsConfig = configSchema.parse({}).goals;
const SUBS_GOALS: GoalsConfig = configSchema.parse({ goals: { mode: 'subs' } }).goals;

function support(overrides: Partial<SupportEntry> = {}): SupportEntry {
  return {
    kind: 'support',
    id: 'evt-1',
    type: 'sub',
    occurredAt: 1_000,
    recordedAt: 1_000,
    userId: '7',
    userName: 'Alice',
    source: 'eventsub',
    detail: 'tier1',
    rewardSeconds: 180,
    applied: true,
    reason: 'sub',
    remainingMsAfter: 3_600_000,
    ...overrides,
  };
}

describe('supportPoints', () => {
  it('rend les points enregistrés avec le soutien, quel que soit le barème actuel', () => {
    expect(supportPoints(support({ detail: 'tier1', goalPoints: 1_234 }), POINTS_GOALS)).toBe(1_234);
  });

  it('recalcule un abonnement ancien selon son tier', () => {
    expect(supportPoints(support({ type: 'sub', detail: 'tier2' }), POINTS_GOALS)).toBe(1_000);
  });

  it('recalcule un réabonnement ancien selon son tier', () => {
    expect(supportPoints(support({ type: 'resub', detail: 'tier3' }), POINTS_GOALS)).toBe(2_500);
  });

  it('compte un don ancien comme du tier 1, faute de tier noté', () => {
    expect(supportPoints(support({ type: 'gift', detail: 5 }), POINTS_GOALS)).toBe(2_500);
  });

  it('compte un bit pour un point en mode points', () => {
    expect(supportPoints(support({ type: 'bits', detail: 350 }), POINTS_GOALS)).toBe(350);
  });

  it('ne compte pas les bits en mode abonnements', () => {
    expect(supportPoints(support({ type: 'bits', detail: 350 }), SUBS_GOALS)).toBe(0);
  });

  it('ne compte rien pour une commande de chat', () => {
    expect(supportPoints(support({ type: 'command', detail: 'addtime' }), POINTS_GOALS)).toBe(0);
  });

  it('compte un abonnement de tier illisible comme du tier 1', () => {
    expect(supportPoints(support({ type: 'sub', detail: null }), POINTS_GOALS)).toBe(500);
  });

  it('ne compte rien pour une quantité illisible', () => {
    expect(supportPoints(support({ type: 'bits', detail: 'beaucoup' }), POINTS_GOALS)).toBe(0);
    expect(supportPoints(support({ type: 'gift', detail: null }), POINTS_GOALS)).toBe(0);
  });
});
