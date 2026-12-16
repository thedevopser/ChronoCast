import { beforeEach, describe, expect, it } from 'vitest';

import { createLogger, type LogSink } from '../../src/core/logging/logger.js';
import type { HttpResponse } from '../../src/core/server/http-types.js';
import { createRouter, type Router } from '../../src/core/server/router.js';
import { createApiRoutes } from '../../src/core/server/routes/api.js';
import type { PageHandler } from '../../src/core/server/routes/pages.js';
import { CSRF_HEADER } from '../../src/core/server/security/csrf.js';
import type { StaticHandler } from '../../src/core/server/static-handler.js';
import { createApiDoubles, type ApiDoubles } from '../helpers/api-context.js';
import { makeRequest } from '../helpers/http-request.js';

const SILENT_SINK: LogSink = { name: 'silencieux', write: () => undefined };
const TOKEN = 'a'.repeat(64);

const NO_PAGE: PageHandler = { serve: () => Promise.resolve(null) };
const NO_STATIC: StaticHandler = {
  serve: () => Promise.resolve({ status: 404, headers: {}, body: 'introuvable' }),
};

const MUTATIONS: readonly (readonly [string, string])[] = [
  ['PATCH', '/api/config'],
  ['PUT', '/api/happy-hour/schedule'],
  ['PUT', '/api/counter/freeze'],
  ['POST', '/api/goals/mode'],
  ['POST', '/api/goals/add'],
  ['POST', '/api/goals/remove'],
  ['POST', '/api/update-notice/acknowledge'],
  ['DELETE', '/api/happy-hour/schedule'],
  ['DELETE', '/api/counter/freeze'],
  ['POST', '/api/config/import'],
  ['POST', '/api/counter/pause'],
  ['POST', '/api/counter/resume'],
  ['POST', '/api/counter/reset'],
  ['POST', '/api/counter/add'],
  ['POST', '/api/counter/remove'],
  ['POST', '/api/counter/initial'],
  ['POST', '/api/twitch/connect'],
  ['POST', '/api/twitch/revoke'],
  ['POST', '/api/overlay/test'],
];

const READS: readonly string[] = [
  '/api/state',
  '/api/config',
  '/api/config/export',
  '/api/twitch/status',
  '/api/twitch/subscriptions',
  '/api/history',
  '/api/logs',
];

describe('durcissement de l’API', () => {
  let doubles: ApiDoubles;
  let router: Router;

  beforeEach(() => {
    doubles = createApiDoubles();
    router = createRouter({
      routes: createApiRoutes(doubles.context),
      pageHandler: NO_PAGE,
      customCssHandler: NO_PAGE,
      staticHandler: NO_STATIC,
      getCsrfToken: () => TOKEN,
      logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
    });
  });

  function authorized(method: string, path: string, body = '{}'): Promise<HttpResponse> {
    return router.handle(
      makeRequest({ method, path, body, headers: { [CSRF_HEADER]: TOKEN } }),
    );
  }

  describe('jeton anti-CSRF', () => {
    it.each(MUTATIONS)('%s %s exige le jeton', async (method, path) => {
      const response = await router.handle(makeRequest({ method, path, body: '{}' }));

      expect(response.status).toBe(403);
      expect(doubles.calls).toEqual([]);
    });

    it.each(MUTATIONS)('%s %s refuse un jeton falsifié', async (method, path) => {
      const response = await router.handle(
        makeRequest({ method, path, body: '{}', headers: { [CSRF_HEADER]: 'b'.repeat(64) } }),
      );

      expect(response.status).toBe(403);
    });

    it.each(READS)('%s reste lisible sans jeton', async (path) => {
      const response = await router.handle(makeRequest({ path }));

      expect(response.status).not.toBe(403);
    });
  });

  describe('garde d’hôte', () => {
    it.each([...READS])('%s refuse un Host étranger', async (path) => {
      const response = await router.handle(makeRequest({ path, headers: { host: 'evil.com' } }));

      expect(response.status).toBe(403);
    });
  });

  describe('secrets', () => {
    beforeEach(async () => {
      await authorized(
        'PATCH',
        '/api/config',
        JSON.stringify({ clientSecret: 'secret-tres-confidentiel' }),
      );
    });

    it.each(READS)('%s ne divulgue jamais le secret client', async (path) => {
      const response = await router.handle(makeRequest({ path }));

      expect(String(response.body)).not.toContain('secret-tres-confidentiel');
    });

    it("n'écrit pas le secret dans la configuration exportée", async () => {
      const response = await router.handle(makeRequest({ path: '/api/config/export' }));

      expect(String(response.body)).not.toContain('secret-tres-confidentiel');
      expect(String(response.body)).not.toContain('clientSecret');
    });
  });

  describe('import hostile', () => {
    it('neutralise une tentative de pollution de prototype', async () => {
      const hostileConfig = '{"__proto__":{"pollué":true},"counter":{"initialSeconds":60}}';

      await authorized(
        'POST',
        '/api/config/import',
        JSON.stringify({ content: hostileConfig }),
      );

      expect(({} as Record<string, unknown>)['pollué']).toBeUndefined();
      expect(Object.prototype).not.toHaveProperty('pollué');
      expect(JSON.stringify(doubles.config)).not.toContain('pollué');
    });

    it('neutralise une pollution passée par PATCH', async () => {
      await authorized(
        'PATCH',
        '/api/config',
        '{"config":{"__proto__":{"polluéPatch":true},"counter":{"initialSeconds":60}}}',
      );

      expect(({} as Record<string, unknown>)['polluéPatch']).toBeUndefined();
      expect(Object.prototype).not.toHaveProperty('polluéPatch');
    });

    it('écarte les clés inconnues au lieu de les conserver', async () => {
      await authorized(
        'POST',
        '/api/config/import',
        JSON.stringify({ content: JSON.stringify({ porteDérobée: 'oui' }) }),
      );

      expect(JSON.stringify(doubles.config)).not.toContain('porteDérobée');
    });

    it.each([
      { content: '{ tronqué' },
      { content: '[]' },
      { content: 'null' },
      { content: JSON.stringify({ server: { httpPort: 0 } }) },
      { content: JSON.stringify({ counter: { initialSeconds: -1 } }) },
    ])('refuse %j en 400', async (payload) => {
      const response = await authorized('POST', '/api/config/import', JSON.stringify(payload));

      expect(response.status).toBe(400);
    });

    it("ne laisse aucune adresse d'écoute entrer dans la configuration", async () => {
      await authorized(
        'PATCH',
        '/api/config',
        JSON.stringify({ config: { server: { host: '0.0.0.0', httpPort: 3_777 } } }),
      );

      expect(doubles.config.server).not.toHaveProperty('host');
    });
  });

  describe('en-têtes', () => {
    it.each(READS)('%s porte les en-têtes de sécurité', async (path) => {
      const response = await router.handle(makeRequest({ path }));

      expect(response.headers['content-security-policy']).toBeTypeOf('string');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(
        Object.keys(response.headers).filter((name) => name.startsWith('access-control-')),
      ).toEqual([]);
    });
  });
});
