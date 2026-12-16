import { beforeEach, describe, expect, it } from 'vitest';

import { renderBlock, type BlockElements } from '../../../../src/web/supporters/supporters-render.js';
import type { BlockView } from '../../../../src/web/supporters/supporters-view.js';

function elements(): BlockElements {
  document.body.replaceChildren();
  const root = document.createElement('section');
  const title = document.createElement('h2');
  const list = document.createElement('ol');
  const waiting = document.createElement('p');
  root.append(title, list, waiting);
  document.body.append(root);
  return { root, title, list, waiting };
}

function view(overrides: Partial<BlockView> = {}): BlockView {
  return {
    visible: true,
    title: 'Derniers soutiens',
    waiting: false,
    lines: [
      { key: 'e2', rank: '', name: 'Bob', detail: '500 bits' },
      { key: 'e1', rank: '', name: 'Alice', detail: 'abonnement' },
    ],
    ...overrides,
  };
}

describe('renderBlock', () => {
  let target: BlockElements;

  beforeEach(() => {
    target = elements();
  });

  it('écrit le titre et une ligne par soutien', () => {
    renderBlock(target, view(), new Set());

    expect(target.title.textContent).toBe('Derniers soutiens');
    expect([...target.list.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      'Bob500 bits',
      'Alice' + 'abonnement',
    ]);
    expect(target.waiting.hidden).toBe(true);
  });

  it('marque pour le fondu les seules lignes qui n’étaient pas affichées', () => {
    const known = renderBlock(target, view({ lines: [view().lines[1]!] }), new Set());

    renderBlock(target, view(), known);

    const items = [...target.list.querySelectorAll('li')];
    expect(items[0]?.classList.contains('line--new')).toBe(true);
    expect(items[1]?.classList.contains('line--new')).toBe(false);
  });

  it('cache le bloc désactivé et le titre vide', () => {
    renderBlock(target, view({ visible: false, title: '' }), new Set());

    expect(target.root.hidden).toBe(true);
    expect(target.title.hidden).toBe(true);
  });

  it('montre l’attente quand il n’y a rien à afficher', () => {
    renderBlock(target, view({ waiting: true, lines: [] }), new Set());

    expect(target.waiting.hidden).toBe(false);
    expect(target.list.children).toHaveLength(0);
  });
});
