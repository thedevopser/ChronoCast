import type { GoalsConfig } from '../config/schema.js';
import type { CounterState } from '../counter/counter-state.js';
import type { EventHistoryService } from '../history/event-history-service.js';
import type { Logger } from '../logging/logger.js';
import { supportersFeed, type SupportersFeed } from '../summary/supporters-feed.js';
import type { Timers } from '../twitch/eventsub-client.js';
import type { AppEvents } from './app-events.js';
import type { EventBus } from './event-bus.js';
import type { Clock } from './ports.js';

// Un calcul relit l'historique depuis le démarrage : pendant une rafale de subs offerts, un seul
// toutes les secondes et demie suffit à la page, et épargne le disque.
export const SUPPORTERS_REFRESH_INTERVAL_MS = 1_500;

const EMPTY_FEED: SupportersFeed = { recent: [], top: [] };

export interface SupportersService {
  start(): Promise<void>;

  stop(): void;

  /** Le dernier résultat calculé : une vue de l'historique, jamais persistée. */
  current(): SupportersFeed;

  /** Demande un recalcul, regroupé avec ceux qui suivent de près. */
  refresh(): void;
}

export interface SupportersServiceOptions {
  readonly history: Pick<EventHistoryService, 'listSince'>;
  readonly getCounter: () => CounterState;
  readonly getGoals: () => GoalsConfig;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly bus: EventBus<AppEvents>;
  readonly logger: Logger;
}

export function createSupportersService(options: SupportersServiceOptions): SupportersService {
  const { history, getCounter, getGoals, clock, timers, bus } = options;
  const scoped = options.logger.child('supporters');

  let latest = EMPTY_FEED;
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let pendingTimer: number | null = null;
  let running = false;
  let requestedWhileRunning = false;

  async function compute(): Promise<void> {
    const counter = getCounter();
    const entries = counter.startedAt === null ? [] : await history.listSince(counter.startedAt);
    latest = supportersFeed({ entries, counter, now: clock.now(), goals: getGoals() });
    bus.emit('supporters:changed', latest);
  }

  async function run(): Promise<void> {
    pendingTimer = null;
    running = true;
    lastRunAt = clock.monotonicMs();

    try {
      await compute();
    } catch (error) {
      scoped.error('soutiens non recalculés', { cause: error });
    } finally {
      running = false;
    }

    if (requestedWhileRunning) {
      requestedWhileRunning = false;
      schedule();
    }
  }

  function schedule(): void {
    if (pendingTimer !== null) {
      return;
    }
    if (running) {
      requestedWhileRunning = true;
      return;
    }

    const wait = Math.max(0, lastRunAt + SUPPORTERS_REFRESH_INTERVAL_MS - clock.monotonicMs());
    pendingTimer = timers.setTimeout(() => {
      void run();
    }, wait);
  }

  return {
    async start(): Promise<void> {
      await run();
    },

    stop(): void {
      if (pendingTimer !== null) {
        timers.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      requestedWhileRunning = false;
    },

    current(): SupportersFeed {
      return latest;
    },

    refresh(): void {
      schedule();
    },
  };
}
