import { z } from 'zod';

import type { CounterChangeOrigin, TwitchConnectionStatus } from '../app/app-events.js';
import type { GoalOverlayConfig, OverlayConfig, SupportersConfig } from '../config/schema.js';
import type { CounterState } from '../counter/counter-state.js';
import type { DomainEvent } from '../events/domain-event.js';
import type { FreezeView } from '../freeze/freeze-schedule.js';
import type { LogRecord } from '../logging/logger.js';
import type { OneShotWindow } from '../schedule/one-shot-window.js';
import type { SupportersFeed } from '../summary/supporters-feed.js';

export const PROTOCOL_VERSION = 5;

export const CHANNELS = ['counter', 'event', 'log', 'config', 'twitch', 'goal', 'supporters'] as const;
export type Channel = (typeof CHANNELS)[number];

export const DEFAULT_CHANNELS: readonly Channel[] = CHANNELS;

export interface HelloMessage {
  readonly type: 'hello';
  readonly protocolVersion: number;
  readonly appVersion: string;
  readonly port: number;
  readonly wsPort: number;
  readonly overlay: OverlayConfig;

  // L'apparence de la page /goal seule, et jamais le reste du sous-arbre : la Browser Source n'a
  // que faire de l'échelle ni du nombre de bits, et le WebSocket est lisible sur la boucle locale.
  readonly goalOverlay: GoalOverlayConfig;

  // Tout le sous-arbre de la page /supporters : ses interrupteurs, titres et nombres de lignes
  // décident de ce qu'elle affiche autant que ses couleurs.
  readonly supportersOverlay: SupportersConfig;

  readonly happyHour: boolean;

  // La plage programmée, ou `null`. Elle voyage avec la configuration bien qu'elle n'en fasse pas
  // partie : c'est le même geste du panneau qui a besoin des deux.
  readonly happyHourSchedule: OneShotWindow | null;

  // La plage de gel et la propriété de sa pause, ou `null` : le panneau dit si la reprise
  // programmée relancera le compteur.
  readonly freezeSchedule: FreezeView | null;
}

export interface StateMessage {
  readonly type: 'state';
  readonly counter: CounterState;
  readonly twitch: {
    readonly status: TwitchConnectionStatus;
    readonly detail?: string;
    readonly missingScopes?: readonly string[];
  };
}

export interface CounterMessage {
  readonly type: 'counter';
  readonly state: CounterState;
  readonly origin: CounterChangeOrigin;
  readonly deltaMs: number;
  readonly reason: string;
}

export interface TwitchStatusMessage {
  readonly type: 'twitch:status';
  readonly status: TwitchConnectionStatus;
  readonly detail?: string;
}

export interface EventMessage {
  readonly type: 'event';
  readonly event: DomainEvent;
  readonly rewardSeconds: number;
  readonly applied: boolean;

  readonly label?: string;
}

export interface LogMessage {
  readonly type: 'log';
  readonly record: LogRecord;
}

export interface ConfigMessage {
  readonly type: 'config';
  readonly overlay: OverlayConfig;
  readonly goalOverlay: GoalOverlayConfig;
  readonly supportersOverlay: SupportersConfig;
  readonly happyHour: boolean;
  readonly happyHourSchedule: OneShotWindow | null;
  readonly freezeSchedule: FreezeView | null;
}

export interface GoalMessage {
  readonly type: 'goal';
  readonly subs: number;

  readonly index: number;
  readonly total: number;

  readonly from: number;
  readonly to: number;
  readonly label: string;
  readonly complete: boolean;

  // Les paliers franchis par le dernier événement, dans l'ordre : un don groupé peut traverser
  // l'échelle entière, et chaque promesse intermédiaire doit pouvoir être annoncée.
  readonly crossed: readonly { readonly target: number; readonly label: string }[];
}

// Les derniers soutiens et le top du subathon en cours, recalculés depuis l'historique : la page
// /supporters les affiche tels quels et n'a aucun état propre.
export interface SupportersMessage extends SupportersFeed {
  readonly type: 'supporters';
}

export interface PongMessage {
  readonly type: 'pong';
}

export interface ErrorMessage {
  readonly type: 'error';
  readonly code: string;
  readonly message: string;
}

export type ServerMessage =
  | HelloMessage
  | StateMessage
  | CounterMessage
  | TwitchStatusMessage
  | EventMessage
  | LogMessage
  | ConfigMessage
  | GoalMessage
  | SupportersMessage
  | PongMessage
  | ErrorMessage;

export function channelOf(message: ServerMessage): Channel | null {
  switch (message.type) {
    case 'counter':
      return 'counter';
    case 'event':
      return 'event';
    case 'log':
      return 'log';
    case 'config':
      return 'config';
    case 'twitch:status':
      return 'twitch';
    case 'goal':
      return 'goal';
    case 'supporters':
      return 'supporters';
    case 'hello':
    case 'state':
    case 'pong':
    case 'error':
      return null;
  }
}

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }),
  z
    .object({
      type: z.literal('subscribe'),
      channels: z.array(z.enum(CHANNELS)).min(1).max(CHANNELS.length),
    }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
