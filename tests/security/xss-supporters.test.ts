import { describe, expect, it } from 'vitest';

import { renderBlock } from '../../src/web/supporters/supporters-render.js';

const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg/onload=alert(1)>',
  '"><script>alert(1)</script>',
  '</li></ol><script>alert(1)</script>',
];

describe('pseudos hostiles sur la page des soutiens', () => {
  it.each(HOSTILE)('n’engendre aucun élément pour %o', (hostile) => {
    const root = document.createElement('section');
    const title = document.createElement('h2');
    const list = document.createElement('ol');
    const waiting = document.createElement('p');

    renderBlock(
      { root, title, list, waiting },
      {
        visible: true,
        title: hostile,
        waiting: false,
        lines: [{ key: 'k', rank: '1.', name: hostile, detail: hostile }],
      },
      new Set(),
    );

    expect(list.querySelectorAll('li')).toHaveLength(1);
    expect(list.querySelectorAll('li *:not(span)')).toHaveLength(0);
    expect(list.querySelector('script, img, svg')).toBeNull();
    expect(title.children).toHaveLength(0);
  });
});
