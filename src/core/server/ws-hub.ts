import type { AppEvents } from '../app/app-events.js';
import type { Clock } from '../app/ports.js';
import type { EventBus, Unsubscribe } from '../app/event-bus.js';
import type { ChronoCastConfig, GoalTier } from '../config/schema.js';
import type { CounterState } from '../counter/counter-state.js';
import type { GoalSnapshot } from '../goals/goal-service.js';
import type { Logger, LogRecord } from '../logging/logger.js';
import type { FreezeView } from '../freeze/freeze-schedule.js';
import type { OneShotWindow } from '../schedule/one-shot-window.js';
import type { SupportersFeed } from '../summary/supporters-feed.js';
import {
  CHANNELS,
  DEFAULT_CHANNELS,
  PROTOCOL_VERSION,
  channelOf,
  clientMessageSchema,
  type Channel,
  type ServerMessage,
} from './protocol.js';
import { isAllowedWebSocketOrigin } from './security/csrf.js';

export interface HubSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  ping(): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: () => void): void;
  onPong(handler: () => void): void;
}

export interface HubTimers {
  setInterval(handler: () => void, ms: number): number;
  clearInterval(id: number): void;
}

export interface HandshakeContext {
  readonly origin?: string;
}

export interface HubSnapshot {
  readonly counter: CounterState;
  readonly twitch: {
    readonly status: AppEvents['twitch:status']['status'];
    readonly detail?: string;
    readonly missingScopes?: readonly string[];
  };
  readonly goal: GoalSnapshot;
  readonly supporters: SupportersFeed;
}

export interface WsHub {
  start(): void;

  stop(): void;

  accept(socket: HubSocket, context: HandshakeContext): void;

  clientCount(): number;

  publishLog(record: LogRecord): void;

  publishConfig(): void;

  /**
   * Rejoue le franchissement d'un palier sur la progression **courante**, sans rien écrire.
   *
   * L'aperçu du panneau est une vraie page `/goal` connectée au hub : une annonce d'essai y joue
   * donc en même temps que sur les Browser Sources ouvertes dans OBS, ce qui est le seul endroit
   * où le rendu se juge.
   */
  publishGoalPreview(tier: GoalTier): void;
}

export interface WsHubOptions {
  readonly bus: EventBus<AppEvents>;
  readonly getConfig: () => ChronoCastConfig;
  readonly getHappyHourSchedule: () => OneShotWindow | null;
  readonly getFreezeSchedule: () => FreezeView | null;
  readonly getSnapshot: () => HubSnapshot;
  readonly clock: Clock;
  readonly timers: HubTimers;
  readonly getPort: () => number;
  readonly getWsPort: () => number;
  readonly appVersion: string;
  readonly logger: Logger;
}

export const HEARTBEAT_INTERVAL_MS = 30_000;

// Diffuser plus souvent réveillerait la Browser Source d'OBS sans rien améliorer.
export const STATE_BROADCAST_INTERVAL_MS = 1_000;

export const MAX_MESSAGE_BYTES = 4_096;

const POLICY_VIOLATION = 1008;

const GOING_AWAY = 1001;

interface Client {
  readonly socket: HubSocket;
  channels: ReadonlySet<Channel>;
  awaitingPong: boolean;
}

export function createWsHub(options: WsHubOptions): WsHub {
  const {
    bus,
    getConfig,
    getHappyHourSchedule,
    getFreezeSchedule,
    getSnapshot,
    clock,
    timers,
    getPort,
    getWsPort,
    appVersion,
    logger,
  } =
    options;
  const scoped = logger.child('ws');

  const clients = new Set<Client>();
  const subscriptions: Unsubscribe[] = [];

  let heartbeatId: number | null = null;
  let running = false;

  let lastTickBroadcastAt = Number.NEGATIVE_INFINITY;

  function sendTo(client: Client, message: ServerMessage): void {
    try {
      client.socket.send(JSON.stringify(message));
    } catch (error) {
      scoped.debug('client écarté après un échec d’écriture', { cause: error });
      drop(client);
    }
  }

  function drop(client: Client): void {
    clients.delete(client);
    try {
      client.socket.close(GOING_AWAY);
    } catch {
      // Socket déjà morte : le client est retiré dans tous les cas.
    }
  }

  function broadcast(message: ServerMessage): void {
    const channel = channelOf(message);

    for (const client of [...clients]) {
      if (channel !== null && !client.channels.has(channel)) {
        continue;
      }
      sendTo(client, message);
    }
  }

  function snapshotMessage(): ServerMessage {
    const snapshot = getSnapshot();
    return { type: 'state', counter: snapshot.counter, twitch: snapshot.twitch };
  }

  function goalMessage(snapshot: GoalSnapshot, crossed: readonly GoalTier[]): ServerMessage {
    return {
      type: 'goal',
      subs: snapshot.subs,
      index: snapshot.position.index,
      total: snapshot.position.total,
      from: snapshot.position.from,
      to: snapshot.position.to,
      label: snapshot.position.label,
      complete: snapshot.position.complete,
      crossed: crossed.map((tier) => ({ target: tier.target, label: tier.label })),
    };
  }

  function handleMessage(client: Client, raw: string): void {
    function reject(code: string, message: string): void {
      sendTo(client, { type: 'error', code, message });
      drop(client);
    }

    if (Buffer.byteLength(raw, 'utf8') > MAX_MESSAGE_BYTES) {
      scoped.warning('message WebSocket refusé : plafond dépassé', { maxMessageBytes: MAX_MESSAGE_BYTES });
      reject('message_too_large', 'Message trop volumineux.');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      reject('invalid_json', 'Message illisible.');
      return;
    }

    const validated = clientMessageSchema.safeParse(parsed);
    if (!validated.success) {
      reject('invalid_message', 'Message non conforme au protocole.');
      return;
    }

    switch (validated.data.type) {
      case 'ping':
        sendTo(client, { type: 'pong' });
        return;
      case 'subscribe':
        client.channels = new Set(validated.data.channels);
        return;
    }
  }

  function onHeartbeat(): void {
    for (const client of [...clients]) {
      if (client.awaitingPong) {
        scoped.debug('client muet terminé');
        drop(client);
        continue;
      }

      client.awaitingPong = true;
      try {
        client.socket.ping();
      } catch (error) {
        scoped.debug('client écarté après un échec de ping', { cause: error });
        drop(client);
      }
    }
  }

  return {
    start(): void {
      if (running) {
        return;
      }
      running = true;

      subscriptions.push(
        bus.on('counter:changed', (payload) => {
          if (payload.origin === 'tick') {
            const now = clock.monotonicMs();
            if (now - lastTickBroadcastAt < STATE_BROADCAST_INTERVAL_MS) {
              return;
            }
            lastTickBroadcastAt = now;
          }

          broadcast({
            type: 'counter',
            state: payload.state,
            origin: payload.origin,
            deltaMs: payload.deltaMs,
            reason: payload.reason,
          });
        }),
      );

      subscriptions.push(
        bus.on('goals:changed', (payload) => {
          broadcast(goalMessage(payload.snapshot, payload.crossed));
        }),
      );

      subscriptions.push(
        bus.on('supporters:changed', (feed) => {
          broadcast({ type: 'supporters', ...feed });
        }),
      );

      subscriptions.push(
        bus.on('twitch:status', (payload) => {
          broadcast(
            payload.detail === undefined
              ? { type: 'twitch:status', status: payload.status }
              : { type: 'twitch:status', status: payload.status, detail: payload.detail },
          );
        }),
      );

      subscriptions.push(
        bus.on('counter:event-applied', (payload) => {
          const base = {
            type: 'event',
            event: payload.event,
            rewardSeconds: payload.reward.seconds,
            applied: payload.reward.applied,
          } as const;

          const label = getConfig().rewards.chatCommand.overlayText;
          broadcast(
            payload.event.type === 'command' && label !== ''
              ? { ...base, label }
              : base,
          );
        }),
      );

      heartbeatId = timers.setInterval(onHeartbeat, HEARTBEAT_INTERVAL_MS);
    },

    stop(): void {
      if (!running) {
        return;
      }
      running = false;

      for (const unsubscribe of subscriptions.splice(0)) {
        unsubscribe();
      }

      if (heartbeatId !== null) {
        timers.clearInterval(heartbeatId);
        heartbeatId = null;
      }

      for (const client of [...clients]) {
        drop(client);
      }
    },

    accept(socket: HubSocket, context: HandshakeContext): void {
      if (!isAllowedWebSocketOrigin(context.origin)) {
        scoped.warning('connexion WebSocket refusée : origine non locale');
        socket.close(POLICY_VIOLATION, 'origine refusée');
        return;
      }

      const client: Client = {
        socket,
        channels: new Set(DEFAULT_CHANNELS),
        awaitingPong: false,
      };

      clients.add(client);

      socket.onMessage((data) => {
        handleMessage(client, data);
      });
      socket.onClose(() => {
        clients.delete(client);
      });
      socket.onPong(() => {
        client.awaitingPong = false;
      });

      sendTo(client, {
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        appVersion,
        port: getPort(),
        wsPort: getWsPort(),
        overlay: getConfig().overlay,
        goalOverlay: getConfig().goals.overlay,
        supportersOverlay: getConfig().supporters,
        happyHour: getConfig().rewards.happyHour,
        happyHourSchedule: getHappyHourSchedule(),
        freezeSchedule: getFreezeSchedule(),
      });

      sendTo(client, snapshotMessage());

      // La progression est envoyée d'emblée : une Browser Source qui vient de s'ouvrir ne doit pas
      // rester vide jusqu'au prochain abonnement.
      sendTo(client, goalMessage(getSnapshot().goal, []));
      sendTo(client, { type: 'supporters', ...getSnapshot().supporters });
    },

    clientCount(): number {
      return clients.size;
    },

    publishLog(record: LogRecord): void {
      broadcast({ type: 'log', record });
    },

    publishGoalPreview(tier: GoalTier): void {
      broadcast(goalMessage(getSnapshot().goal, [tier]));
    },

    publishConfig(): void {
      broadcast({
        type: 'config',
        overlay: getConfig().overlay,
        goalOverlay: getConfig().goals.overlay,
        supportersOverlay: getConfig().supporters,
        happyHour: getConfig().rewards.happyHour,
        happyHourSchedule: getHappyHourSchedule(),
        freezeSchedule: getFreezeSchedule(),
      });
    },
  };
}

export { CHANNELS };
