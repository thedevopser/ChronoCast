import { describe, expect, it } from 'vitest';

import {
  describeEntry,
  filterHistory,
  formatDetail,
  paginate,
  type HistoryEntry,
  type ManualActionEntry,
  type SupportEntry,
} from '../../../../src/web/admin/history-view.js';

function entry(overrides: Partial<SupportEntry> = {}): SupportEntry {
  return {
    kind: 'support',
    id: 'e1',
    type: 'sub',
    occurredAt: 1_000,
    recordedAt: 1_000,
    userId: 'u1',
    userName: 'alice',
    source: 'eventsub',
    detail: 'tier1',
    rewardSeconds: 180,
    applied: true,
    reason: 'abonnement tier 1',
    remainingMsAfter: 3_600_000,
    ...overrides,
  };
}

function action(overrides: Partial<ManualActionEntry> = {}): ManualActionEntry {
  return {
    kind: 'action',
    id: 'g1',
    recordedAt: 2_000,
    actor: { origin: 'panel' },
    gesture: { action: 'counter.pause' },
    effect: { remainingMsAfter: 3_600_000, goalCountAfter: null },
    ...overrides,
  };
}

const formatTime = (timestamp: number): string => `t${String(timestamp)}`;

const ENTRIES: readonly SupportEntry[] = [
  entry({ id: 'a', type: 'sub', userName: 'alice', applied: true }),
  entry({ id: 'b', type: 'bits', userName: 'Bob', applied: true, detail: 500, rewardSeconds: 360 }),
  entry({ id: 'c', type: 'gift', userName: 'carol', applied: false, rewardSeconds: 0, detail: 10 }),
  entry({ id: 'd', type: 'command', userName: 'dave', applied: false, rewardSeconds: 0, detail: 'addtime' }),
];

describe('filterHistory', () => {
  it('rend tout quand aucun filtre n’est posé', () => {
    expect(filterHistory(ENTRIES, {})).toHaveLength(4);
  });

  it('filtre par type', () => {
    expect(filterHistory(ENTRIES, { type: 'bits' }).map((item) => item.id)).toEqual(['b']);
  });

  it('ne filtre pas sur un type vide', () => {
    expect(filterHistory(ENTRIES, { type: '' })).toHaveLength(4);
  });

  it('filtre les événements crédités', () => {
    expect(filterHistory(ENTRIES, { applied: true }).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('filtre les événements non crédités', () => {
    expect(filterHistory(ENTRIES, { applied: false }).map((item) => item.id)).toEqual(['c', 'd']);
  });

  it('recherche par pseudo, sans tenir compte de la casse', () => {
    expect(filterHistory(ENTRIES, { search: 'bob' }).map((item) => item.id)).toEqual(['b']);
  });

  it('recherche sur un fragment', () => {
    expect(filterHistory(ENTRIES, { search: 'ar' }).map((item) => item.id)).toEqual(['c']);
  });

  it('ignore les espaces autour de la recherche', () => {
    expect(filterHistory(ENTRIES, { search: '  alice  ' }).map((item) => item.id)).toEqual(['a']);
  });

  it('ne traite pas la recherche comme une expression régulière', () => {
    expect(() => filterHistory(ENTRIES, { search: '([' })).not.toThrow();
    expect(filterHistory(ENTRIES, { search: '.*' })).toHaveLength(0);
  });

  it('combine les filtres', () => {
    expect(
      filterHistory(ENTRIES, { applied: false, search: 'dave' }).map((item) => item.id),
    ).toEqual(['d']);
  });

  it('ne modifie pas la liste reçue', () => {
    const snapshot = JSON.stringify(ENTRIES);
    filterHistory(ENTRIES, { type: 'sub' });

    expect(JSON.stringify(ENTRIES)).toBe(snapshot);
  });
});

describe('paginate', () => {
  const many = Array.from({ length: 25 }, (_, index) => entry({ id: `e${String(index)}` }));

  it('découpe en pages', () => {
    expect(paginate(many, 0, 10).items).toHaveLength(10);
    expect(paginate(many, 2, 10).items).toHaveLength(5);
  });

  it('compte les pages', () => {
    expect(paginate(many, 0, 10).pageCount).toBe(3);
  });

  it('annonce une page unique pour une liste vide', () => {
    const page = paginate([], 0, 10);

    expect(page.pageCount).toBe(1);
    expect(page.page).toBe(0);
    expect(page.items).toEqual([]);
  });

  it('ramène une page hors bornes dans les bornes', () => {
    const page = paginate(many, 99, 10);

    expect(page.page).toBe(2);
    expect(page.items).toHaveLength(5);
  });

  it('refuse une page négative', () => {
    expect(paginate(many, -3, 10).page).toBe(0);
  });
});

describe('formatDetail', () => {
  it('nomme les paliers d’abonnement', () => {
    expect(formatDetail(entry({ type: 'sub', detail: 'tier1' }))).toContain('Tier 1');
    expect(formatDetail(entry({ type: 'sub', detail: 'prime' }))).toContain('Prime');
  });

  it('compte les bits', () => {
    expect(formatDetail(entry({ type: 'bits', detail: 500 }))).toContain('500');
  });

  it('compte les dons', () => {
    expect(formatDetail(entry({ type: 'gift', detail: 10 }))).toContain('10');
  });

  it('nomme la commande de chat', () => {
    expect(formatDetail(entry({ type: 'command', detail: 'addtime' }))).toContain('addtime');
  });

  it('rend une chaîne vide quand il n’y a rien à dire', () => {
    expect(formatDetail(entry({ type: 'sub', detail: null }))).toBe('');
  });

  it('n’invente rien pour un palier inconnu', () => {
    expect(formatDetail(entry({ type: 'sub', detail: 'tier9' }))).toContain('tier9');
  });
});

describe('filterHistory avec des gestes manuels', () => {
  const MIXED: readonly HistoryEntry[] = [
    ...ENTRIES,
    action({ id: 'p' }),
    action({
      id: 'm',
      actor: { origin: 'chat', userId: '42', userName: 'Modo_Utile' },
      gesture: { action: 'counter.resume' },
    }),
  ];

  function ids(entries: readonly HistoryEntry[]): string[] {
    return entries.map((item) => item.id);
  }

  it('rend soutiens et gestes quand aucun filtre n’est posé', () => {
    expect(filterHistory(MIXED, {})).toHaveLength(6);
  });

  it('n’affiche que les gestes manuels', () => {
    expect(ids(filterHistory(MIXED, { type: 'action' }))).toEqual(['p', 'm']);
  });

  it('n’affiche que les soutiens', () => {
    expect(ids(filterHistory(MIXED, { type: 'support' }))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('écarte les gestes quand un type de soutien est choisi', () => {
    expect(ids(filterHistory(MIXED, { type: 'sub' }))).toEqual(['a']);
  });

  it('écarte les gestes quand on filtre sur le crédit, qui ne concerne que les soutiens', () => {
    expect(ids(filterHistory(MIXED, { applied: true }))).toEqual(['a', 'b']);
  });

  it('cherche aussi le pseudo de l’auteur d’un geste du chat', () => {
    expect(ids(filterHistory(MIXED, { search: 'modo' }))).toEqual(['m']);
  });

  it('trouve les gestes du panneau en cherchant « panneau »', () => {
    expect(ids(filterHistory(MIXED, { search: 'panneau' }))).toEqual(['p']);
  });
});

describe('describeEntry', () => {
  it('décrit un soutien crédité comme avant', () => {
    expect(describeEntry(entry({ reason: 'abonnement tier 1' }), formatTime)).toEqual({
      id: 'e1',
      at: 1_000,
      scope: 'Abonnement',
      title: 'alice',
      detail: 'Tier 1 · abonnement tier 1',
      outcome: '+3 min',
      skipped: false,
      manual: false,
    });
  });

  it('barre un soutien non crédité', () => {
    expect(
      describeEntry(entry({ applied: false, rewardSeconds: 0 }), formatTime),
    ).toMatchObject({ outcome: 'non crédité', skipped: true });
  });

  it('date un geste de son enregistrement et le signe du panneau', () => {
    expect(describeEntry(action(), formatTime)).toMatchObject({
      id: 'g1',
      at: 2_000,
      scope: 'Pause',
      title: 'Panneau',
      manual: true,
      skipped: false,
    });
  });

  it('signe de la plage programmée ce qu’elle a fait', () => {
    const described = describeEntry(action({ actor: { origin: 'schedule' } }), formatTime);

    expect(described.title).toBe('Plage programmée');
  });

  it('signe un geste du chat du pseudo de son auteur', () => {
    const described = describeEntry(
      action({ actor: { origin: 'chat', userId: '42', userName: 'Modo_Utile' } }),
      formatTime,
    );

    expect(described.title).toBe('Modo_Utile');
  });

  it.each([
    [{ action: 'counter.pause' }, { remainingMsAfter: 3_600_000, goalCountAfter: null }, 'Pause', '', 'reste 01:00:00'],
    [{ action: 'counter.resume' }, { remainingMsAfter: 3_600_000, goalCountAfter: null }, 'Reprise', '', 'reste 01:00:00'],
    [{ action: 'counter.reset' }, { remainingMsAfter: 43_200_000, goalCountAfter: null }, 'Remise à zéro', '', 'reste 12:00:00'],
    [{ action: 'counter.add', seconds: 300, reason: 'oubli du bot' }, { remainingMsAfter: 3_900_000, goalCountAfter: null }, 'Ajout de temps', 'oubli du bot', '+5 min'],
    [{ action: 'counter.remove', seconds: 60, reason: 'retrait manuel' }, { remainingMsAfter: 3_540_000, goalCountAfter: null }, 'Retrait de temps', 'retrait manuel', '-1 min'],
    [{ action: 'counter.initial', seconds: 7_200 }, { remainingMsAfter: 7_200_000, goalCountAfter: null }, 'Valeur de départ', 'départ à 02:00:00', 'reste 02:00:00'],
    [{ action: 'goal.set', count: 12 }, { remainingMsAfter: null, goalCountAfter: 12 }, 'Barre écrite', 'compte fixé à 12', 'barre : 12'],
    [{ action: 'goal.add', amount: 3 }, { remainingMsAfter: null, goalCountAfter: 15 }, 'Points ajoutés', '+3', 'barre : 15'],
    [{ action: 'goal.remove', amount: 2 }, { remainingMsAfter: null, goalCountAfter: 13 }, 'Points retirés', '-2', 'barre : 13'],
    [{ action: 'goal.mode', mode: 'subs' }, { remainingMsAfter: null, goalCountAfter: 0 }, 'Mode de la barre', 'en abonnements', 'barre : 0'],
    [{ action: 'goal.mode', mode: 'points' }, { remainingMsAfter: null, goalCountAfter: 0 }, 'Mode de la barre', 'en points', 'barre : 0'],
    [{ action: 'goal.reset' }, { remainingMsAfter: null, goalCountAfter: 0 }, 'Barre à zéro', '', 'barre : 0'],
    [{ action: 'happy-hour.schedule', startAt: 10, endAt: 20 }, { remainingMsAfter: null, goalCountAfter: null }, 'Happy Hour programmé', 'de t10 à t20', ''],
    [{ action: 'happy-hour.cancel' }, { remainingMsAfter: null, goalCountAfter: null }, 'Happy Hour annulé', '', ''],
    [{ action: 'freeze.schedule', mode: 'freeze', startAt: 10, endAt: 20 }, { remainingMsAfter: null, goalCountAfter: null }, 'Gel programmé', 'de t10 à t20', ''],
    [{ action: 'freeze.schedule', mode: 'resume', startAt: 10, endAt: 20 }, { remainingMsAfter: null, goalCountAfter: null }, 'Gel programmé', 'reprise à t20', ''],
    [{ action: 'freeze.cancel' }, { remainingMsAfter: null, goalCountAfter: null }, 'Gel annulé', '', ''],
    [{ action: 'overlay.test', eventType: 'bits', userName: 'Essai', rewardSeconds: 0.6 }, { remainingMsAfter: 3_600_600, goalCountAfter: 8 }, 'Test de l’overlay', 'Bits · Essai', '+0,6 s'],
  ] as const)('décrit le geste %o', (gesture, effect, scope, detail, outcome) => {
    expect(describeEntry(action({ gesture, effect }), formatTime)).toMatchObject({
      scope,
      detail,
      outcome,
    });
  });
});
