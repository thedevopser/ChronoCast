import { describe, expect, it } from 'vitest';

import {
  describeSummary,
  discordSummary,
  formatDuration,
  type SubathonSummary,
} from '../../../../src/web/admin/summary-view.js';

const NNBSP = ' ';

const formatDateTime = (timestamp: number): string => `le ${String(timestamp)}`;

function summary(overrides: Partial<SubathonSummary> = {}): SubathonSummary {
  return {
    active: true,
    startedAt: 1_000,
    endedAt: null,
    durationMs: (26 * 60 + 14) * 60_000,
    counts: { subs: 12, resubs: 3, giftedSubs: 40, bits: 8_450, commands: 6 },
    creditedSeconds: {
      sub: 15_000,
      resub: 0,
      gift: 12_000,
      bits: 6_000,
      command: 1_200,
      total: 34_200,
    },
    manualAddedSeconds: 2_700,
    manualRemovedSeconds: 600,
    contributors: [
      { userId: '1', userName: 'Alice', points: 412 },
      { userId: '2', userName: 'Bob', points: 250 },
      { userId: '3', userName: 'Carol', points: 180 },
      { userId: '4', userName: 'Dave', points: 90 },
      { userId: '5', userName: 'Eve', points: 60 },
      { userId: '6', userName: 'Frank', points: 10 },
    ],
    totalPoints: 1_002,
    ...overrides,
  };
}

const EMPTY = summary({
  active: false,
  startedAt: null,
  durationMs: 0,
  counts: { subs: 0, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 },
  creditedSeconds: { sub: 0, resub: 0, gift: 0, bits: 0, command: 0, total: 0 },
  manualAddedSeconds: 0,
  manualRemovedSeconds: 0,
  contributors: [],
  totalPoints: 0,
});

describe('formatDuration', () => {
  it('écrit les heures et les minutes', () => {
    expect(formatDuration((26 * 60 + 14) * 60_000)).toBe('26 h 14 min');
  });

  it('n’écrit que les minutes sous l’heure', () => {
    expect(formatDuration(14 * 60_000)).toBe('14 min');
  });

  it('écrit les heures rondes sans minutes', () => {
    expect(formatDuration(3 * 3_600_000)).toBe('3 h');
  });

  it('dit « moins d’une minute » au tout début', () => {
    expect(formatDuration(20_000)).toBe('moins d’une minute');
  });
});

describe('describeSummary', () => {
  it('dit qu’aucun subathon n’est en cours', () => {
    expect(describeSummary(EMPTY, { formatDateTime, unitLabel: 'points' })).toMatchObject({
      active: false,
      started: 'Aucun subathon en cours : le bilan commence au premier démarrage du compteur.',
      supports: '',
      credited: '',
      creditedByType: '',
      manual: '',
      contributors: [],
    });
  });

  it('décrit le démarrage, la durée et les soutiens par type', () => {
    expect(describeSummary(summary(), { formatDateTime, unitLabel: 'points' })).toMatchObject({
      active: true,
      started: 'Démarré le 1000 · dure depuis 26 h 14 min',
      supports: `12 abonnements · 3 réabonnements · 40 subs offerts · 8${NNBSP}450 bits · 6 commandes de chat`,
    });
  });

  it('dit que le subathon est terminé quand le décompte est arrivé à zéro', () => {
    const ended = summary({ endedAt: 5_000 });

    expect(describeSummary(ended, { formatDateTime, unitLabel: 'points' }).started).toBe(
      'Démarré le 1000 · terminé après 26 h 14 min',
    );
  });

  it('accorde au singulier et omet les types sans soutien', () => {
    const one = summary({ counts: { subs: 1, resubs: 0, giftedSubs: 1, bits: 1, commands: 1 } });

    expect(describeSummary(one, { formatDateTime, unitLabel: 'points' }).supports).toBe(
      '1 abonnement · 1 sub offert · 1 bit · 1 commande de chat',
    );
  });

  it('le dit quand aucun soutien n’est encore arrivé', () => {
    const quiet = summary({ counts: { subs: 0, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 } });

    expect(describeSummary(quiet, { formatDateTime, unitLabel: 'points' }).supports).toBe(
      'Aucun soutien pour l’instant',
    );
  });

  it('décrit le temps crédité par les soutiens, puis le temps ajusté à la main', () => {
    expect(describeSummary(summary(), { formatDateTime, unitLabel: 'points' })).toMatchObject({
      credited: '+9 h 30 crédités par les soutiens',
      creditedByType: 'abonnements +4 h 10 · subs offerts +3 h 20 · bits +1 h 40 · commandes +20 min',
      manual: '+45 min ajoutées · -10 min retirées à la main',
    });
  });

  it('n’écrit rien sur le temps manuel quand il n’y en a pas', () => {
    const untouched = summary({ manualAddedSeconds: 0, manualRemovedSeconds: 0 });

    expect(describeSummary(untouched, { formatDateTime, unitLabel: 'points' }).manual).toBe('');
  });

  it('classe tous les contributeurs, avec l’unité de la barre', () => {
    const described = describeSummary(summary(), { formatDateTime, unitLabel: 'abo.' });

    expect(described.contributors).toHaveLength(6);
    expect(described.contributors[0]).toEqual({ rank: '1.', name: 'Alice', points: '412 abo.' });
  });
});

describe('discordSummary', () => {
  it('écrit le texte de fin de subathon avec le top 5', () => {
    expect(discordSummary(summary(), 'points')).toBe(
      [
        '🎉 Fin du subathon — 26 h 14 min de live !',
        `Merci pour 12 abonnements, 3 réabonnements, 40 subs offerts et 8${NNBSP}450 bits, qui ont ajouté 9 h 30 au compteur.`,
        '🏆 Top 5 des contributeurs :',
        '1. Alice — 412 points',
        '2. Bob — 250 points',
        '3. Carol — 180 points',
        '4. Dave — 90 points',
        '5. Eve — 60 points',
      ].join('\n'),
    );
  });

  it('omet les types sans soutien et le top quand personne n’est classé', () => {
    const modest = summary({
      counts: { subs: 2, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 },
      creditedSeconds: { sub: 360, resub: 0, gift: 0, bits: 0, command: 0, total: 360 },
      contributors: [],
    });

    expect(discordSummary(modest, 'points')).toBe(
      [
        '🎉 Fin du subathon — 26 h 14 min de live !',
        'Merci pour 2 abonnements, qui ont ajouté 6 min au compteur.',
      ].join('\n'),
    );
  });

  it('remercie sans chiffres quand aucun soutien n’est arrivé', () => {
    const quiet = summary({
      counts: { subs: 0, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 },
      creditedSeconds: { sub: 0, resub: 0, gift: 0, bits: 0, command: 0, total: 0 },
      contributors: [],
    });

    expect(discordSummary(quiet, 'points')).toBe(
      ['🎉 Fin du subathon — 26 h 14 min de live !', 'Merci à toutes et à tous d’avoir été là !'].join(
        '\n',
      ),
    );
  });

  it('annonce un top à la taille du classement quand il compte moins de cinq noms', () => {
    const short = summary({ contributors: summary().contributors.slice(0, 2) });

    expect(discordSummary(short, 'points')).toContain('🏆 Top 2 des contributeurs :');
  });

  it('suit l’unité de la barre', () => {
    expect(discordSummary(summary(), 'abo.')).toContain('1. Alice — 412 abo.');
  });
});
