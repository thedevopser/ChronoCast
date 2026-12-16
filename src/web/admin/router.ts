export const ADMIN_VIEWS = [
  'dashboard',
  'rewards',
  'happy-hour',
  'goals',
  'appearance',
  'twitch',
  'history',
  'summary',
  'logs',
  'settings',
  'transfer',
  'about',
] as const;

export type AdminViewId = (typeof ADMIN_VIEWS)[number];

/**
 * Les vues porteuses d'un formulaire, qui n'ont pas à être des entrées de navigation.
 *
 * `goal-appearance` est un onglet de la vue Apparence et non une vue à part entière : régler ce
 * qui se voit se fait à un seul endroit, avec un aperçu, tandis que la vue Objectifs ne porte plus
 * que les promesses et leur comptage.
 */
export const FIELD_VIEWS = [
  'rewards',
  'happy-hour',
  'goals',
  'appearance',
  'goal-appearance',
  'supporters-appearance',
  'twitch',
  'settings',
] as const;

export type FieldViewId = (typeof FIELD_VIEWS)[number];

export const DEFAULT_VIEW: AdminViewId = 'dashboard';

export const VIEW_LABELS: Readonly<Record<AdminViewId, string>> = {
  dashboard: 'Tableau de bord',
  rewards: 'Barème',
  'happy-hour': 'Happy Hour',
  goals: 'Objectifs',
  appearance: 'Apparence',
  twitch: 'Twitch',
  history: 'Historique',
  summary: 'Bilan',
  logs: 'Journaux',
  settings: 'Paramètres',
  transfer: 'Import / export',
  about: 'À propos',
};

function isAdminView(value: string): value is AdminViewId {
  return (ADMIN_VIEWS as readonly string[]).includes(value);
}

export function viewFromHash(hash: string): AdminViewId {
  const candidate = hash.trim().replace(/^#/, '').toLowerCase();
  return isAdminView(candidate) ? candidate : DEFAULT_VIEW;
}

export function hashForView(view: AdminViewId): string {
  return `#${view}`;
}
