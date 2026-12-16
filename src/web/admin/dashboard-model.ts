import type {
  CounterState,
  CounterStatus,
  DomainEventType,
  FreezeSchedule,
  HappyHourSchedule,
  ServerMessage,
  TwitchConnectionStatus,
} from '../shared/protocol.js';
import { formatLocalBound } from './next-occurrence.js';

export const MAX_RECENT_EVENTS = 5;

export interface RecentEvent {
  readonly id: string;
  readonly userName: string;
  readonly type: DomainEventType;
  readonly rewardSeconds: number;
  readonly applied: boolean;
  readonly occurredAt: number;
}

export interface GoalView {
  readonly subs: number;
  readonly index: number;
  readonly total: number;
  readonly from: number;
  readonly to: number;
  readonly label: string;
  readonly complete: boolean;
}

export interface DashboardModel {
  readonly counter: CounterState | null;
  readonly twitch: {
    readonly status: TwitchConnectionStatus;
    readonly detail: string;
  };
  readonly events: readonly RecentEvent[];
  readonly appVersion: string;
  readonly port: number;

  // Non vide tant qu'une souscription activée exige une portée que le jeton n'a pas : seule une
  // reconnexion peut l'accorder.
  readonly missingScopes: readonly string[];

  readonly happyHour: boolean;

  readonly happyHourSchedule: HappyHourSchedule | null;

  readonly freezeSchedule: FreezeSchedule | null;

  // Nulle tant que le serveur n'a rien annoncé : le tableau de bord n'affiche pas une progression
  // qu'il ne connaît pas.
  readonly goal: GoalView | null;
}

const EMPTY: DashboardModel = {
  counter: null,
  twitch: { status: 'disconnected', detail: '' },
  events: [],
  appVersion: '',
  port: 0,
  missingScopes: [],
  happyHour: false,
  happyHourSchedule: null,
  freezeSchedule: null,
  goal: null,
};

export function createDashboardModel(): DashboardModel {
  return EMPTY;
}

function sameCounter(left: CounterState | null, right: CounterState): boolean {
  return (
    left?.remainingMs === right.remainingMs &&
    left.status === right.status &&
    left.updatedAt === right.updatedAt &&
    left.initialMs === right.initialMs &&
    left.totalAddedMs === right.totalAddedMs &&
    left.totalRemovedMs === right.totalRemovedMs
  );
}

function sameTwitch(
  current: DashboardModel['twitch'],
  status: TwitchConnectionStatus,
  detail: string,
): boolean {
  return current.status === status && current.detail === detail;
}

function sameScopes(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((scope, index) => scope === right[index]);
}

function sameGoal(left: GoalView | null, right: GoalView): boolean {
  return (
    left?.subs === right.subs &&
    left.index === right.index &&
    left.total === right.total &&
    left.from === right.from &&
    left.to === right.to &&
    left.label === right.label &&
    left.complete === right.complete
  );
}

function sameSchedule(left: HappyHourSchedule | null, right: HappyHourSchedule | null): boolean {
  return left?.startAt === right?.startAt && left?.endAt === right?.endAt;
}

function sameFreeze(left: FreezeSchedule | null, right: FreezeSchedule | null): boolean {
  return (
    sameSchedule(left, right) &&
    left?.mode === right?.mode &&
    left?.holdsPause === right?.holdsPause
  );
}

export function applyMessage(model: DashboardModel, message: ServerMessage): DashboardModel {
  switch (message.type) {
    case 'hello':
      return {
        ...model,
        appVersion: message.appVersion,
        port: message.port,
        happyHour: message.happyHour,
        happyHourSchedule: message.happyHourSchedule,
        freezeSchedule: message.freezeSchedule,
      };

    case 'state': {
      const detail = message.twitch.detail ?? '';
      const missingScopes = message.twitch.missingScopes ?? [];
      if (
        sameCounter(model.counter, message.counter) &&
        sameTwitch(model.twitch, message.twitch.status, detail) &&
        sameScopes(model.missingScopes, missingScopes)
      ) {
        return model;
      }
      return {
        ...model,
        counter: message.counter,
        twitch: { status: message.twitch.status, detail },
        missingScopes,
      };
    }

    case 'counter':
      return sameCounter(model.counter, message.state)
        ? model
        : { ...model, counter: message.state };

    case 'twitch:status': {
      const detail = message.detail ?? '';
      return sameTwitch(model.twitch, message.status, detail)
        ? model
        : { ...model, twitch: { status: message.status, detail } };
    }

    case 'event': {
      if (model.events.some((entry) => entry.id === message.event.id)) {
        return model;
      }

      const entry: RecentEvent = {
        id: message.event.id,
        userName: message.event.userName,
        type: message.event.type,
        rewardSeconds: message.rewardSeconds,
        applied: message.applied,
        occurredAt: message.event.occurredAt,
      };

      return { ...model, events: [entry, ...model.events].slice(0, MAX_RECENT_EVENTS) };
    }

    case 'config':
      return model.happyHour === message.happyHour &&
        sameSchedule(model.happyHourSchedule, message.happyHourSchedule) &&
        sameFreeze(model.freezeSchedule, message.freezeSchedule)
        ? model
        : {
            ...model,
            happyHour: message.happyHour,
            happyHourSchedule: message.happyHourSchedule,
            freezeSchedule: message.freezeSchedule,
          };

    case 'goal': {
      const goal: GoalView = {
        subs: message.subs,
        index: message.index,
        total: message.total,
        from: message.from,
        to: message.to,
        label: message.label,
        complete: message.complete,
      };

      return sameGoal(model.goal, goal) ? model : { ...model, goal };
    }

    case 'supporters':
    case 'log':
    case 'pong':
    case 'error':
      return model;
  }
}

export interface CounterControls {
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canReset: boolean;
}

export function counterControls(counter: CounterState | null): CounterControls {
  if (counter === null) {
    return { canPause: false, canResume: false, canReset: false };
  }

  return {
    canPause: counter.status === 'running',
    canResume: counter.status !== 'running',
    canReset: true,
  };
}

export interface HappyHourLabels {
  readonly state: string;
  readonly action: string;
}

export function happyHourLabels(active: boolean): HappyHourLabels {
  return active
    ? { state: 'Actif', action: 'Désactiver' }
    : { state: 'Éteint', action: 'Activer' };
}

export type GoalBarMode = 'points' | 'subs';

export interface GoalModeView {
  readonly title: string;
  readonly description: string;

  /** Le libellé du bouton qui change de mode : la confirmation une fois armé. */
  readonly action: string;
}

const GOAL_MODE_VIEWS: Readonly<Record<GoalBarMode, Omit<GoalModeView, 'action'> & { switchTo: string }>> = {
  points: {
    title: 'Points',
    description:
      'Un bit vaut un point, et chaque abonnement, réabonnement ou sub offert vaut les points de son tier.',
    switchTo: 'Compter seulement les abonnements',
  },
  subs: {
    title: 'Abonnements seuls',
    description:
      'Seuls les abonnements, réabonnements et subs offerts font avancer la barre. Les bits ne comptent pas.',
    switchTo: 'Compter en points',
  },
};

/** Ce que la vue Objectifs dit du mode de la barre, et de ce que coûte d'en changer. */
export function goalModeView(mode: GoalBarMode, armed: boolean): GoalModeView {
  const { title, description, switchTo } = GOAL_MODE_VIEWS[mode];

  return {
    title,
    description,
    action: armed ? 'Confirmer : le compte repart de zéro' : switchTo,
  };
}

export interface UpdateNoticeView {
  readonly goalsReset: { readonly previousCount: number };
}

/** Ce que l'encart du tableau de bord dit d'une barre d'objectif remise aux valeurs de départ. */
export function goalsResetNotice(notice: UpdateNoticeView | null): string {
  if (notice === null) {
    return '';
  }

  const { previousCount } = notice.goalsReset;
  const recall =
    previousCount > 0
      ? ` Avant la mise à jour, son compte était de ${String(previousCount)} : reportez-le dans « Compte déjà acquis » si vous voulez la recaler.`
      : '';

  return (
    'La barre d’objectif compte désormais en points : un point par bit, et des points par ' +
    'abonnement selon son tier. Son barème, ses paliers et son compte ont été remis aux valeurs ' +
    `de départ ; son apparence est conservée.${recall} Pour une barre qui ne compte que les ` +
    'abonnements, choisissez « Abonnements seuls » dans la vue Objectifs.'
  );
}

/** Le compte de la barre suivi de son unité, ou seul quand le streamer n'en a pas nommé. */
export function formatGoalCount(count: number, unitLabel: string): string {
  return `${String(count)} ${unitLabel.trim()}`.trim();
}

export interface HappyHourScheduleView {
  /** Ce que la carte dit de la plage, vide quand il n'y en a pas. */
  readonly summary: string;
  readonly canSchedule: boolean;
  readonly canCancel: boolean;
}

/**
 * L'instant est passé en argument, comme pour la remise à zéro : la vue dépend de ce qu'il est
 * avant, pendant ou après le début de la plage.
 */
export function happyHourScheduleView(
  schedule: HappyHourSchedule | null,
  active: boolean,
  now: number,
): HappyHourScheduleView {
  if (schedule === null) {
    return { summary: '', canSchedule: true, canCancel: false };
  }

  const end = formatLocalBound(schedule.endAt, now);

  if (now < schedule.startAt) {
    const planned = `Programmé de ${formatLocalBound(schedule.startAt, now)} à ${end}.`;
    return {
      summary: active
        ? `${planned} Déjà actif : il s’éteindra à la fin de la plage.`
        : planned,
      canSchedule: false,
      canCancel: true,
    };
  }

  return {
    summary: active
      ? `Actif jusqu’à ${end}.`
      : `Éteint à la main. La plage programmée s’efface à ${end}.`,
    canSchedule: false,
    canCancel: true,
  };
}

export type FreezeScheduleView = HappyHourScheduleView;

/** Ce que la carte du gel dit de la plage ; l'instant dit si le gel a commencé. */
export function freezeScheduleView(
  schedule: FreezeSchedule | null,
  now: number,
): FreezeScheduleView {
  if (schedule === null) {
    return { summary: '', canSchedule: true, canCancel: false };
  }

  const end = formatLocalBound(schedule.endAt, now);
  const pending = { canSchedule: false, canCancel: true };

  if (now < schedule.startAt) {
    return {
      summary: `Gel programmé de ${formatLocalBound(schedule.startAt, now)} à ${end}.`,
      ...pending,
    };
  }

  return {
    summary: schedule.holdsPause
      ? `Gelé jusqu’à ${end} : le compteur repartira seul.`
      : `La plage s’efface à ${end} sans relancer le compteur : il est entre vos mains.`,
    ...pending,
  };
}

/**
 * La remise à zéro efface une progression sans retour possible : le premier clic arme, le second
 * exécute. L'instant est passé en argument plutôt que lu d'une horloge interne, pour rester
 * décidable sans minuterie.
 */
export const RESET_ARM_WINDOW_MS = 5_000;

// Le compteur laisse plus de temps que la barre : son rappel invite à copier le bilan avant de
// confirmer, ce qui ne tient pas en cinq secondes.
export const COUNTER_RESET_ARM_WINDOW_MS = 15_000;

export function isResetArmed(
  armedAt: number | null,
  now: number,
  windowMs: number = RESET_ARM_WINDOW_MS,
): boolean {
  return armedAt !== null && now - armedAt <= windowMs;
}

export function counterResetLabel(armed: boolean): string {
  return armed ? 'Confirmer la remise à zéro' : 'Remettre à zéro';
}

export function resetLabel(armed: boolean): string {
  return armed ? 'Confirmer la remise à zéro' : 'Remettre la progression à zéro';
}

const COUNTER_LABELS: Readonly<Record<CounterStatus, string>> = {
  idle: 'Pas encore démarré',
  running: 'En cours',
  paused: 'En pause',
  finished: 'Terminé',
};

const TWITCH_LABELS: Readonly<Record<TwitchConnectionStatus, string>> = {
  disconnected: 'Déconnecté',
  connecting: 'Connexion…',
  connected: 'Connecté',
  ready: 'À l’écoute',
  reconnecting: 'Reconnexion…',
};

export function statusLabel(status: CounterStatus): string {
  return COUNTER_LABELS[status];
}

export function twitchLabel(status: TwitchConnectionStatus): string {
  return TWITCH_LABELS[status];
}

export const EVENT_LABELS: Readonly<Record<DomainEventType, string>> = {
  sub: 'Abonnement',
  resub: 'Réabonnement',
  gift: 'Sub offerts',
  bits: 'Bits',
  command: 'Commande de chat',
};
