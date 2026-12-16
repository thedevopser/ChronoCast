import { beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_SCHEMA_VERSION, configSchema } from '../../../../src/core/config/schema.js';
import type { HttpResponse } from '../../../../src/core/server/http-types.js';
import { createApiRoutes } from '../../../../src/core/server/routes/api.js';
import type { Route } from '../../../../src/core/server/router.js';
import { API_NOW, createApiDoubles, type ApiDoubles } from '../../../helpers/api-context.js';
import { makeRequest, type RequestOverrides } from '../../../helpers/http-request.js';

describe('createApiRoutes', () => {
  let doubles: ApiDoubles;
  let routes: Route[];

  beforeEach(() => {
    doubles = createApiDoubles();
    routes = createApiRoutes(doubles.context);
  });

  async function call(
    method: string,
    path: string,
    overrides: RequestOverrides = {},
  ): Promise<HttpResponse> {
    const route = routes.find((entry) => entry.method === method && entry.path === path);
    if (route === undefined) {
      throw new Error(`route absente : ${method} ${path}`);
    }
    return await route.handler(makeRequest({ method, path, ...overrides }));
  }

  function body(response: HttpResponse): Record<string, unknown> {
    return JSON.parse(String(response.body)) as Record<string, unknown>;
  }

  describe('GET /api/state', () => {
    it('renvoie le compteur, Twitch et le port retenu', async () => {
      const response = await call('GET', '/api/state');

      expect(response.status).toBe(200);
      expect(body(response)).toMatchObject({
        port: 3_777,
        appVersion: '0.1.0',
        twitch: { status: 'ready' },
      });
      expect(body(response)['counter']).toMatchObject({ status: 'idle' });
    });

    it("expose la configuration d'overlay dont la page a besoin", async () => {
      expect(body(await call('GET', '/api/state'))['overlay']).toBeTypeOf('object');
    });
  });

  describe('configuration', () => {
    it('renvoie la configuration complète', async () => {
      const response = await call('GET', '/api/config');

      expect(response.status).toBe(200);
      expect(body(response)['config']).toMatchObject({ schemaVersion: CONFIG_SCHEMA_VERSION });
    });

    it('indique si un secret client est enregistré, sans le renvoyer', async () => {
      expect(body(await call('GET', '/api/config'))['hasClientSecret']).toBe(false);

      await call('PATCH', '/api/config', {
        body: JSON.stringify({ clientSecret: 'secret-tres-confidentiel' }),
      });

      const response = await call('GET', '/api/config');
      expect(body(response)['hasClientSecret']).toBe(true);
      expect(String(response.body)).not.toContain('secret-tres-confidentiel');
    });

    it('applique une modification partielle', async () => {
      const response = await call('PATCH', '/api/config', {
        body: JSON.stringify({ config: { counter: { initialSeconds: 3_600 } } }),
      });

      expect(response.status).toBe(200);
      expect(doubles.calls).toContain('config.update');
      expect(doubles.config.counter.initialSeconds).toBe(3_600);
    });

    it('dirige le secret client vers le magasin chiffré, pas vers la configuration', async () => {
      await call('PATCH', '/api/config', {
        body: JSON.stringify({ clientSecret: 'secret-tres-confidentiel' }),
      });

      expect(doubles.calls).toContain('twitch.setClientSecret');
      expect(JSON.stringify(doubles.config)).not.toContain('secret-tres-confidentiel');
    });

    it('refuse un corps illisible', async () => {
      expect((await call('PATCH', '/api/config', { body: 'pas du json' })).status).toBe(400);
    });

    it('refuse un secret client vide', async () => {
      const response = await call('PATCH', '/api/config', {
        body: JSON.stringify({ clientSecret: '' }),
      });

      expect(response.status).toBe(400);
    });

    it('exporte la configuration en JSON téléchargeable', async () => {
      const response = await call('GET', '/api/config/export');

      expect(response.status).toBe(200);
      expect(response.headers['content-disposition']).toContain('chronocast');
      expect(doubles.calls).toContain('config.export');
    });

    it('importe une configuration valide', async () => {
      const response = await call('POST', '/api/config/import', {
        body: JSON.stringify({ content: JSON.stringify({ counter: { initialSeconds: 7_200 } }) }),
      });

      expect(response.status).toBe(200);
      expect(doubles.config.counter.initialSeconds).toBe(7_200);
    });

    it("répond 400 — et non 500 — sur un import invalide", async () => {
      const response = await call('POST', '/api/config/import', {
        body: JSON.stringify({ content: '{ tronqué' }),
      });

      expect(response.status).toBe(400);
    });
  });

  describe('compteur', () => {
    it.each([
      ['/api/counter/pause', 'counter.pause'],
      ['/api/counter/resume', 'counter.resume'],
      ['/api/counter/reset', 'counter.reset'],
    ])('%s délègue au service', async (path, expected) => {
      const response = await call('POST', path);

      expect(response.status).toBe(200);
      expect(doubles.calls).toContain(expected);
      expect(body(response)['counter']).toBeTypeOf('object');
    });

    it('ajoute du temps avec un motif', async () => {
      await call('POST', '/api/counter/add', {
        body: JSON.stringify({ seconds: 300, reason: 'cadeau du modérateur' }),
      });

      expect(doubles.calls).toContain('counter.addTime:300:cadeau du modérateur');
    });

    it('fournit un motif par défaut', async () => {
      await call('POST', '/api/counter/add', { body: JSON.stringify({ seconds: 60 }) });

      expect(doubles.calls.some((entry) => entry.startsWith('counter.addTime:60:'))).toBe(true);
      expect(doubles.calls).not.toContain('counter.addTime:60:');
    });

    it('retire du temps', async () => {
      await call('POST', '/api/counter/remove', {
        body: JSON.stringify({ seconds: 120, reason: 'correction' }),
      });

      expect(doubles.calls).toContain('counter.removeTime:120:correction');
    });

    it('change la valeur de départ', async () => {
      await call('POST', '/api/counter/initial', { body: JSON.stringify({ seconds: 21_600 }) });

      expect(doubles.calls).toContain('counter.setInitialSeconds:21600');
    });

    it.each([
      {},
      { seconds: 0 },
      { seconds: -60 },
      { seconds: 1.5 },
      { seconds: '300' },
      { seconds: Number.MAX_SAFE_INTEGER },
      { seconds: null },
    ])('refuse %j', async (payload) => {
      const response = await call('POST', '/api/counter/add', { body: JSON.stringify(payload) });

      expect(response.status).toBe(400);
      expect(doubles.calls).toEqual([]);
    });

    it('refuse un motif démesuré', async () => {
      const response = await call('POST', '/api/counter/add', {
        body: JSON.stringify({ seconds: 60, reason: 'x'.repeat(5_000) }),
      });

      expect(response.status).toBe(400);
    });
  });

  describe('objectifs', () => {
    it('GET /api/goals rend la progression et l’échelle', async () => {
      const response = await call('GET', '/api/goals');

      expect(response.status).toBe(200);
      expect(body(response)['goal']).toMatchObject({ subs: 7 });
      expect(body(response)['tiers']).toEqual([
        { target: 5, label: 'Je me rase la tête' },
        { target: 10, label: 'Karaoké' },
      ]);
    });

    it('GET /api/goals rend l’échelle triée, jamais telle qu’elle est stockée', async () => {
      doubles.config = configSchema.parse({
        ...doubles.config,
        goals: {
          tiers: [
            { target: 10, label: 'Karaoké' },
            { target: 5, label: 'Je me rase la tête' },
          ],
        },
      });

      expect(body(await call('GET', '/api/goals'))['tiers']).toEqual([
        { target: 5, label: 'Je me rase la tête' },
        { target: 10, label: 'Karaoké' },
      ]);
    });

    it('POST /api/goals/reset délègue au service', async () => {
      const response = await call('POST', '/api/goals/reset');

      expect(response.status).toBe(200);
      expect(doubles.calls).toContain('goals.reset');
      expect(body(response)['goal']).toBeTypeOf('object');
    });

    describe('POST /api/goals/subs', () => {
      it('écrit le compte et rend la progression', async () => {
        const response = await call('POST', '/api/goals/subs', {
          body: JSON.stringify({ subs: 80 }),
        });

        expect(response.status).toBe(200);
        expect(doubles.calls).toContain('goals.setSubs:80');
        expect(body(response)['goal']).toMatchObject({ subs: 80 });
      });

      // Zéro n'est pas une valeur limite à écarter : c'est la remise à zéro par la même porte.
      it('accepte zéro', async () => {
        const response = await call('POST', '/api/goals/subs', {
          body: JSON.stringify({ subs: 0 }),
        });

        expect(response.status).toBe(200);
        expect(doubles.calls).toContain('goals.setSubs:0');
      });

      it.each([
        {},
        { subs: -1 },
        { subs: 1.5 },
        { subs: '80' },
        { subs: null },
        { subs: Number.MAX_SAFE_INTEGER },
      ])('refuse %j', async (payload) => {
        const response = await call('POST', '/api/goals/subs', {
          body: JSON.stringify(payload),
        });

        expect(response.status).toBe(400);
        expect(doubles.calls.some((entry) => entry.startsWith('goals.setSubs'))).toBe(false);
      });

      it('refuse un corps illisible', async () => {
        const response = await call('POST', '/api/goals/subs', { body: 'pas du json' });

        expect(response.status).toBe(400);
      });
    });

    describe.each([
      ['/api/goals/add', 'goals.addSubs', 50],
      ['/api/goals/remove', 'goals.removeSubs', 0],
    ])('POST %s', (path, call_, expectedSubs) => {
      beforeEach(() => {
        doubles.goalSubs = 25;
      });

      it('ajuste le compte et rend la progression', async () => {
        const response = await call('POST', path, { body: JSON.stringify({ amount: 25 }) });

        expect(response.status).toBe(200);
        expect(doubles.calls).toContain(`${call_}:25`);
        expect(body(response)['goal']).toMatchObject({ subs: expectedSubs });
      });

      it.each([
        {},
        { amount: 0 },
        { amount: -1 },
        { amount: 1.5 },
        { amount: '25' },
        { amount: Number.MAX_SAFE_INTEGER },
      ])('refuse %j', async (payload) => {
        const response = await call('POST', path, { body: JSON.stringify(payload) });

        expect(response.status).toBe(400);
        expect(doubles.calls.some((entry) => entry.startsWith(call_))).toBe(false);
      });

      it('refuse un corps illisible', async () => {
        const response = await call('POST', path, { body: 'pas du json' });

        expect(response.status).toBe(400);
      });
    });

    describe('POST /api/goals/preview', () => {
      it('diffuse le palier en cours comme s’il venait d’être atteint', async () => {
        const response = await call('POST', '/api/goals/preview');

        expect(response.status).toBe(200);
        expect(doubles.previewed).toStrictEqual({ target: 10, label: 'Karaoké' });
      });

      // C'est un aperçu : il ne doit rien laisser derrière lui, ni dans le compte ni sur disque.
      it('ne touche jamais à la progression', async () => {
        const before = doubles.goalSubs;

        await call('POST', '/api/goals/preview');

        expect(doubles.goalSubs).toBe(before);
        expect(doubles.calls).not.toContain('goals.reset');
      });

      it('refuse sur une échelle vide plutôt que d’annoncer une promesse inexistante', async () => {
        doubles.config = configSchema.parse({ ...doubles.config, goals: { tiers: [] } });

        const response = await call('POST', '/api/goals/preview');

        expect(response.status).toBe(409);
        expect(doubles.previewed).toBeNull();
      });
    });
  });

  describe('twitch', () => {
    it('rapporte le statut sans divulguer de jeton', async () => {
      const response = await call('GET', '/api/twitch/status');

      expect(response.status).toBe(200);
      expect(body(response)).toMatchObject({ status: 'ready', connected: true });
      expect(String(response.body)).not.toContain('accessToken');
    });

    it("renvoie l'URL d'autorisation", async () => {
      const response = await call('POST', '/api/twitch/connect');

      expect(response.status).toBe(200);
      expect(String(body(response)['authorizationUrl'])).toContain('id.twitch.tv');
      expect(doubles.calls).toContain('twitch.startAuthorization');
    });

    it('révoque les jetons', async () => {
      expect((await call('POST', '/api/twitch/revoke')).status).toBe(204);
      expect(doubles.calls).toContain('twitch.revoke');
    });

    it('liste les souscriptions', async () => {
      const response = await call('GET', '/api/twitch/subscriptions');

      expect(body(response)['subscriptions']).toEqual([
        { id: 'sub-1', type: 'channel.subscribe', status: 'enabled' },
      ]);
    });

    it('traduit une panne Twitch en 502, sans détail interne', async () => {
      doubles.failTwitch = true;

      const response = await call('GET', '/api/twitch/status');

      expect(response.status).toBe(502);
      expect(String(response.body)).not.toContain('injoignable');
    });
  });

  describe('historique et journaux', () => {
    it('renvoie les dernières entrées', async () => {
      const response = await call('GET', '/api/history');

      expect(response.status).toBe(200);
      expect(doubles.calls.some((entry) => entry.startsWith('history.list:'))).toBe(true);
    });

    it('respecte la limite demandée', async () => {
      await call('GET', '/api/history', { query: { limit: '25' } });
      expect(doubles.calls).toContain('history.list:25');
    });

    it.each(['0', '-5', 'beaucoup', '99999'])('ramène la limite %s dans les bornes', async (limit) => {
      await call('GET', '/api/history', { query: { limit } });

      const call_ = doubles.calls.find((entry) => entry.startsWith('history.list:'));
      const value = Number(call_?.split(':')[1]);
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(500);
    });

    it('renvoie les journaux en mémoire', async () => {
      doubles.ringBuffer.write({
        timestamp: '2026-08-01T10:00:00.000Z',
        level: 'warning',
        scope: 'twitch',
        message: 'reconnexion',
      });

      const response = await call('GET', '/api/logs');

      expect(response.status).toBe(200);
      expect(body(response)['records']).toHaveLength(1);
    });

    it('filtre les journaux par niveau', async () => {
      for (const level of ['debug', 'info', 'warning', 'error'] as const) {
        doubles.ringBuffer.write({
          timestamp: '2026-08-01T10:00:00.000Z',
          level,
          scope: 'app',
          message: level,
        });
      }

      const response = await call('GET', '/api/logs', { query: { level: 'warning' } });

      expect(body(response)['records']).toHaveLength(2);
    });

    it('ignore un niveau inconnu plutôt que de refuser la requête', async () => {
      expect((await call('GET', '/api/logs', { query: { level: 'inexistant' } })).status).toBe(200);
    });
  });

  describe("test d'overlay", () => {
    it('injecte un événement de test dans le pipeline', async () => {
      const response = await call('POST', '/api/overlay/test', {
        body: JSON.stringify({ type: 'sub' }),
      });

      expect(response.status).toBe(200);
      expect(doubles.calls).toContain('manual:sub');
    });

    it('marque l’événement comme manuel', async () => {
      const response = await call('POST', '/api/overlay/test', {
        body: JSON.stringify({ type: 'bits' }),
      });

      expect(body(response)['event']).toMatchObject({ source: 'manual', type: 'bits' });
    });

    it.each(['sub', 'resub', 'gift', 'bits', 'command'])('accepte le type %s', async (type) => {
      expect((await call('POST', '/api/overlay/test', { body: JSON.stringify({ type }) })).status).toBe(
        200,
      );
    });

    it('refuse un type inconnu', async () => {
      const response = await call('POST', '/api/overlay/test', {
        body: JSON.stringify({ type: 'donation' }),
      });

      expect(response.status).toBe(400);
    });

    it.each(['raid', 'follow'])('refuse le type %s, retiré du barème', async (type) => {
      expect((await call('POST', '/api/overlay/test', { body: JSON.stringify({ type }) })).status).toBe(
        400,
      );
    });

    it('tronque un pseudo démesuré plutôt que de le refuser', async () => {
      const response = await call('POST', '/api/overlay/test', {
        body: JSON.stringify({ type: 'sub', userName: 'é'.repeat(500) }),
      });

      expect(response.status).toBe(200);
      const event = body(response)['event'] as { userName: string };
      expect(event.userName.length).toBeLessThanOrEqual(64);
    });
  });

  describe('POST /api/system/startup-settings', () => {
    it('demande à la coquille d’ouvrir les paramètres de démarrage', async () => {
      const response = await call('POST', '/api/system/startup-settings');

      expect(response.status).toBe(204);
      expect(doubles.calls).toContain('system.openStartupSettings');
    });

    it('répond 501 quand le point d’entrée n’a pas de coquille', async () => {
      const withoutShell = createApiDoubles();
      const routesWithoutShell = createApiRoutes({
        ...withoutShell.context,
        system: undefined,
      });
      const route = routesWithoutShell.find(
        (entry) => entry.method === 'POST' && entry.path === '/api/system/startup-settings',
      );

      const response = await route?.handler(
        makeRequest({ method: 'POST', path: '/api/system/startup-settings' }),
      );

      expect(response?.status).toBe(501);
    });
  });

  describe('plage du Happy Hour', () => {
    const WINDOW = { startAt: API_NOW + 600_000, endAt: API_NOW + 4_200_000 };

    function put(payload: unknown): Promise<HttpResponse> {
      return call('PUT', '/api/happy-hour/schedule', { body: JSON.stringify(payload) });
    }

    it('n’annonce aucune plage tant qu’on n’en a pas posé', async () => {
      const response = await call('GET', '/api/happy-hour/schedule');

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ schedule: null });
    });

    it('pose la plage et la rend', async () => {
      const response = await put(WINDOW);

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ schedule: WINDOW });
      expect(body(await call('GET', '/api/happy-hour/schedule'))).toStrictEqual({ schedule: WINDOW });
      expect(doubles.calls).toContain('happyHour.scheduleChanged');
    });

    it('remplace la plage précédente', async () => {
      await put(WINDOW);
      const later = { startAt: API_NOW + 7_200_000, endAt: API_NOW + 9_000_000 };

      expect(body(await put(later))).toStrictEqual({ schedule: later });
    });

    it.each([
      ['dont la fin précède le début', { startAt: API_NOW + 2_000, endAt: API_NOW + 1_000 }],
      ['dont la fin égale le début', { startAt: API_NOW + 1_000, endAt: API_NOW + 1_000 }],
      ['dont la fin est passée', { startAt: API_NOW - 2_000, endAt: API_NOW - 1_000 }],
    ])('refuse une plage %s, en disant pourquoi', async (_case, payload) => {
      const response = await put(payload);

      expect(response.status).toBe(400);
      expect(body(response)).toMatchObject({ code: 'invalid_schedule' });
      expect(String(body(response)['error'])).not.toBe('');
      expect(body(await call('GET', '/api/happy-hour/schedule'))).toStrictEqual({ schedule: null });
    });

    it.each([
      {},
      { startAt: API_NOW + 1_000 },
      { startAt: 'demain', endAt: API_NOW + 1_000 },
      { startAt: 1.5, endAt: API_NOW + 1_000 },
      { startAt: -1, endAt: API_NOW + 1_000 },
      { startAt: null, endAt: null },
    ])('refuse %j', async (payload) => {
      expect((await put(payload)).status).toBe(400);
      expect(doubles.calls).not.toContain('happyHour.scheduleChanged');
    });

    it('refuse un corps illisible', async () => {
      const response = await call('PUT', '/api/happy-hour/schedule', { body: 'pas du json' });

      expect(response.status).toBe(400);
    });

    it('annule la plage', async () => {
      await put(WINDOW);

      const response = await call('DELETE', '/api/happy-hour/schedule');

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ schedule: null });
      expect(body(await call('GET', '/api/happy-hour/schedule'))).toStrictEqual({ schedule: null });
    });

    it('annule sans se plaindre quand il n’y a pas de plage', async () => {
      expect((await call('DELETE', '/api/happy-hour/schedule')).status).toBe(200);
    });

    it('active aussitôt le Happy Hour quand la plage posée a déjà commencé', async () => {
      await put({ startAt: API_NOW - 1_000, endAt: API_NOW + 60_000 });

      expect(doubles.calls).toContain('happyHour.setActive:true');
    });
  });

  describe('gel programmé', () => {
    const FREEZE = { mode: 'freeze', startAt: API_NOW + 600_000, endAt: API_NOW + 4_200_000 };

    function put(payload: unknown): Promise<HttpResponse> {
      return call('PUT', '/api/counter/freeze', { body: JSON.stringify(payload) });
    }

    it('n’annonce aucun gel tant qu’on n’en a pas programmé', async () => {
      const response = await call('GET', '/api/counter/freeze');

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ freeze: null });
    });

    it('programme un gel à deux heures et le rend', async () => {
      const response = await put(FREEZE);

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ freeze: { ...FREEZE, holdsPause: false } });
      expect(body(await call('GET', '/api/counter/freeze'))).toStrictEqual({
        freeze: { ...FREEZE, holdsPause: false },
      });
      expect(doubles.calls).toContain('freeze.scheduleChanged');
    });

    it('programme la reprise seule à partir de maintenant, et gèle aussitôt', async () => {
      doubles.counterState = { ...doubles.counterState, status: 'running' };

      const response = await put({ mode: 'resume', endAt: API_NOW + 600_000 });

      expect(body(response)).toStrictEqual({
        freeze: { mode: 'resume', startAt: API_NOW, endAt: API_NOW + 600_000, holdsPause: true },
      });
      expect(doubles.calls).toContain('counter.pause');
    });

    it('refuse une plage invalide, en disant pourquoi', async () => {
      const response = await put({ ...FREEZE, endAt: FREEZE.startAt });

      expect(response.status).toBe(400);
      expect(body(response)).toMatchObject({ code: 'invalid_schedule' });
      expect(String(body(response)['error'])).not.toBe('');
      expect(body(await call('GET', '/api/counter/freeze'))).toStrictEqual({ freeze: null });
    });

    it.each([
      {},
      { mode: 'freeze', endAt: API_NOW + 1_000 },
      { mode: 'resume' },
      { mode: 'toujours', startAt: API_NOW, endAt: API_NOW + 1_000 },
      { mode: 'resume', endAt: 'demain' },
      { mode: 'freeze', startAt: -1, endAt: API_NOW + 1_000 },
    ])('refuse %j', async (payload) => {
      expect((await put(payload)).status).toBe(400);
      expect(doubles.calls).not.toContain('freeze.scheduleChanged');
    });

    it('annule le gel', async () => {
      await put(FREEZE);

      const response = await call('DELETE', '/api/counter/freeze');

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ freeze: null });
    });
  });

  describe('annonce de mise à jour', () => {
    it('ne rend aucune annonce quand rien n’est en attente', async () => {
      const response = await call('GET', '/api/update-notice');

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ notice: null });
    });

    it('rend l’annonce en attente, avec l’ancien compte de la barre', async () => {
      await doubles.leaveUpdateNotice({ goalsReset: { previousCount: 37 } });

      expect(body(await call('GET', '/api/update-notice'))).toStrictEqual({
        notice: { goalsReset: { previousCount: 37 } },
      });
    });

    it('l’acquitte pour de bon', async () => {
      await doubles.leaveUpdateNotice({ goalsReset: { previousCount: 37 } });

      const response = await call('POST', '/api/update-notice/acknowledge');

      expect(response.status).toBe(200);
      expect(body(response)).toStrictEqual({ notice: null });
      expect(body(await call('GET', '/api/update-notice'))).toStrictEqual({ notice: null });
    });
  });

  describe('GET /api/summary', () => {
    it('dit qu’aucun subathon n’est en cours avant le premier démarrage', async () => {
      const response = await call('GET', '/api/summary');

      expect(response.status).toBe(200);
      expect(body(response)['summary']).toMatchObject({ active: false, contributors: [] });
    });

    it('rend le bilan des soutiens consignés depuis le démarrage', async () => {
      doubles.counterState = { ...doubles.counterState, status: 'running', startedAt: API_NOW - 60_000 };
      doubles.historyEntries = [
        {
          kind: 'support',
          id: 'evt-1',
          type: 'sub',
          occurredAt: API_NOW - 30_000,
          recordedAt: API_NOW - 30_000,
          userId: '7',
          userName: 'Alice',
          source: 'eventsub',
          detail: 'tier1',
          rewardSeconds: 180,
          applied: true,
          reason: 'sub',
          remainingMsAfter: 3_600_000,
          goalPoints: 500,
        },
      ];

      const summary = body(await call('GET', '/api/summary'))['summary'];

      expect(summary).toMatchObject({
        active: true,
        startedAt: API_NOW - 60_000,
        durationMs: 60_000,
        counts: { subs: 1 },
        contributors: [{ userId: '7', userName: 'Alice', points: 500 }],
      });
    });
  });

  describe('traces des gestes du panneau', () => {
    const WINDOW = { startAt: API_NOW + 60_000, endAt: API_NOW + 3_660_000 };

    it.each([
      ['POST', '/api/counter/pause', 'counter.pause', undefined],
      ['POST', '/api/counter/reset', 'counter.reset', undefined],
      ['POST', '/api/counter/add', 'counter.add', { seconds: 120 }],
      ['POST', '/api/counter/remove', 'counter.remove', { seconds: 60 }],
      ['POST', '/api/counter/initial', 'counter.initial', { seconds: 3_600 }],
      ['POST', '/api/goals/subs', 'goal.set', { subs: 4 }],
      ['POST', '/api/goals/add', 'goal.add', { amount: 2 }],
      ['POST', '/api/goals/remove', 'goal.remove', { amount: 1 }],
      ['POST', '/api/goals/mode', 'goal.mode', { mode: 'subs' }],
      ['POST', '/api/goals/reset', 'goal.reset', undefined],
      ['PUT', '/api/happy-hour/schedule', 'happy-hour.schedule', WINDOW],
      ['DELETE', '/api/happy-hour/schedule', 'happy-hour.cancel', undefined],
      ['POST', '/api/overlay/test', 'overlay.test', { type: 'bits' }],
    ] as const)('%s %s laisse une trace « %s » signée du panneau', async (method, path, action, payload) => {
      const response = await call(
        method,
        path,
        payload === undefined ? {} : { body: JSON.stringify(payload) },
      );

      expect(response.status).toBe(200);
      expect(doubles.recordedActions).toHaveLength(1);
      expect(doubles.recordedActions[0]).toMatchObject({
        kind: 'action',
        actor: { origin: 'panel' },
        gesture: { action },
      });
    });

    it('POST /api/counter/resume laisse une trace quand il relance un compteur en pause', async () => {
      await call('POST', '/api/counter/pause');

      await call('POST', '/api/counter/resume');

      expect(doubles.recordedActions.map((entry) => entry.gesture.action)).toEqual([
        'counter.pause',
        'counter.resume',
      ]);
    });

    it('consigne la raison par défaut d’un ajout de temps sans raison', async () => {
      await call('POST', '/api/counter/add', { body: JSON.stringify({ seconds: 120 }) });

      expect(doubles.recordedActions[0]?.gesture).toEqual({
        action: 'counter.add',
        seconds: 120,
        reason: 'ajout manuel',
      });
    });

    it('ne laisse aucune trace pour une requête refusée', async () => {
      const response = await call('POST', '/api/counter/add', {
        body: JSON.stringify({ seconds: -5 }),
      });

      expect(response.status).toBe(400);
      expect(doubles.recordedActions).toEqual([]);
    });

    it('ne laisse aucune trace pour une plage du Happy Hour refusée', async () => {
      const response = await call('PUT', '/api/happy-hour/schedule', {
        body: JSON.stringify({ startAt: WINDOW.endAt, endAt: WINDOW.startAt }),
      });

      expect(response.status).toBe(400);
      expect(doubles.recordedActions).toEqual([]);
    });
  });

  describe('POST /api/goals/mode', () => {
    function post(payload: unknown): Promise<HttpResponse> {
      return call('POST', '/api/goals/mode', { body: JSON.stringify(payload) });
    }

    it('écrit le mode et l’unité qui va avec, puis remet le compte à zéro', async () => {
      const response = await post({ mode: 'subs' });

      expect(response.status).toBe(200);
      expect(doubles.config.goals.mode).toBe('subs');
      expect(doubles.config.goals.unitLabel).toBe('abo.');
      expect(doubles.calls).toContain('goals.reset');
      expect(body(response)).toMatchObject({ mode: 'subs', goal: { subs: 0 } });
    });

    it('revient en points avec l’unité « points »', async () => {
      await post({ mode: 'subs' });

      await post({ mode: 'points' });

      expect(doubles.config.goals.mode).toBe('points');
      expect(doubles.config.goals.unitLabel).toBe('points');
    });

    it('garde les paliers', async () => {
      const before = doubles.config.goals.tiers;

      await post({ mode: 'subs' });

      expect(doubles.config.goals.tiers).toStrictEqual(before);
    });

    // Redemander le mode courant ne doit rien effacer : un double clic ne coûte pas une progression.
    it('ne remet rien à zéro quand la barre est déjà dans ce mode', async () => {
      const response = await post({ mode: 'points' });

      expect(response.status).toBe(200);
      expect(doubles.calls).not.toContain('goals.reset');
      expect(doubles.calls).not.toContain('config.update');
    });

    it.each([{}, { mode: 'bits' }, { mode: 1 }, { mode: null }])('refuse %j', async (payload) => {
      const response = await post(payload);

      expect(response.status).toBe(400);
      expect(doubles.calls).not.toContain('goals.reset');
    });

    it('refuse un corps illisible', async () => {
      expect((await call('POST', '/api/goals/mode', { body: 'pas du json' })).status).toBe(400);
    });
  });
});
