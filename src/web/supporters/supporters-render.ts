import { clearChildren, setText } from '../shared/safe-dom.js';
import { WAITING_TEXT, type BlockView } from './supporters-view.js';

export interface BlockElements {
  readonly root: HTMLElement;
  readonly title: HTMLElement;
  readonly list: HTMLElement;
  readonly waiting: HTMLElement;
}

// Un pseudo Twitch tient en 25 caractères ; la marge couvre les noms d'affichage et les titres.
const MAX_LINE_TEXT = 80;

function part(className: string, text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = className;
  setText(span, text, MAX_LINE_TEXT);
  return span;
}

/**
 * Écrit un bloc, et rend les clés des lignes affichées : une ligne absente du rendu précédent
 * arrive en fondu, les autres restent immobiles.
 */
export function renderBlock(
  elements: BlockElements,
  view: BlockView,
  known: ReadonlySet<string>,
): ReadonlySet<string> {
  elements.root.hidden = !view.visible;

  setText(elements.title, view.title, MAX_LINE_TEXT);
  elements.title.hidden = view.title === '';

  setText(elements.waiting, WAITING_TEXT, MAX_LINE_TEXT);
  elements.waiting.hidden = !view.waiting;

  clearChildren(elements.list);
  for (const line of view.lines) {
    const item = document.createElement('li');
    item.className = known.has(line.key) ? 'line' : 'line line--new';
    if (line.rank !== '') {
      item.append(part('line__rank', line.rank));
    }
    item.append(part('line__name', line.name), part('line__detail', line.detail));
    elements.list.append(item);
  }

  return new Set(view.lines.map((line) => line.key));
}
