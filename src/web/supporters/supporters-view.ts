import { formatCount } from '../shared/count-format.js';
import type {
  SupporterLine,
  SupportersBlockConfig,
  SupportersConfig,
  SupportersContributor,
  SupportersMessage,
} from '../shared/protocol.js';

export const WAITING_TEXT = 'En attente des premiers soutiens';

export interface LineView {
  readonly key: string;
  readonly rank: string;
  readonly name: string;
  readonly detail: string;
}

export interface BlockView {
  readonly visible: boolean;
  readonly title: string;
  readonly waiting: boolean;
  readonly lines: readonly LineView[];
}

export interface SupportersDisplay {
  readonly recent: BlockView;
  readonly top: BlockView;
}

interface Noun {
  readonly one: string;
  readonly many: string;
}

const AMOUNT_NOUNS: Readonly<Record<'bits' | 'gift', Noun>> = {
  bits: { one: 'bit', many: 'bits' },
  gift: { one: 'sub offert', many: 'subs offerts' },
};

const PLAIN_LABELS: Readonly<Record<'sub' | 'resub', string>> = {
  sub: 'abonnement',
  resub: 'réabonnement',
};

function giftOf(line: SupporterLine): string {
  if (line.type === 'sub' || line.type === 'resub') {
    return PLAIN_LABELS[line.type];
  }

  const noun = AMOUNT_NOUNS[line.type];
  if (line.amount === null) {
    return noun.many;
  }
  return `${formatCount(line.amount)} ${line.amount === 1 ? noun.one : noun.many}`;
}

function block(config: SupportersBlockConfig, lines: readonly LineView[]): BlockView {
  const shown = lines.slice(0, config.count);
  return {
    visible: config.enabled,
    title: config.title,
    waiting: shown.length === 0,
    lines: shown,
  };
}

function recentLine(line: SupporterLine): LineView {
  return { key: line.id, rank: '', name: line.userName, detail: giftOf(line) };
}

function topLine(
  contributor: SupportersContributor,
  index: number,
  showPoints: boolean,
): LineView {
  return {
    key: contributor.userId,
    rank: `${String(index + 1)}.`,
    name: contributor.userName,
    detail: showPoints ? formatCount(contributor.points) : '',
  };
}

/** Ce que chaque bloc de la page affiche, d'après le dernier message reçu et les réglages. */
export function supportersDisplay(
  message: SupportersMessage | null,
  config: SupportersConfig,
): SupportersDisplay {
  const recent = message?.recent ?? [];
  const top = message?.top ?? [];

  return {
    recent: block(config.recent, recent.map(recentLine)),
    top: block(
      config.top,
      top.map((contributor, index) => topLine(contributor, index, config.top.showPoints)),
    ),
  };
}
