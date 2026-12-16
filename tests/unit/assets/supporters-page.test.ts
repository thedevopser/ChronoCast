import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const pageHtml = (): Promise<string> =>
  readFile(resolve(ROOT, 'src/web/supporters/index.html'), 'utf8');
const pageCss = (): Promise<string> =>
  readFile(resolve(ROOT, 'src/web/supporters/supporters.css'), 'utf8');

describe('page /supporters', () => {
  describe('document', () => {
    it('porte la balise du port WebSocket, sans quoi la page ne se connecterait à rien', async () => {
      expect(await pageHtml()).toContain('__CHRONOCAST_WS_PORT__');
    });

    // Servie sans jeton, comme /goal : y placer l'emplacement du jeton laisserait croire qu'elle
    // peut muter quelque chose.
    it('ne réclame aucun jeton CSRF', async () => {
      expect(await pageHtml()).not.toContain('chronocast-csrf');
    });

    it('charge la feuille personnelle', async () => {
      expect(await pageHtml()).toContain('href="/custom.css"');
    });

    it('charge son module par un chemin absolu, faute de bundler', async () => {
      const html = await pageHtml();

      expect(html).toContain('src="/supporters/main.js"');
      expect(html).toContain('type="module"');
    });

    it('ne pose ni balise de style ni attribut de style', async () => {
      const html = await pageHtml();

      expect(html).not.toContain('<style');
      expect(html).not.toMatch(/\sstyle=/);
    });

    it('empile les derniers soutiens au-dessus du top', async () => {
      const html = await pageHtml();

      expect(html.indexOf('id="recent-block"')).toBeGreaterThan(0);
      expect(html.indexOf('id="recent-block"')).toBeLessThan(html.indexOf('id="top-block"'));
    });
  });

  describe('feuille de style', () => {
    it('laisse le fond de la page transparent : une Browser Source se superpose à la scène', async () => {
      expect(await pageCss()).toMatch(/background:\s*transparent/);
    });

    it('ne préfixe que --cc-sup-, pour ne jamais heurter les autres pages', async () => {
      const declared = [...(await pageCss()).matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map(
        (match) => match[1] ?? '',
      );

      expect(declared.length).toBeGreaterThan(0);
      for (const name of declared) {
        expect(name.startsWith('--cc-sup-')).toBe(true);
      }
    });

    it('fait arriver une nouvelle ligne en fondu', async () => {
      expect(await pageCss()).toMatch(/\.line--new\s*\{[^}]*animation/);
    });

    it('coupe l’animation quand le système la refuse', async () => {
      expect(await pageCss()).toContain('prefers-reduced-motion');
    });

    it('rogne un pseudo trop long plutôt que de casser la colonne', async () => {
      const name = /\.line__name\s*\{[^}]*\}/.exec(await pageCss())?.[0] ?? '';

      expect(name).toContain('text-overflow: ellipsis');
      expect(name).toContain('min-width: 0');
    });
  });
});
