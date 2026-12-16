import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CONFIG } from '../../../../src/core/config/defaults.js';
import { fieldsOf } from '../../../../src/web/admin/fields.js';
import { FIELD_VIEWS } from '../../../../src/web/admin/router.js';

const HTML = readFileSync(resolve(process.cwd(), 'src/web/admin/index.html'), 'utf8')
  .replace('__CHRONOCAST_CSRF__', 'a'.repeat(64))
  .replace('__CHRONOCAST_WS_PORT__', '3777');

interface FakeSocket {
  onmessage: ((event: { data: string }) => void) | null;
  listeners: Record<string, ((event: unknown) => void)[]>;
}

const sockets: FakeSocket[] = [];
const requests: { method: string; url: string; body: string | null }[] = [];
let scheduleResponse: () => Response = () => new Response('{"schedule":null}', { status: 200 });
let freezeResponse: () => Response = () => new Response('{"freeze":null}', { status: 200 });
let pendingNotice: unknown = { goalsReset: { previousCount: 37 } };
let servedHistory: unknown[] = [];
let servedSummary: unknown = null;

// La configuration que sert le faux serveur : le changement de mode la fait évoluer.
let servedConfig: typeof DEFAULT_CONFIG = structuredClone(DEFAULT_CONFIG);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function deliver(message: unknown): void {
  for (const socket of sockets) {
    for (const listener of socket.listeners['message'] ?? []) {
      listener({ data: JSON.stringify(message) });
    }
  }
}

function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) {
    throw new Error(`introuvable : ${selector}`);
  }
  return found;
}

function field(selector: string): HTMLInputElement {
  return element(selector) as HTMLInputElement;
}

async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) {
    await new Promise((done) => setTimeout(done, 0));
  }
}

const HELLO = {
  type: 'hello',
  protocolVersion: 3,
  appVersion: '1.4.0',
  port: 3777,
  wsPort: 3777,
  overlay: DEFAULT_CONFIG.overlay,
  goalOverlay: DEFAULT_CONFIG.goals.overlay,
  supportersOverlay: DEFAULT_CONFIG.supporters,
  happyHour: false,
  happyHourSchedule: null,
  freezeSchedule: null,
};

// La page réelle du panneau, chargée une fois pour tout le fichier.
beforeAll(async () => {
  // Les aperçus encadrés restent dans la page, mais n'ont pas à charger /overlay ni /goal ici.
  (
    window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }
  ).happyDOM.settings.disableIframePageLoading = true;

  const parsed = new DOMParser().parseFromString(HTML, 'text/html');
  document.head.replaceChildren(...parsed.head.querySelectorAll('meta'));
  document.body.replaceChildren(...parsed.body.children);
  for (const script of document.querySelectorAll('script')) {
    script.remove();
  }

  vi.stubGlobal(
    'WebSocket',
    class {
      public listeners: Record<string, ((event: unknown) => void)[]> = {};
      public onmessage = null;
      public readyState = 1;
      public constructor() {
        sockets.push(this);
        setTimeout(() => {
          for (const listener of this.listeners['open'] ?? []) {
            listener({});
          }
        }, 0);
      }
      public addEventListener(type: string, listener: (event: unknown) => void): void {
        (this.listeners[type] ??= []).push(listener);
      }
      public send(): void {
        // Rien n'est attendu du serveur factice.
      }
      public close(): void {
        // Idem.
      }
    },
  );

  window.fetch = ((input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push({ method, url: input, body: typeof init?.body === 'string' ? init.body : null });

    if (input === '/api/happy-hour/schedule') {
      return Promise.resolve(scheduleResponse());
    }
    if (input === '/api/counter/freeze') {
      return Promise.resolve(freezeResponse());
    }
    if (input === '/api/update-notice') {
      return Promise.resolve(json({ notice: pendingNotice }));
    }
    if (input === '/api/update-notice/acknowledge') {
      pendingNotice = null;
      return Promise.resolve(json({ notice: null }));
    }
    if (input === '/api/goals/mode') {
      const { mode } = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        mode: 'points' | 'subs';
      };
      servedConfig = { ...servedConfig, goals: { ...servedConfig.goals, mode } };
      return Promise.resolve(json({ mode, goal: null }));
    }
    if (input === '/api/config') {
      return Promise.resolve(json({ config: servedConfig, hasClientSecret: false }));
    }
    if (input === '/api/summary') {
      return Promise.resolve(json({ summary: servedSummary }));
    }
    if (input.startsWith('/api/history')) {
      return Promise.resolve(json({ entries: servedHistory }));
    }
    return Promise.resolve(json({ entries: [], records: [], subscriptions: [], goal: null, tiers: [] }));
  }) as typeof window.fetch;

  await import('../../../../src/web/admin/main.js');
  await settle();
  deliver(HELLO);
  await settle();
});

describe('annonce de mise à jour sur le tableau de bord', () => {
  it('s’affiche tant qu’elle est en attente, avec l’ancien compte de la barre', () => {
    const notice = element('#update-notice');

    expect(notice.hidden).toBe(false);
    expect(element('#view-dashboard').contains(notice)).toBe(true);
    expect(element('#update-notice-goals').textContent).toContain('37');
  });

  it('disparaît quand on l’acquitte', async () => {
    element('#update-notice-ack').click();
    await settle();

    expect(requests.some((request) => request.url === '/api/update-notice/acknowledge')).toBe(true);
    expect(element('#update-notice').hidden).toBe(true);
  });
});

describe('carte Happy Hour du tableau de bord', () => {
  it('envoie la plage saisie quand on clique sur Programmer', async () => {
    field('#happy-hour-start').value = '21:00';
    field('#happy-hour-end').value = '23:00';

    element('#happy-hour-schedule').click();
    await settle();

    const put = requests.find((request) => request.method === 'PUT');
    expect(put?.url).toBe('/api/happy-hour/schedule');
    expect(JSON.parse(put?.body ?? '{}')).toMatchObject({
      startAt: expect.any(Number) as number,
      endAt: expect.any(Number) as number,
    });
  });

  it('affiche la plage diffusée, masque le formulaire et propose l’annulation', async () => {
    const now = Date.now();
    deliver({
      type: 'config',
      overlay: DEFAULT_CONFIG.overlay,
      goalOverlay: DEFAULT_CONFIG.goals.overlay,
      supportersOverlay: DEFAULT_CONFIG.supporters,
      happyHour: false,
      happyHourSchedule: { startAt: now + 3_600_000, endAt: now + 7_200_000 },
      freezeSchedule: null,
    });
    await settle();

    const summary = element('#happy-hour-schedule-summary');
    expect(summary.hidden).toBe(false);
    expect(summary.textContent).toContain('Programmé de');
    expect(element('#happy-hour-schedule-form').hidden).toBe(true);
    expect(element('#happy-hour-cancel').hidden).toBe(false);
  });

  it('écrit le refus de l’API à côté des champs, saisie intacte', async () => {
    deliver({ ...HELLO, type: 'config' });
    await settle();
    scheduleResponse = () => json({ error: 'Plage refusée : la fin doit être dans le futur.', code: 'invalid_schedule' }, 400);

    element('#happy-hour-schedule').click();
    await settle();

    expect(element('#happy-hour-schedule-error').textContent).toContain('Plage refusée');
    expect(field('#happy-hour-start').value).toBe('21:00');
  });

  it('annule la plage par DELETE', async () => {
    element('#happy-hour-cancel').click();
    await settle();

    expect(requests.some((request) => request.method === 'DELETE')).toBe(true);
  });
});

describe('carte « Programmer un gel » du tableau de bord', () => {
  function lastPut(): { url: string; body: Record<string, unknown> } | undefined {
    const put = requests.filter((request) => request.method === 'PUT').at(-1);
    return put === undefined
      ? undefined
      : { url: put.url, body: JSON.parse(put.body ?? '{}') as Record<string, unknown> };
  }

  it('se trouve sur le tableau de bord', () => {
    expect(element('#view-dashboard').contains(element('#freeze-card'))).toBe(true);
  });

  it('envoie un gel à deux heures', async () => {
    field('#freeze-start').value = '04:30';
    field('#freeze-end').value = '10:00';

    element('#freeze-schedule').click();
    await settle();

    expect(lastPut()?.url).toBe('/api/counter/freeze');
    expect(lastPut()?.body).toMatchObject({
      mode: 'freeze',
      startAt: expect.any(Number) as number,
      endAt: expect.any(Number) as number,
    });
  });

  it('envoie la reprise seule, sans début', async () => {
    field('#freeze-resume-at').value = '10:00';

    element('#freeze-resume').click();
    await settle();

    expect(lastPut()?.url).toBe('/api/counter/freeze');
    expect(lastPut()?.body).toStrictEqual({ mode: 'resume', endAt: expect.any(Number) as number });
  });

  it('demande une heure plutôt que d’envoyer une saisie vide', async () => {
    const before = requests.length;
    field('#freeze-resume-at').value = '';

    element('#freeze-resume').click();
    await settle();

    expect(requests.length).toBe(before);
    expect(element('#freeze-error').textContent).not.toBe('');
  });

  it('écrit le refus de l’API à côté des champs', async () => {
    freezeResponse = () =>
      json({ error: 'Gel refusé : la fin doit être dans le futur.', code: 'invalid_schedule' }, 400);
    field('#freeze-resume-at').value = '10:00';

    element('#freeze-resume').click();
    await settle();

    expect(element('#freeze-error').textContent).toContain('Gel refusé');
    freezeResponse = () => json({ freeze: null });
  });

  it('affiche la plage diffusée, masque les formulaires et propose l’annulation', async () => {
    const now = Date.now();
    deliver({
      ...HELLO,
      type: 'config',
      freezeSchedule: { mode: 'resume', startAt: now, endAt: now + 3_600_000, holdsPause: true },
    });
    await settle();

    const summary = element('#freeze-summary');
    expect(summary.hidden).toBe(false);
    expect(summary.textContent).toContain('Gelé jusqu’à');
    expect(element('#freeze-form').hidden).toBe(true);
    expect(element('#freeze-cancel-row').hidden).toBe(false);

    element('#freeze-cancel').click();
    await settle();
    expect(requests.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/counter/freeze' });

    deliver({ ...HELLO, type: 'config' });
    await settle();
    expect(element('#freeze-form').hidden).toBe(false);
    expect(element('#freeze-cancel-row').hidden).toBe(true);
    expect(summary.hidden).toBe(true);
  });
});

describe('vue Happy Hour', () => {
  const view = (): HTMLElement => element('#view-happy-hour');

  it('figure dans le menu, après le barème', () => {
    const entries = [...document.querySelectorAll<HTMLAnchorElement>('#nav a')].map(
      (entry) => entry.dataset['view'],
    );

    expect(entries.indexOf('happy-hour')).toBe(entries.indexOf('rewards') + 1);
  });

  it('porte la programmation de la plage, qui n’est plus sur le tableau de bord', () => {
    for (const selector of ['#happy-hour-schedule-form', '#happy-hour-cancel', '#happy-hour-schedule-error']) {
      expect(view().contains(element(selector)), selector).toBe(true);
    }
    expect(element('#view-dashboard').querySelector('#happy-hour-start, #happy-hour-end')).toBeNull();
  });

  it('porte le barème Happy Hour, que la vue Barème ne montre plus', () => {
    expect(view().contains(element('#reward-hh-sub-tier1'))).toBe(true);
    expect(view().contains(element('#reward-hh-bits-unit'))).toBe(true);
    expect(view().contains(element('#reward-hh-bits-seconds'))).toBe(true);
    expect(element('#view-rewards').querySelector('[id^="reward-hh-"]')).toBeNull();
  });

  it('ne propose plus ni mode de calcul, ni seuil, ni paliers de bits', () => {
    for (const selector of [
      '#bits-tiers',
      '#hh-bits-tiers',
      '#reward-bits-mode',
      '#reward-hh-bits-mode',
      '#reward-bits-min',
      '#reward-hh-bits-min',
    ]) {
      expect(document.querySelector(selector), selector).toBeNull();
    }
  });

  it('enregistre le taux des bits de chaque barème par le bouton de sa vue', async () => {
    field('#reward-bits-unit').value = '1';
    field('#reward-bits-seconds').value = '2';
    const before = requests.filter((request) => request.method === 'PATCH').length;

    element('#save-rewards').click();
    await settle();

    // Un enregistrement recharge la configuration et repeint toutes les vues : la saisie de la
    // seconde vue se fait donc après.
    field('#reward-hh-bits-seconds').value = '300';
    element('#save-happy-hour').click();
    await settle();

    const patches = requests
      .filter((request) => request.method === 'PATCH')
      .slice(before)
      .map((request) => JSON.parse(request.body ?? '{}') as unknown);
    expect(patches[0]).toStrictEqual({ config: { rewards: { bits: { unit: 1, seconds: 2 } } } });
    expect(patches[1]).toMatchObject({
      config: { rewards: { happyHourRewards: { bits: { seconds: 300 } } } },
    });
  });

  it('affiche l’état et la plage au même titre que le tableau de bord', async () => {
    const now = Date.now();
    deliver({
      ...HELLO,
      type: 'config',
      happyHour: true,
      happyHourSchedule: { startAt: now - 60_000, endAt: now + 3_600_000 },
      freezeSchedule: null,
    });
    await settle();

    for (const prefix of ['#happy-hour', '#hh-view']) {
      expect(element(`${prefix}-status`).textContent, prefix).toBe('Actif');
      expect(element(`${prefix}-toggle`).textContent, prefix).toBe('Désactiver');
    }
    expect(element('#happy-hour-schedule-summary').textContent).toContain('Actif jusqu’à');
    expect(element('#hh-view-summary').textContent).toContain('Actif jusqu’à');
  });

  it('bascule le Happy Hour depuis la vue comme depuis le tableau de bord', async () => {
    const before = requests.filter((request) => request.method === 'PATCH').length;

    element('#hh-view-toggle').click();
    await settle();
    element('#happy-hour-toggle').click();
    await settle();

    const patches = requests.filter((request) => request.method === 'PATCH').slice(before);
    expect(patches).toHaveLength(2);
    expect(JSON.parse(patches[0]?.body ?? '{}')).toStrictEqual({
      config: { rewards: { happyHour: false } },
    });
  });

  it('enregistre son barème par son propre bouton', async () => {
    field('#reward-hh-sub-tier1').value = '777';
    const before = requests.filter((request) => request.method === 'PATCH').length;

    element('#save-happy-hour').click();
    await settle();

    const patch = requests.filter((request) => request.method === 'PATCH').slice(before)[0];
    expect(JSON.parse(patch?.body ?? '{}')).toStrictEqual({
      config: { rewards: { happyHourRewards: { sub: { tier1: 777 } } } },
    });
  });
});

describe('gestes de copie du panneau', () => {
  it('recopie une carte du barème dans les deux autres, sans rien enregistrer', () => {
    field('#reward-sub-tier1').value = '321';
    const before = requests.length;

    const copy = [...document.querySelectorAll<HTMLButtonElement>('#fields-rewards button')].find(
      (candidate) => candidate.closest('.group')?.contains(element('#reward-sub-tier1')) === true,
    );
    copy?.click();

    expect(field('#reward-resub-tier1').value).toBe('321');
    expect(field('#reward-gift-tier1').value).toBe('321');
    expect(requests).toHaveLength(before);
  });

  it('pose un bouton de copie sur chaque carte des trois barèmes', () => {
    const cards = [
      '#reward-sub-tier1',
      '#reward-resub-tier1',
      '#reward-gift-tier1',
      '#reward-hh-sub-tier1',
      '#reward-hh-resub-tier1',
      '#reward-hh-gift-tier1',
      '#goal-points-sub-tier1',
      '#goal-points-resub-tier1',
      '#goal-points-gift-tier1',
    ];

    for (const selector of cards) {
      expect(element(selector).closest('.group')?.querySelector('button'), selector).not.toBeNull();
    }
  });
});

describe('vue Objectifs', () => {
  it('ne propose plus de régler les bits : un bit vaut un point', () => {
    expect(document.querySelector('#goal-bits-per-sub')).toBeNull();
    expect(element('#view-goals').textContent).toContain('Un bit vaut toujours un point');
  });
});

describe('ajustement manuel de la barre dans la vue Objectifs', () => {
  const adjustRequests = (): typeof requests =>
    requests.filter((request) => request.url.startsWith('/api/goals/add') || request.url.startsWith('/api/goals/remove'));

  it.each([
    ['#goal-add', '/api/goals/add'],
    ['#goal-remove', '/api/goals/remove'],
  ])('%s envoie le montant saisi à %s', async (selector, url) => {
    const before = adjustRequests().length;
    field('#goal-adjust-amount').value = ' 250 ';

    element(selector).click();
    await settle();

    const sent = adjustRequests().slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(url);
    expect(JSON.parse(sent[0]?.body ?? '{}')).toEqual({ amount: 250 });
  });

  it('n’envoie rien pour un montant nul', async () => {
    const before = adjustRequests().length;
    field('#goal-adjust-amount').value = '0';

    element('#goal-add').click();
    await settle();

    expect(adjustRequests()).toHaveLength(before);
  });
});

describe('mode de la barre dans la vue Objectifs', () => {
  function shownGroups(): string[] {
    return [...document.querySelectorAll<HTMLElement>('#fields-goals .group')]
      .filter((group) => !group.hidden)
      .map((group) => group.dataset['group'] ?? '');
  }

  const modeRequests = (): typeof requests =>
    requests.filter((request) => request.url === '/api/goals/mode');

  it('dit que la barre compte en points et ne montre que les cartes de points', () => {
    expect(element('#goal-mode-title').textContent).toBe('Points');
    expect(element('#view-goals').contains(element('#goal-mode-card'))).toBe(true);
    expect(shownGroups()).toStrictEqual([
      'Points · Abonnements',
      'Points · Réabonnements',
      'Points · Sub offerts',
      'Unité',
    ]);
  });

  it('demande confirmation avant de changer de mode : le premier clic n’envoie rien', () => {
    element('#goal-mode-switch').click();

    expect(modeRequests()).toHaveLength(0);
    expect(element('#goal-mode-switch').textContent).toBe('Confirmer : le compte repart de zéro');
  });

  it('change de mode au second clic, puis montre les cartes du mode subs', async () => {
    element('#goal-mode-switch').click();
    await settle();

    expect(modeRequests().map((request) => request.body)).toStrictEqual(['{"mode":"subs"}']);
    expect(element('#goal-mode-title').textContent).toBe('Abonnements seuls');
    expect(element('#goal-mode-switch').textContent).toBe('Compter en points');
    expect(shownGroups()).toStrictEqual([
      'Subs · Abonnements',
      'Subs · Réabonnements',
      'Subs · Sub offerts',
      'Unité',
    ]);
  });

  it('pose un bouton de copie sur les cartes du mode subs', () => {
    for (const selector of ['#goal-subs-sub-tier1', '#goal-subs-resub-tier1', '#goal-subs-gift-tier1']) {
      expect(element(selector).closest('.group')?.querySelector('button'), selector).not.toBeNull();
    }
  });

  it('revient en points de la même façon', async () => {
    element('#goal-mode-switch').click();
    element('#goal-mode-switch').click();
    await settle();

    expect(modeRequests().at(-1)?.body).toBe('{"mode":"points"}');
    expect(element('#goal-mode-title').textContent).toBe('Points');
  });
});

describe('enregistrement des vues', () => {
  function patchesSince(index: number): unknown[] {
    return requests
      .filter((request) => request.method === 'PATCH')
      .slice(index)
      .map((request) => JSON.parse(request.body ?? '{}') as unknown);
  }

  const patchCount = (): number => requests.filter((request) => request.method === 'PATCH').length;

  // L'aperçu montre le brouillon : sans enregistrement réel, le réglage semble pris en compte,
  // n'arrive jamais dans OBS et disparaît à la relance.
  it('enregistre l’apparence de la barre d’objectif par le bouton de son onglet', async () => {
    field('#goal-outline-width').value = '7';
    const before = patchCount();

    element('#save-goal-appearance').click();
    await settle();

    // Le navigateur rend les couleurs en minuscules : elles partent aussi, sans rien changer.
    const patches = patchesSince(before);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ config: { goals: { overlay: { outline: { width: 7 } } } } });
  });

  // Dérivé des vues à formulaire : une vue ajoutée sans câblage de son bouton rougit ici.
  it.each([...FIELD_VIEWS])('enregistre la vue %s quand on clique sur son bouton', async (view) => {
    const target = fieldsOf(view).find(
      (candidate) =>
        candidate.readOnly !== true && ['integer', 'number', 'boolean'].includes(candidate.kind),
    );
    if (target === undefined) {
      throw new Error(`aucun champ modifiable à exercer dans la vue ${view}`);
    }

    // Une configuration neuve laisse vides des champs de texte obligatoires — l'identifiant client
    // Twitch — et une vue invalide ne s'enregistre pas : ce n'est pas ce qu'on vérifie ici.
    for (const required of fieldsOf(view)) {
      if (required.kind === 'text' && required.allowEmpty !== true && field(required.selector).value === '') {
        field(required.selector).value = 'valeur';
      }
    }

    const control = field(target.selector);
    if (target.kind === 'boolean') {
      control.checked = !control.checked;
    } else {
      control.value = String(Number(control.value) + 1);
    }
    const before = patchCount();

    element(`#save-${view}`).click();
    await settle();

    expect(patchesSince(before), target.path).toHaveLength(1);
  });
});


describe('vue Historique', () => {
  const SUPPORT = {
    kind: 'support',
    id: 'evt-1',
    type: 'sub',
    occurredAt: 1_700_000_000_000,
    recordedAt: 1_700_000_000_000,
    userId: '7',
    userName: 'Abonnée',
    source: 'eventsub',
    detail: 'tier1',
    rewardSeconds: 180,
    applied: true,
    reason: 'abonnement tier 1',
    remainingMsAfter: 3_600_000,
  };

  const CHAT_PAUSE = {
    kind: 'action',
    id: 'action-2',
    recordedAt: 1_700_000_100_000,
    actor: { origin: 'chat', userId: '4321', userName: 'Modo_Utile' },
    gesture: { action: 'counter.pause' },
    effect: { remainingMsAfter: 3_500_000, goalCountAfter: null },
  };

  const PANEL_ADD = {
    kind: 'action',
    id: 'action-1',
    recordedAt: 1_700_000_050_000,
    actor: { origin: 'panel' },
    gesture: { action: 'counter.add', seconds: 300, reason: 'oubli du bot' },
    effect: { remainingMsAfter: 3_900_000, goalCountAfter: null },
  };

  function rows(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('#history-list .record')];
  }

  function rowAt(index: number): HTMLElement {
    const found = rows()[index];
    if (found === undefined) {
      throw new Error(`ligne d’historique absente : ${String(index)}`);
    }
    return found;
  }

  function textOf(row: HTMLElement, part: string): string {
    return row.querySelector(`.record__${part}`)?.textContent ?? '';
  }

  async function load(): Promise<void> {
    servedHistory = [CHAT_PAUSE, PANEL_ADD, SUPPORT];
    element('#history-refresh').click();
    await settle();
  }

  function chooseType(value: string): void {
    const type = field('#history-type');
    type.value = value;
    type.dispatchEvent(new Event('input'));
  }

  it('affiche les gestes manuels mêlés aux soutiens, avec leur auteur et leur effet', async () => {
    await load();
    chooseType('');

    expect(rows()).toHaveLength(3);
    const [pause, add, support] = [rowAt(0), rowAt(1), rowAt(2)];

    expect(pause.classList.contains('record--manual')).toBe(true);
    expect(textOf(pause, 'scope')).toBe('Pause');
    expect(textOf(pause, 'title')).toBe('Modo_Utile');
    expect(textOf(pause, 'reward')).toBe('reste 00:58:20');
    expect(textOf(pause, 'time')).not.toContain('Invalid');
    expect(textOf(add, 'title')).toBe('Panneau');
    expect(textOf(add, 'detail')).toBe('oubli du bot');
    expect(textOf(add, 'reward')).toBe('+5 min');
    expect(support.classList.contains('record--manual')).toBe(false);
    expect(textOf(support, 'scope')).toBe('Abonnement');
  });

  it('n’affiche que les gestes manuels quand on les choisit dans le filtre', async () => {
    await load();

    chooseType('action');

    expect(rows().map((row) => textOf(row, 'scope'))).toEqual(['Pause', 'Ajout de temps']);
  });

  it('n’affiche que les soutiens quand on choisit « Tous les soutiens »', async () => {
    await load();

    chooseType('support');

    expect(rows().map((row) => textOf(row, 'title'))).toEqual(['Abonnée']);
  });
});

describe('vue Bilan', () => {
  const ACTIVE = {
    active: true,
    startedAt: 1_700_000_000_000,
    endedAt: null,
    durationMs: 2 * 3_600_000,
    counts: { subs: 3, resubs: 0, giftedSubs: 5, bits: 0, commands: 0 },
    creditedSeconds: { sub: 540, resub: 0, gift: 900, bits: 0, command: 0, total: 1_440 },
    manualAddedSeconds: 600,
    manualRemovedSeconds: 0,
    contributors: [
      { userId: '1', userName: '<img src=x onerror=alert(1)>', points: 2_500 },
      { userId: '2', userName: 'Bob', points: 500 },
    ],
    totalPoints: 3_000,
  };

  const INACTIVE = {
    ...ACTIVE,
    active: false,
    startedAt: null,
    durationMs: 0,
    counts: { subs: 0, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 },
    creditedSeconds: { sub: 0, resub: 0, gift: 0, bits: 0, command: 0, total: 0 },
    manualAddedSeconds: 0,
    contributors: [],
    totalPoints: 0,
  };

  const copied: string[] = [];

  async function load(summaryValue: unknown): Promise<void> {
    servedSummary = summaryValue;
    element('#summary-refresh').click();
    await settle();
  }

  it('figure dans le menu, juste après l’historique', () => {
    const labels = [...document.querySelectorAll('#nav a')].map((item) => item.textContent);

    expect(labels.indexOf('Bilan')).toBe(labels.indexOf('Historique') + 1);
  });

  it('affiche le bilan du subathon en cours, pseudos écrits en texte', async () => {
    await load(ACTIVE);

    expect(element('#summary-started').textContent).toContain('dure depuis 2 h');
    expect(element('#summary-supports').textContent).toBe('3 abonnements · 5 subs offerts');
    expect(element('#summary-credited').textContent).toBe('+24 min crédités par les soutiens');
    expect(element('#summary-manual').textContent).toBe('+10 min ajoutées à la main');

    const rows = [...document.querySelectorAll('#summary-contributors li')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(element('#summary-contributors').querySelector('img')).toBeNull();
    expect((element('#summary-copy') as HTMLButtonElement).disabled).toBe(false);
  });

  it('copie le résumé Discord dans le presse-papiers', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
    });
    await load(ACTIVE);

    element('#summary-copy').click();
    await settle();

    expect(copied.at(-1)).toContain('🎉 Fin du subathon — 2 h de live !');
    expect(copied.at(-1)).toContain('2. Bob — 500 points');
  });

  it('dit qu’aucun subathon n’est en cours et désactive la copie', async () => {
    await load(INACTIVE);

    expect(element('#summary-started').textContent).toContain('Aucun subathon en cours');
    expect(document.querySelectorAll('#summary-contributors li')).toHaveLength(0);
    expect((element('#summary-copy') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('remise à zéro du compteur', () => {
  const copied: string[] = [];

  beforeAll(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
    });
  });

  function resets(): number {
    return requests.filter((request) => request.url === '/api/counter/reset').length;
  }

  it('n’envoie rien au premier clic, et rappelle de copier le bilan', async () => {
    const before = resets();

    element('#reset').click();
    await settle();

    expect(resets()).toBe(before);
    expect(element('#reset').textContent).toBe('Confirmer la remise à zéro');
    expect(element('#reset-reminder').hidden).toBe(false);
    expect(element('#reset-reminder').textContent).toContain('copiez-le d’abord');
  });

  it('copie le bilan depuis le rappel, sans remettre à zéro', async () => {
    servedSummary = {
      active: true,
      startedAt: 1_700_000_000_000,
      endedAt: null,
      durationMs: 3_600_000,
      counts: { subs: 1, resubs: 0, giftedSubs: 0, bits: 0, commands: 0 },
      creditedSeconds: { sub: 180, resub: 0, gift: 0, bits: 0, command: 0, total: 180 },
      manualAddedSeconds: 0,
      manualRemovedSeconds: 0,
      contributors: [{ userId: '1', userName: 'Alice', points: 500 }],
      totalPoints: 500,
    };
    const before = resets();

    element('#reset-copy-summary').click();
    await settle();

    expect(copied.at(-1)).toContain('🎉 Fin du subathon — 1 h de live !');
    expect(resets()).toBe(before);
    expect(element('#reset-reminder').hidden).toBe(false);
  });

  it('remet à zéro au second clic et retire le rappel', async () => {
    const before = resets();

    element('#reset').click();
    await settle();

    expect(resets()).toBe(before + 1);
    expect(element('#reset').textContent).toBe('Remettre à zéro');
    expect(element('#reset-reminder').hidden).toBe(true);
  });
});

describe('onglet « Soutiens » de la vue Apparence', () => {
  it('porte ses réglages, son bouton d’enregistrement et un aperçu de la page /supporters', () => {
    expect(document.querySelector('#fields-supporters-appearance #sup-top-count')).not.toBeNull();
    expect(element('#save-supporters-appearance')).not.toBeNull();
    expect(element('#supporters-preview').tagName).toBe('IFRAME');
  });

  it('donne l’adresse de la page à coller dans OBS', () => {
    expect(element('#supporters-url').textContent).toMatch(/\/supporters$/u);
  });
});
