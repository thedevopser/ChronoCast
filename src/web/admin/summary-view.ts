import { formatReward } from '../shared/time-format.js';

export interface SupportCounts {
  readonly subs: number;
  readonly resubs: number;
  readonly giftedSubs: number;
  readonly bits: number;
  readonly commands: number;
}

export type CreditedSeconds = Readonly<
  Record<'sub' | 'resub' | 'gift' | 'bits' | 'command' | 'total', number>
>;

export interface Contributor {
  readonly userId: string;
  readonly userName: string;
  readonly points: number;
}

export interface SubathonSummary {
  readonly active: boolean;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly durationMs: number;
  readonly counts: SupportCounts;
  readonly creditedSeconds: CreditedSeconds;
  readonly manualAddedSeconds: number;
  readonly manualRemovedSeconds: number;
  readonly contributors: readonly Contributor[];
  readonly totalPoints: number;
}

export interface SummaryFormat {
  readonly formatDateTime: (timestamp: number) => string;
  readonly unitLabel: string;
}

export interface ContributorRow {
  readonly rank: string;
  readonly name: string;
  readonly points: string;
}

export interface SummaryDescription {
  readonly active: boolean;
  readonly started: string;
  readonly supports: string;
  readonly credited: string;
  readonly creditedByType: string;
  readonly manual: string;
  readonly contributors: readonly ContributorRow[];
}

const MILLISECONDS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const DISCORD_TOP_SIZE = 5;

// L'espace fine insécable est le séparateur de milliers du français. Le groupement est écrit ici
// plutôt que confié à `toLocaleString`, dont le séparateur varie selon les données ICU du moteur.
const THOUSANDS_SEPARATOR = ' ';

const NO_SUBATHON =
  'Aucun subathon en cours : le bilan commence au premier démarrage du compteur.';

interface Noun {
  readonly one: string;
  readonly many: string;
}

const SUPPORT_NOUNS = {
  subs: { one: 'abonnement', many: 'abonnements' },
  resubs: { one: 'réabonnement', many: 'réabonnements' },
  giftedSubs: { one: 'sub offert', many: 'subs offerts' },
  bits: { one: 'bit', many: 'bits' },
  commands: { one: 'commande de chat', many: 'commandes de chat' },
} as const satisfies Readonly<Record<keyof SupportCounts, Noun>>;

// Les commandes de chat sont des ajouts de modérateurs : le message de remerciement ne les cite pas.
const THANKED_SUPPORTS = ['subs', 'resubs', 'giftedSubs', 'bits'] as const;

const ALL_SUPPORTS = [...THANKED_SUPPORTS, 'commands'] as const;

const CREDITED_LABELS = [
  ['sub', 'abonnements'],
  ['resub', 'réabonnements'],
  ['gift', 'subs offerts'],
  ['bits', 'bits'],
  ['command', 'commandes'],
] as const;

export function formatCount(value: number): string {
  const digits = String(Math.trunc(value));
  return digits.replace(/\B(?=(\d{3})+(?!\d))/gu, THOUSANDS_SEPARATOR);
}

export function formatDuration(durationMs: number): string {
  const totalMinutes = Math.floor(durationMs / MILLISECONDS_PER_MINUTE);
  if (totalMinutes < 1) {
    return 'moins d’une minute';
  }

  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const minutes = totalMinutes % MINUTES_PER_HOUR;
  if (hours === 0) {
    return `${String(minutes)} min`;
  }
  return minutes === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(minutes)} min`;
}

function counted(value: number, noun: Noun): string {
  return `${formatCount(value)} ${value === 1 ? noun.one : noun.many}`;
}

function nonZeroSupports(
  counts: SupportCounts,
  keys: readonly (keyof SupportCounts)[],
): string[] {
  return keys.filter((key) => counts[key] > 0).map((key) => counted(counts[key], SUPPORT_NOUNS[key]));
}

function joinWithAnd(parts: readonly string[]): string {
  if (parts.length <= 1) {
    return parts.join('');
  }
  return `${parts.slice(0, -1).join(', ')} et ${parts.at(-1) ?? ''}`;
}

// Une durée ajoutée se lit sans signe dans une phrase : « qui ont ajouté 9 h 30 ».
function addedTime(seconds: number): string {
  return formatReward(seconds).replace(/^\+/u, '');
}

function describeStart(summary: SubathonSummary, formatDateTime: (timestamp: number) => string): string {
  if (summary.startedAt === null) {
    return NO_SUBATHON;
  }
  const duration = formatDuration(summary.durationMs);
  const span = summary.endedAt === null ? `dure depuis ${duration}` : `terminé après ${duration}`;
  return `Démarré ${formatDateTime(summary.startedAt)} · ${span}`;
}

function describeManual(summary: SubathonSummary): string {
  const parts = [
    ...(summary.manualAddedSeconds > 0 ? [`${formatReward(summary.manualAddedSeconds)} ajoutées`] : []),
    ...(summary.manualRemovedSeconds > 0
      ? [`${formatReward(-summary.manualRemovedSeconds)} retirées`]
      : []),
  ];
  return parts.length === 0 ? '' : `${parts.join(' · ')} à la main`;
}

const NO_DESCRIPTION: SummaryDescription = {
  active: false,
  started: NO_SUBATHON,
  supports: '',
  credited: '',
  creditedByType: '',
  manual: '',
  contributors: [],
};

export function describeSummary(summary: SubathonSummary, format: SummaryFormat): SummaryDescription {
  if (!summary.active) {
    return NO_DESCRIPTION;
  }

  const supports = nonZeroSupports(summary.counts, ALL_SUPPORTS);
  const credited = summary.creditedSeconds;

  return {
    active: summary.active,
    started: describeStart(summary, format.formatDateTime),
    supports: supports.length === 0 ? 'Aucun soutien pour l’instant' : supports.join(' · '),
    credited: `${formatReward(credited.total)} crédités par les soutiens`,
    creditedByType: CREDITED_LABELS.filter(([key]) => credited[key] > 0)
      .map(([key, label]) => `${label} ${formatReward(credited[key])}`)
      .join(' · '),
    manual: describeManual(summary),
    contributors: summary.contributors.map((contributor, index) => ({
      rank: `${String(index + 1)}.`,
      name: contributor.userName,
      points: `${formatCount(contributor.points)} ${format.unitLabel}`,
    })),
  };
}

function thanksLine(summary: SubathonSummary): string {
  const thanked = nonZeroSupports(summary.counts, THANKED_SUPPORTS);
  if (thanked.length === 0) {
    return 'Merci à toutes et à tous d’avoir été là !';
  }
  const total = summary.creditedSeconds.total;
  const added = total > 0 ? `, qui ont ajouté ${addedTime(total)} au compteur` : '';
  return `Merci pour ${joinWithAnd(thanked)}${added}.`;
}

/** Le message de fin de subathon, en Markdown Discord simple, prêt à coller. */
export function discordSummary(summary: SubathonSummary, unitLabel: string): string {
  const top = summary.contributors.slice(0, DISCORD_TOP_SIZE);

  return [
    `🎉 Fin du subathon — ${formatDuration(summary.durationMs)} de live !`,
    thanksLine(summary),
    ...(top.length === 0 ? [] : [`🏆 Top ${String(top.length)} des contributeurs :`]),
    ...top.map(
      (contributor, index) =>
        `${String(index + 1)}. ${contributor.userName} — ${formatCount(contributor.points)} ${unitLabel}`,
    ),
  ].join('\n');
}
