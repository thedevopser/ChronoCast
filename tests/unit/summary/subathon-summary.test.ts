import { describe, expect, it } from 'vitest';

import { configSchema, type GoalsConfig } from '../../../src/core/config/schema.js';
import { createInitialState, type CounterState } from '../../../src/core/counter/counter-state.js';
import type {
  HistoryEntry,
  SupportEntry,
} from '../../../src/core/history/event-history-service.js';
import {
  buildManualActionEntry,
  type ManualActionGesture,
} from '../../../src/core/history/manual-action-entry.js';
import { summarizeSubathon } from '../../../src/core/summary/subathon-summary.js';

const GOALS: GoalsConfig = configSchema.parse({}).goals;

const STARTED_AT = 1_700_000_000_000;
const HOUR = 3_600_000;

function counter(overrides: Partial<CounterState> = {}): CounterState {
  return {
    ...createInitialState({ initialMs: 12 * HOUR, now: STARTED_AT }),
    status: 'running',
    startedAt: STARTED_AT,
    ...overrides,
  };
}

let sequence = 0;

function support(overrides: Partial<SupportEntry> = {}): SupportEntry {
  sequence += 1;
  return {
    kind: 'support',
    id: `evt-${String(sequence)}`,
    type: 'sub',
    occurredAt: STARTED_AT + sequence,
    recordedAt: STARTED_AT + sequence,
    userId: 'alice',
    userName: 'Alice',
    source: 'eventsub',
    detail: 'tier1',
    rewardSeconds: 180,
    applied: true,
    reason: 'sub',
    remainingMsAfter: 12 * HOUR,
    goalPoints: 500,
    ...overrides,
  };
}

function gesture(gestureValue: ManualActionGesture): HistoryEntry {
  sequence += 1;
  return buildManualActionEntry({
    id: `action-${String(sequence)}`,
    recordedAt: STARTED_AT + sequence,
    actor: { origin: 'panel' },
    gesture: gestureValue,
    effect: { remainingMsAfter: null, goalCountAfter: null },
  });
}

function summarize(entries: readonly HistoryEntry[], state: CounterState = counter()) {
  return summarizeSubathon({ entries, counter: state, now: STARTED_AT + 2 * HOUR, goals: GOALS });
}

describe('summarizeSubathon', () => {
  describe('bornes', () => {
    it('mesure la durée depuis le démarrage jusqu’à maintenant', () => {
      expect(summarize([])).toMatchObject({
        active: true,
        startedAt: STARTED_AT,
        endedAt: null,
        durationMs: 2 * HOUR,
      });
    });

    it('arrête la durée à la fin du décompte', () => {
      const finished = counter({ status: 'finished', finishedAt: STARTED_AT + HOUR });

      expect(summarize([], finished)).toMatchObject({ endedAt: STARTED_AT + HOUR, durationMs: HOUR });
    });

    it('rend un bilan vide, sans lever, quand aucun subathon n’est en cours', () => {
      const idle = counter({ status: 'idle', startedAt: null });

      expect(summarize([support()], idle)).toEqual({
        active: false,
        startedAt: null,
        endedAt: null,
        durationMs: 0,
        counts: { subs: 0, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 },
        creditedSeconds: { sub: 0, resub: 0, gift: 0, bits: 0, command: 0, total: 0 },
        manualAddedSeconds: 0,
        manualRemovedSeconds: 0,
        contributors: [],
        totalPoints: 0,
      });
    });

    it('ignore ce qui a été consigné avant le démarrage', () => {
      const before = support({ recordedAt: STARTED_AT - 1 });

      expect(summarize([before]).counts.subs).toBe(0);
    });
  });

  describe('comptes et temps', () => {
    it('compte chaque type de soutien', () => {
      const summary = summarize([
        support({ type: 'sub' }),
        support({ type: 'resub', detail: 'tier2' }),
        support({ type: 'gift', detail: 5 }),
        support({ type: 'gift', detail: 3 }),
        support({ type: 'bits', detail: 350 }),
        support({ type: 'bits', detail: 150 }),
        support({ type: 'command', detail: 'addtime', goalPoints: 0 }),
      ]);

      expect(summary.counts).toEqual({ subs: 1, resubs: 1, giftedSubs: 8, bits: 500, commands: 1 });
    });

    it('additionne le temps crédité par type, sans les soutiens non crédités', () => {
      const summary = summarize([
        support({ type: 'sub', rewardSeconds: 180 }),
        support({ type: 'sub', rewardSeconds: 180, applied: false }),
        support({ type: 'bits', detail: 100, rewardSeconds: 0.6 }),
        support({ type: 'command', detail: 'addtime', rewardSeconds: 300, goalPoints: 0 }),
      ]);

      expect(summary.creditedSeconds).toEqual({
        sub: 180,
        resub: 0,
        gift: 0,
        bits: 0.6,
        command: 300,
        total: 480.6,
      });
    });

    it('sépare le temps ajouté et retiré à la main, tests de l’overlay compris', () => {
      const summary = summarize([
        gesture({ action: 'counter.add', seconds: 600, reason: 'oubli' }),
        gesture({ action: 'counter.remove', seconds: 120, reason: 'erreur' }),
        gesture({ action: 'overlay.test', eventType: 'sub', userName: 'Essai', rewardSeconds: 180 }),
        gesture({ action: 'counter.pause' }),
      ]);

      expect(summary).toMatchObject({ manualAddedSeconds: 780, manualRemovedSeconds: 120 });
      expect(summary.creditedSeconds.total).toBe(0);
    });

    it('ignore les anciens tests de l’overlay consignés comme des soutiens', () => {
      const summary = summarize([support({ source: 'manual', userId: 'test', userName: 'Essai' })]);

      expect(summary.counts.subs).toBe(0);
      expect(summary.contributors).toEqual([]);
      expect(summary.totalPoints).toBe(0);
    });
  });

  describe('classement', () => {
    it('additionne les points de chaque contributeur et les trie du plus généreux au moins', () => {
      const summary = summarize([
        support({ userId: 'alice', userName: 'Alice', goalPoints: 500 }),
        support({ userId: 'bob', userName: 'Bob', type: 'bits', detail: 2_000, goalPoints: 2_000 }),
        support({ userId: 'alice', userName: 'Alice', goalPoints: 500 }),
      ]);

      expect(summary.contributors).toEqual([
        { userId: 'bob', userName: 'Bob', points: 2_000 },
        { userId: 'alice', userName: 'Alice', points: 1_000 },
      ]);
      expect(summary.totalPoints).toBe(3_000);
    });

    it('départage une égalité au profit du premier à avoir soutenu', () => {
      const summary = summarize([
        support({ userId: 'carol', userName: 'Carol', goalPoints: 500 }),
        support({ userId: 'dave', userName: 'Dave', goalPoints: 500 }),
      ]);

      expect(summary.contributors.map((contributor) => contributor.userId)).toEqual([
        'carol',
        'dave',
      ]);
    });

    it('affiche le dernier pseudo connu d’un contributeur', () => {
      const summary = summarize([
        support({ userId: 'alice', userName: 'Alice' }),
        support({ userId: 'alice', userName: 'AliceRenommée' }),
      ]);

      expect(summary.contributors[0]?.userName).toBe('AliceRenommée');
    });

    it('compte les dons anonymes dans le total, jamais dans le classement', () => {
      const summary = summarize([
        support({ userId: 'anonymous', userName: 'Anonyme', type: 'gift', detail: 2, goalPoints: 1_000 }),
      ]);

      expect(summary.contributors).toEqual([]);
      expect(summary.totalPoints).toBe(1_000);
      expect(summary.counts.giftedSubs).toBe(2);
    });

    it('laisse hors du classement un contributeur qui n’a rapporté aucun point', () => {
      const summary = summarize([
        support({ userId: 'modo', userName: 'Modo', type: 'command', detail: 'addtime', goalPoints: 0 }),
      ]);

      expect(summary.contributors).toEqual([]);
    });

    it('recalcule les points d’une ligne écrite avant leur enregistrement', () => {
      const legacy = support({ type: 'bits', detail: 750 });
      const { goalPoints: _ignored, ...withoutPoints } = legacy;

      expect(summarize([withoutPoints]).contributors[0]?.points).toBe(750);
    });
  });
});
