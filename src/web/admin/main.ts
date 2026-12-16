import { createApiClient, readCsrfToken, ApiError } from '../shared/api-client.js';
import { createCountdown, type SyncMode } from '../shared/countdown.js';
import {
  clearChildren,
  requireElement,
  setCssVariables,
  setText,
  MAX_TEXT_LENGTH,
} from '../shared/safe-dom.js';
import { goalProgressRatio } from '../shared/goal-progress.js';
import { formatRemaining, formatReward } from '../shared/time-format.js';
import {
  DEFAULT_CHANNELS,
  type CounterChangeOrigin,
  type CounterState,
  type DomainEventType,
  type ServerMessage,
} from '../shared/protocol.js';
import { createWsClient, type WsClientStatus, type WsSocket } from '../shared/ws-client.js';
import { readWebSocketPort, resolveWebSocketUrl } from '../shared/ws-url.js';

import {
  GOAL_LABEL_MAX_LENGTH,
  normalizeGoalTiers,
  goalThresholdLabel,
  parseGoalAdjustment,
  parseGoalSubs,
  type GoalTierInput,
} from './goal-tiers.js';
import {
  applyMessage,
  counterControls,
  createDashboardModel,
  EVENT_LABELS,
  formatGoalCount,
  goalModeView,
  type GoalBarMode,
  goalsResetNotice,
  type UpdateNoticeView,
  happyHourLabels,
  happyHourScheduleView,
  freezeScheduleView,
  isResetArmed,
  resetLabel,
  RESET_ARM_WINDOW_MS,
  COUNTER_RESET_ARM_WINDOW_MS,
  counterResetLabel,
  statusLabel,
  twitchLabel,
  type DashboardModel,
} from './dashboard-model.js';
import { inactiveGroups, mutedSelectors } from './field-dependencies.js';
import { fieldsOf, goalGroupsFor, groupOf, groupsOf } from './fields.js';
import {
  patchFrom,
  readAtPath,
  valuesFrom,
  type FieldError,
} from './form-binding.js';
import { nextOccurrence, resolveWindow } from './next-occurrence.js';
import { draftSubtree } from './overlay-draft.js';
import { copyLabel, copyReward } from './reward-copy.js';
import {
  APPEARANCE_TABS,
  APPEARANCE_TAB_LABELS,
  DEFAULT_APPEARANCE_TAB,
  tabFromValue,
  type AppearanceTabId,
} from './appearance-tabs.js';
import { previewScale } from './preview-stage.js';
import { PREVIEW_MESSAGE_TYPE } from '../overlay/preview.js';
import { describeEntry, filterHistory, paginate, type HistoryEntry } from './history-view.js';
import { describeSummary, discordSummary, type SubathonSummary } from './summary-view.js';
import {
  appendRecords,
  createLogBuffer,
  filterRecords,
  scopesOf,
  type LogBuffer,
  type LogRecord,
} from './log-view.js';
import {
  appendGroupAction,
  clearFieldErrors,
  readFieldValues,
  renderFieldGroups,
  setGroupsCollapsed,
  setMutedFields,
  showFieldErrors,
  writeFieldValues,
} from './render-fields.js';
import {
  ADMIN_VIEWS,
  FIELD_VIEWS,
  hashForView,
  viewFromHash,
  VIEW_LABELS,
  type AdminViewId,
  type FieldViewId,
} from './router.js';

// Chaque jeu réunit les barèmes d'une vue qui se recopient l'un dans l'autre, désignés par leur
// préfixe.
const REWARD_COPY_SETS: readonly { view: FieldViewId; cards: readonly string[] }[] = [
  { view: 'rewards', cards: ['rewards.sub.', 'rewards.resub.', 'rewards.gift.'] },
  {
    view: 'happy-hour',
    cards: [
      'rewards.happyHourRewards.sub.',
      'rewards.happyHourRewards.resub.',
      'rewards.happyHourRewards.gift.',
    ],
  },
  { view: 'goals', cards: ['goals.points.sub.', 'goals.points.resub.', 'goals.points.gift.'] },
  {
    view: 'goals',
    cards: ['goals.subWeights.sub.', 'goals.subWeights.resub.', 'goals.subWeights.gift.'],
  },
];

// L'état du Happy Hour s'affiche et se bascule à deux endroits : la carte du tableau de bord et la
// vue dédiée.
const HAPPY_HOUR_SURFACES = [
  {
    status: '#happy-hour-status',
    toggle: '#happy-hour-toggle',
    summary: '#happy-hour-schedule-summary',
  },
  { status: '#hh-view-status', toggle: '#hh-view-toggle', summary: '#hh-view-summary' },
] as const;

const LINK_CLASSES: Readonly<Record<WsClientStatus, string>> = {
  connecting: 'dot dot--warning',
  open: 'dot dot--ok',
  reconnecting: 'dot dot--warning',
  stopped: 'dot dot--danger',
};

const COUNTER_PILLS: Readonly<Record<CounterState['status'], string>> = {
  idle: 'pill',
  running: 'pill pill--ok',
  paused: 'pill pill--warning',
  finished: 'pill pill--danger',
};

interface TwitchDescription {
  readonly broadcasterLogin: string;
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly connected: boolean;
  readonly scopes: readonly string[];
  readonly missingScopes: readonly string[];
}

function createBrowserSocket(url: string): WsSocket {
  const native = new WebSocket(url);

  const port: WsSocket = {
    send: (data: string) => {
      native.send(data);
    },
    close: () => {
      native.close();
    },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };

  native.addEventListener('open', () => port.onopen?.());
  native.addEventListener('message', (event: MessageEvent<unknown>) => port.onmessage?.(event.data));
  native.addEventListener('close', () => port.onclose?.());
  native.addEventListener('error', () => port.onerror?.());

  return port;
}

function start(): void {
  const api = createApiClient({
    token: readCsrfToken(document),
    fetch: (input, init) => window.fetch(input, init),
  });

  const banner = requireElement(document, '#banner');
  const nav = requireElement(document, '#nav');
  const linkState = requireElement(document, '#link-state');
  const counterElement = requireElement(document, '#counter');
  const eventsList = requireElement(document, '#events');
  const eventsEmpty = requireElement(document, '#events-empty');

  const input = (selector: string): HTMLInputElement =>
    requireElement(document, selector) as HTMLInputElement;
  const button = (selector: string): HTMLButtonElement =>
    requireElement(document, selector) as HTMLButtonElement;

  const countdown = createCountdown();
  let model: DashboardModel = createDashboardModel();
  let painted: DashboardModel | null = null;
  let renderedCountdown = '';

  function showBanner(text: string, kind: string): void {
    setText(banner, text, 200);
    banner.className = `banner ${kind}`;
    banner.hidden = false;
  }

  function reportFailure(error: unknown): void {
    const message =
      error instanceof ApiError ? error.message : 'Une erreur inattendue est survenue.';
    showBanner(message, 'banner--error');
  }

  async function guarded(target: HTMLButtonElement, action: () => Promise<void>): Promise<void> {
    target.disabled = true;
    banner.hidden = true;
    try {
      await action();
    } catch (error: unknown) {
      reportFailure(error);
    } finally {
      target.disabled = false;
    }
  }

  function showView(view: AdminViewId): void {
    for (const candidate of ADMIN_VIEWS as readonly string[]) {
      requireElement(document, `#view-${candidate}`).hidden = candidate !== view;
    }

    for (const item of nav.querySelectorAll('a')) {
      const target = item.dataset['view'];
      if (target === view) {
        item.setAttribute('aria-current', 'page');
      } else {
        item.removeAttribute('aria-current');
      }
    }
  }

  function buildNav(): void {
    clearChildren(nav);

    for (const view of ADMIN_VIEWS) {
      const item = document.createElement('a');
      item.className = 'nav__item';
      item.href = hashForView(view);
      item.dataset['view'] = view;
      setText(item, VIEW_LABELS[view]);
      nav.append(item);
    }
  }

  function paintEvents(): void {
    clearChildren(eventsList);
    eventsEmpty.hidden = model.events.length > 0;

    for (const event of model.events) {
      const item = document.createElement('li');
      item.className = event.applied ? 'event' : 'event event--skipped';

      const type = document.createElement('span');
      type.className = 'event__type';
      setText(type, EVENT_LABELS[event.type]);

      const user = document.createElement('span');
      user.className = 'event__user';
      setText(user, event.userName);

      const reward = document.createElement('span');
      reward.className = 'event__reward';
      setText(reward, event.applied ? formatReward(event.rewardSeconds) : 'non crédité');

      item.append(type, user, reward);
      eventsList.append(item);
    }
  }

  function paint(): void {
    if (painted === model) {
      return;
    }

    const counter = model.counter;

    if (counter !== null) {
      const pill = requireElement(document, '#counter-status');
      setText(pill, statusLabel(counter.status));
      pill.className = COUNTER_PILLS[counter.status];

      setText(
        requireElement(document, '#counter-detail'),
        `Départ ${formatReward(Math.round(counter.initialMs / 1_000))} · ` +
          `ajouté ${formatReward(Math.round(counter.totalAddedMs / 1_000))}`,
        120,
      );

      const controls = counterControls(counter);
      button('#pause').disabled = !controls.canPause;
      button('#resume').disabled = !controls.canResume;
      button('#reset').disabled = !controls.canReset;
    }

    const twitchPill = requireElement(document, '#twitch-status');
    setText(twitchPill, twitchLabel(model.twitch.status));
    twitchPill.className =
      model.twitch.status === 'ready' || model.twitch.status === 'connected'
        ? 'pill pill--ok'
        : 'pill pill--warning';
    setText(requireElement(document, '#twitch-detail'), model.twitch.detail, 200);

    setText(requireElement(document, '#app-version'), model.appVersion, 32);

    const happyHour = happyHourLabels(model.happyHour);
    const schedule = happyHourScheduleView(model.happyHourSchedule, model.happyHour, Date.now());

    // Le même état se lit sur le tableau de bord et dans la vue Happy Hour.
    for (const prefix of HAPPY_HOUR_SURFACES) {
      const pill = requireElement(document, prefix.status);
      setText(pill, happyHour.state);
      pill.className = model.happyHour ? 'pill pill--ok' : 'pill';
      setText(button(prefix.toggle), happyHour.action);

      const summary = requireElement(document, prefix.summary);
      setText(summary, schedule.summary, 200);
      summary.hidden = schedule.summary === '';
    }

    requireElement(document, '#happy-hour-schedule-form').hidden = !schedule.canSchedule;
    requireElement(document, '#happy-hour-cancel-row').hidden = !schedule.canCancel;

    const freeze = freezeScheduleView(model.freezeSchedule, Date.now());
    const freezeSummary = requireElement(document, '#freeze-summary');
    setText(freezeSummary, freeze.summary, 200);
    freezeSummary.hidden = freeze.summary === '';
    requireElement(document, '#freeze-form').hidden = !freeze.canSchedule;
    requireElement(document, '#freeze-cancel-row').hidden = !freeze.canCancel;

    const reconnect = requireElement(document, '#twitch-reconnect-needed');
    reconnect.hidden = model.missingScopes.length === 0;
    setText(
      requireElement(document, '#twitch-reconnect-scopes'),
      model.missingScopes.join(', '),
      200,
    );

    paintGoal();
    paintGoalView();

    paintEvents();
    painted = model;
  }

  // Le libellé d'unité est un réglage et non un état diffusé : il se lit dans la configuration
  // chargée par le panneau, que chaque enregistrement recharge.
  function unitLabel(): string {
    const label = readAtPath(config, 'goals.unitLabel');
    return typeof label === 'string' ? label : '';
  }

  function paintGoal(): void {
    const goal = model.goal;
    const bar = requireElement(document, '#goal-bar');

    if (goal === null) {
      setText(requireElement(document, '#goal-subs'), '—');
      bar.hidden = true;
      return;
    }

    setText(requireElement(document, '#goal-subs'), formatGoalCount(goal.subs, unitLabel()), 80);

    // Sans palier, il n'y a pas de promesse à afficher : la barre n'aurait aucune borne.
    if (goal.total === 0) {
      setText(
        requireElement(document, '#goal-detail'),
        'Aucun palier configuré. Rendez-vous dans Objectifs.',
        200,
      );
      bar.hidden = true;
      return;
    }

    setText(
      requireElement(document, '#goal-detail'),
      goal.complete
        ? `${goal.label} — dernier palier franchi`
        : `${goal.label} — ${String(goal.subs)} / ${String(goal.to)}`,
      200,
    );

    bar.hidden = false;
    setCssVariables(bar, { '--cc-goal-progress': String(goalProgressRatio(goal)) });
  }

  // La vue Objectifs affiche la même progression que le tableau de bord, plus l'échelle entière et
  // ce qui en est franchi.
  function paintGoalView(): void {
    const goal = model.goal;
    const ladder = requireElement(document, '#goal-ladder');
    clearChildren(ladder);

    setText(
      requireElement(document, '#goal-progress-count'),
      goal === null ? '—' : formatGoalCount(goal.subs, unitLabel()),
      80,
    );

    const tiers = readGoalTiersFromConfig();
    setText(
      requireElement(document, '#goal-progress-detail'),
      tiers.length === 0
        ? 'Aucun palier : ajoutez-en un ci-dessous.'
        : goal === null
          ? ''
          : goal.complete
            ? 'Tous les paliers sont franchis.'
            : `Palier ${String(goal.index + 1)} sur ${String(goal.total)} : ${goal.label}.`,
      200,
    );

    let from = 0;
    for (const tier of [...tiers].sort((left, right) => left.target - right.target)) {
      const entry = document.createElement('li');
      const reached = goal !== null && goal.subs >= tier.target;
      entry.className = reached ? 'ladder__entry ladder__entry--reached' : 'ladder__entry';

      const range = document.createElement('span');
      range.className = 'ladder__range';
      setText(range, `${String(from)} → ${String(tier.target)}`);

      const label = document.createElement('span');
      setText(label, tier.label, GOAL_LABEL_MAX_LENGTH);

      entry.append(range, label);
      ladder.append(entry);
      from = tier.target;
    }
  }

  function syncModeOf(origin: CounterChangeOrigin): SyncMode {
    return origin === 'tick' ? 'tick' : 'authoritative';
  }

  function handle(message: ServerMessage): void {
    switch (message.type) {
      case 'state':
        countdown.sync(message.counter, performance.now(), 'authoritative');
        break;
      case 'counter':
        countdown.sync(message.state, performance.now(), syncModeOf(message.origin));
        break;

      case 'log':
        logs = appendRecords(logs, [message.record]);
        if (!logsPaused) {
          paintScopes();
          paintLogs();
          paintLogState();
        }
        break;

      // Le tableau de bord suit le Happy Hour et la progression par le modèle seul : recharger la
      // configuration effacerait une saisie en cours dans un éditeur resté ouvert.
      case 'config':
      case 'goal':
      case 'hello':
      case 'twitch:status':
      case 'event':
      case 'supporters':
      case 'pong':
      case 'error':
        break;
    }

    model = applyMessage(model, message);
    paint();
  }

  function render(): void {
    const text = formatRemaining(countdown.remainingAt(performance.now()), {
      showDays: true,
      hideEmptyHours: false,
    });

    if (text !== renderedCountdown) {
      setText(counterElement, text, MAX_TEXT_LENGTH);
      renderedCountdown = text;
    }

    window.requestAnimationFrame(render);
  }

  function adopt(state: CounterState | undefined): void {
    if (state !== undefined) {
      countdown.sync(state, performance.now(), 'authoritative');
      model = applyMessage(model, { type: 'counter', state, origin: 'manual', deltaMs: 0, reason: '' });
      paint();
    }
  }

  let goalResetArmedAt: number | null = null;

  const goalResetButton = button('#goal-reset');

  function paintGoalReset(): void {
    setText(goalResetButton, resetLabel(isResetArmed(goalResetArmedAt, Date.now())));
    goalResetButton.className = isResetArmed(goalResetArmedAt, Date.now())
      ? 'button button--danger button--armed'
      : 'button button--danger';
  }

  goalResetButton.addEventListener('click', () => {
    // Deux temps : la progression s'efface sans retour possible, et le bouton voisine avec ceux du
    // compteur. Le premier clic arme, le second exécute.
    if (!isResetArmed(goalResetArmedAt, Date.now())) {
      goalResetArmedAt = Date.now();
      paintGoalReset();
      window.setTimeout(paintGoalReset, RESET_ARM_WINDOW_MS + 100);
      return;
    }

    goalResetArmedAt = null;
    paintGoalReset();
    void guarded(goalResetButton, async () => {
      await api.post('/api/goals/reset');
      showBanner('Progression des objectifs remise à zéro.', 'banner--success');
    });
  });

  paintGoalReset();

  // Le mode se lit dans la configuration chargée par le panneau, comme le libellé d'unité.
  function goalMode(): GoalBarMode {
    return readAtPath(config, 'goals.mode') === 'subs' ? 'subs' : 'points';
  }

  let goalModeArmedAt: number | null = null;
  const goalModeSwitch = button('#goal-mode-switch');

  function paintGoalMode(): void {
    const mode = goalMode();
    const armed = isResetArmed(goalModeArmedAt, Date.now());
    const view = goalModeView(mode, armed);

    setText(requireElement(document, '#goal-mode-title'), view.title);
    setText(requireElement(document, '#goal-mode-description'), view.description, 240);
    setText(goalModeSwitch, view.action);
    goalModeSwitch.className = armed ? 'button button--danger button--armed' : 'button';

    const shown = new Set(goalGroupsFor(mode));
    for (const group of containerOf('goals').querySelectorAll<HTMLElement>('.group')) {
      group.hidden = !shown.has(group.dataset['group'] ?? '');
    }
  }

  goalModeSwitch.addEventListener('click', () => {
    // Deux temps, comme la remise à zéro : changer de mode efface le compte en cours.
    if (!isResetArmed(goalModeArmedAt, Date.now())) {
      goalModeArmedAt = Date.now();
      paintGoalMode();
      window.setTimeout(paintGoalMode, RESET_ARM_WINDOW_MS + 100);
      return;
    }

    const target: GoalBarMode = goalMode() === 'points' ? 'subs' : 'points';
    goalModeArmedAt = null;
    void guarded(goalModeSwitch, async () => {
      await api.post('/api/goals/mode', { mode: target });
      await refreshConfig();
      showBanner('La barre a changé de mode : son compte est reparti de zéro.', 'banner--success');
    });
  });

  const saveGoalSubs = button('#save-goal-subs');
  saveGoalSubs.addEventListener('click', () => {
    void guarded(saveGoalSubs, async () => {
      const parsed = parseGoalSubs(input('#goal-subs-input').value);
      if ('error' in parsed) {
        showBanner(parsed.error, 'banner--error');
        return;
      }

      // Rien à peindre ici : le service annonce le nouveau compte sur le bus, et la barre comme
      // l'échelle se rafraîchissent par le WebSocket.
      await api.post('/api/goals/subs', { subs: parsed.subs });
      showBanner('Compte des objectifs enregistré.', 'banner--success');
    });
  });

  for (const [selector, path] of [
    ['#goal-add', '/api/goals/add'],
    ['#goal-remove', '/api/goals/remove'],
  ] as const) {
    const control = button(selector);
    control.addEventListener('click', () => {
      void guarded(control, async () => {
        const parsed = parseGoalAdjustment(input('#goal-adjust-amount').value);
        if ('error' in parsed) {
          showBanner(parsed.error, 'banner--error');
          return;
        }

        await api.post(path, { amount: parsed.amount });
      });
    });
  }

  let counterResetArmedAt: number | null = null;

  const counterResetButton = button('#reset');
  const resetReminder = requireElement(document, '#reset-reminder');

  function paintCounterReset(): void {
    const armed = isResetArmed(counterResetArmedAt, Date.now(), COUNTER_RESET_ARM_WINDOW_MS);
    setText(counterResetButton, counterResetLabel(armed));
    counterResetButton.className = armed
      ? 'button button--danger button--armed'
      : 'button button--danger';
    resetReminder.hidden = !armed;
  }

  counterResetButton.addEventListener('click', () => {
    // Deux temps : la remise à zéro efface aussi le bilan du subathon, que le rappel propose de
    // copier avant de confirmer.
    if (!isResetArmed(counterResetArmedAt, Date.now(), COUNTER_RESET_ARM_WINDOW_MS)) {
      counterResetArmedAt = Date.now();
      paintCounterReset();
      window.setTimeout(paintCounterReset, COUNTER_RESET_ARM_WINDOW_MS + 100);
      return;
    }

    counterResetArmedAt = null;
    paintCounterReset();
    void guarded(counterResetButton, async () => {
      const result = await api.post<{ counter: CounterState }>('/api/counter/reset');
      adopt(result?.counter);
    });
  });

  paintCounterReset();

  const resetCopySummary = button('#reset-copy-summary');
  resetCopySummary.addEventListener('click', () => {
    void guarded(resetCopySummary, async () => {
      await refreshSummary();
      await copySummary();
    });
  });

  for (const [selector, path] of [
    ['#pause', '/api/counter/pause'],
    ['#resume', '/api/counter/resume'],
  ] as const) {
    const control = button(selector);
    control.addEventListener('click', () => {
      void guarded(control, async () => {
        const result = await api.post<{ counter: CounterState }>(path);
        adopt(result?.counter);
      });
    });
  }

  // Le message « config » diffusé en retour repeint la carte : aucune mise à jour optimiste.
  for (const surface of HAPPY_HOUR_SURFACES) {
    const happyHourToggle = button(surface.toggle);
    happyHourToggle.addEventListener('click', () => {
      void guarded(happyHourToggle, async () => {
        await api.patch('/api/config', { config: { rewards: { happyHour: !model.happyHour } } });
      });
    });
  }

  // L'affichage de la plage vient du WebSocket et non de la réponse : deux panneaux ouverts
  // montrent ainsi la même chose. Un refus s'écrit à côté des champs, saisie intacte.
  const scheduleError = requireElement(document, '#happy-hour-schedule-error');

  async function submitSchedule(action: () => Promise<unknown>): Promise<void> {
    setText(scheduleError, '');
    try {
      await action();
    } catch (error: unknown) {
      setText(
        scheduleError,
        error instanceof ApiError ? error.message : 'Une erreur inattendue est survenue.',
        200,
      );
    }
  }

  const scheduleButton = button('#happy-hour-schedule');
  scheduleButton.addEventListener('click', () => {
    const start = (requireElement(document, '#happy-hour-start') as HTMLInputElement).value;
    const end = (requireElement(document, '#happy-hour-end') as HTMLInputElement).value;
    const window_ = resolveWindow(start, end, Date.now());

    if (window_ === null) {
      setText(scheduleError, 'Saisissez une heure de début et une heure de fin.');
      return;
    }

    void guarded(scheduleButton, () =>
      submitSchedule(() => api.put('/api/happy-hour/schedule', window_)),
    );
  });

  const cancelButton = button('#happy-hour-cancel');
  cancelButton.addEventListener('click', () => {
    void guarded(cancelButton, () => submitSchedule(() => api.delete('/api/happy-hour/schedule')));
  });

  // Comme pour le Happy Hour, l'affichage de la plage vient du WebSocket, et un refus s'écrit à
  // côté des champs.
  const freezeError = requireElement(document, '#freeze-error');

  async function submitFreeze(action: () => Promise<unknown>): Promise<void> {
    setText(freezeError, '');
    try {
      await action();
    } catch (error: unknown) {
      setText(
        freezeError,
        error instanceof ApiError ? error.message : 'Une erreur inattendue est survenue.',
        200,
      );
    }
  }

  const freezeButton = button('#freeze-schedule');
  freezeButton.addEventListener('click', () => {
    const window_ = resolveWindow(input('#freeze-start').value, input('#freeze-end').value, Date.now());
    if (window_ === null) {
      setText(freezeError, 'Saisissez une heure de gel et une heure de reprise.');
      return;
    }

    void guarded(freezeButton, () =>
      submitFreeze(() => api.put('/api/counter/freeze', { mode: 'freeze', ...window_ })),
    );
  });

  const resumeButton = button('#freeze-resume');
  resumeButton.addEventListener('click', () => {
    const endAt = nextOccurrence(input('#freeze-resume-at').value, Date.now());
    if (endAt === null) {
      setText(freezeError, 'Saisissez l’heure de reprise.');
      return;
    }

    void guarded(resumeButton, () =>
      submitFreeze(() => api.put('/api/counter/freeze', { mode: 'resume', endAt })),
    );
  });

  const freezeCancelButton = button('#freeze-cancel');
  freezeCancelButton.addEventListener('click', () => {
    void guarded(freezeCancelButton, () =>
      submitFreeze(() => api.delete('/api/counter/freeze')),
    );
  });

  for (const [selector, path, fallback] of [
    ['#add-time', '/api/counter/add', 'ajout manuel'],
    ['#remove-time', '/api/counter/remove', 'retrait manuel'],
  ] as const) {
    const control = button(selector);
    control.addEventListener('click', () => {
      void guarded(control, async () => {
        const reason = input('#adjust-reason').value.trim();
        const result = await api.post<{ counter: CounterState }>(path, {
          seconds: Number(input('#adjust-seconds').value),
          reason: reason === '' ? fallback : reason,
        });
        adopt(result?.counter);
      });
    });
  }

  const saveInitial = button('#save-initial');
  saveInitial.addEventListener('click', () => {
    void guarded(saveInitial, async () => {
      const hours = Number(input('#initial-hours').value);
      const result = await api.post<{ counter: CounterState }>('/api/counter/initial', {
        seconds: Math.round(hours * 3_600),
      });
      adopt(result?.counter);
    });
  });

  for (const control of document.querySelectorAll('[data-test-event]')) {
    const target = control as HTMLButtonElement;
    target.addEventListener('click', () => {
      void guarded(target, async () => {
        await api.post('/api/overlay/test', { type: target.dataset['testEvent'] as DomainEventType });
      });
    });
  }

  for (const control of document.querySelectorAll('[data-copy]')) {
    control.addEventListener('click', () => {
      const sourceId = control.getAttribute('data-copy');
      if (sourceId === null) {
        return;
      }
      const text = requireElement(document, `#${sourceId}`).textContent;
      void navigator.clipboard.writeText(text).then(
        () => {
          showBanner('Adresse copiée.', 'banner--success');
        },
        () => {
          showBanner('Copie impossible : sélectionnez le texte à la main.', 'banner--error');
        },
      );
    });
  }

  let config: unknown = {};

  const containerOf = (view: FieldViewId): HTMLElement =>
    requireElement(document, `#fields-${view}`);

  const goalTiersList = requireElement(document, '#goal-tiers');

  function appendGoalRow(target: string, label: string): void {
    const row = document.createElement('li');
    row.className = 'tier';

    const makeField = (
      caption: string,
      value: string,
      role: string,
      kind: 'number' | 'text',
    ): HTMLElement => {
      const wrapper = document.createElement('label');
      wrapper.className = 'field field--compact';

      const title = document.createElement('span');
      title.className = 'field__label';
      setText(title, caption);

      const input = document.createElement('input');
      input.className = 'field__input';
      input.type = kind;
      if (kind === 'number') {
        input.min = '1';
        input.step = '1';
      } else {
        input.maxLength = GOAL_LABEL_MAX_LENGTH;
      }
      input.value = value;
      input.dataset['goal'] = role;

      wrapper.append(title, input);
      return wrapper;
    };

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button button--danger';
    setText(remove, 'Retirer');
    remove.addEventListener('click', () => {
      row.remove();
    });

    row.append(
      makeField(goalThresholdLabel(unitLabel()), target, 'target', 'number'),
      makeField('Promesse', label, 'label', 'text'),
      remove,
    );
    goalTiersList.append(row);
  }

  function readGoalRows(): GoalTierInput[] {
    return [...goalTiersList.querySelectorAll('.tier')].map((row) => ({
      target: row.querySelector<HTMLInputElement>('[data-goal="target"]')?.value ?? '',
      label: row.querySelector<HTMLInputElement>('[data-goal="label"]')?.value ?? '',
    }));
  }

  function renderGoalTiers(tiers: readonly { target: number; label: string }[]): void {
    clearChildren(goalTiersList);
    for (const tier of tiers) {
      appendGoalRow(String(tier.target), tier.label);
    }
  }

  requireElement(document, '#add-goal-tier').addEventListener('click', () => {
    appendGoalRow('', '');
  });

  /**
   * Un onglet d'apparence : ses champs, son iframe, et le brouillon qu'il pousse dedans.
   *
   * Les deux pages servies à OBS partagent tout le mécanisme ; seuls changent le sous-arbre visé
   * et le nom sous lequel il voyage dans le message d'aperçu.
   */
  interface AppearancePanel {
    readonly stage: HTMLElement;
    readonly frame: HTMLIFrameElement;
    readonly page: string;
    readonly prefix: string;
    readonly payloadKey: string;
    loaded: boolean;
  }

  const PANELS: Readonly<Record<AppearanceTabId, AppearancePanel>> = {
    appearance: {
      stage: requireElement(document, '#preview-stage'),
      frame: requireElement(document, '#overlay-preview') as HTMLIFrameElement,
      page: '/overlay',
      prefix: 'overlay.',
      payloadKey: 'overlay',
      loaded: false,
    },
    'goal-appearance': {
      stage: requireElement(document, '#goal-preview-stage'),
      frame: requireElement(document, '#goal-preview') as HTMLIFrameElement,
      page: '/goal',
      prefix: 'goals.overlay.',
      payloadKey: 'goalOverlay',
      loaded: false,
    },
    'supporters-appearance': {
      stage: requireElement(document, '#supporters-preview-stage'),
      frame: requireElement(document, '#supporters-preview') as HTMLIFrameElement,
      page: '/supporters',
      prefix: 'supporters.',
      payloadKey: 'supportersOverlay',
      loaded: false,
    },
  };

  function fitStage(panel: AppearancePanel): void {
    setCssVariables(panel.stage, {
      '--cc-preview-scale': String(previewScale(panel.stage.clientWidth)),
    });
  }

  // L'aperçu reçoit le brouillon ; la page ouverte dans OBS ne bouge qu'à l'enregistrement.
  function pushPreviewConfig(tab: AppearanceTabId): void {
    const panel = PANELS[tab];
    const fields = fieldsOf(tab);
    const draft = draftSubtree(
      panel.prefix,
      fields,
      readFieldValues(containerOf(tab), fields),
      config,
    );

    if (draft !== null) {
      panel.frame.contentWindow?.postMessage(
        { type: PREVIEW_MESSAGE_TYPE, kind: 'config', [panel.payloadKey]: draft },
        window.location.origin,
      );
    }
  }

  function refreshAppearanceState(tab: AppearanceTabId): void {
    const fields = fieldsOf(tab);
    const container = containerOf(tab);

    setMutedFields(container, fields, mutedSelectors(fields, readFieldValues(container, fields)));
    pushPreviewConfig(tab);
  }

  for (const tab of APPEARANCE_TABS) {
    const panel = PANELS[tab];

    new ResizeObserver(() => {
      fitStage(panel);
    }).observe(panel.stage);
    fitStage(panel);

    panel.frame.addEventListener('load', () => {
      pushPreviewConfig(tab);
    });

    let pending: number | null = null;
    containerOf(tab).addEventListener('input', () => {
      if (pending !== null) {
        return;
      }
      pending = window.requestAnimationFrame(() => {
        pending = null;
        refreshAppearanceState(tab);
      });
    });
  }

  // La bulle de démonstration du compteur reste un message local : aucune route ne sait injecter
  // une bulle sans créditer de temps.
  requireElement(document, '#preview-demo').addEventListener('click', () => {
    PANELS.appearance.frame.contentWindow?.postMessage(
      { type: PREVIEW_MESSAGE_TYPE, kind: 'demo' },
      window.location.origin,
    );
  });

  // L'annonce d'essai, elle, passe par le serveur : l'aperçu est une vraie page /goal connectée au
  // WebSocket, si bien qu'elle joue ici et dans OBS du même geste.
  const goalDemo = button('#goal-preview-demo');
  goalDemo.addEventListener('click', () => {
    void guarded(goalDemo, async () => {
      await api.post('/api/goals/preview', {});
    });
  });

  const tabList = requireElement(document, '#appearance-tabs');
  let activeTab: AppearanceTabId = DEFAULT_APPEARANCE_TAB;

  function showAppearanceTab(tab: AppearanceTabId): void {
    activeTab = tab;

    for (const candidate of APPEARANCE_TABS) {
      requireElement(document, `#panel-${candidate}`).hidden = candidate !== tab;
    }

    for (const control of tabList.querySelectorAll('button')) {
      control.setAttribute('aria-selected', String(control.dataset['tab'] === tab));
    }

    // L'iframe ne se charge qu'à la première visite : deux pages ouvertes d'emblée pour une seule
    // regardée coûteraient deux connexions WebSocket pour rien.
    const panel = PANELS[tab];
    if (!panel.loaded) {
      panel.loaded = true;
      panel.frame.src = panel.page;
    }

    fitStage(panel);
  }

  function buildAppearanceTabs(): void {
    clearChildren(tabList);

    for (const tab of APPEARANCE_TABS) {
      const control = document.createElement('button');
      control.className = 'tab';
      control.type = 'button';
      control.setAttribute('role', 'tab');
      control.dataset['tab'] = tab;
      setText(control, APPEARANCE_TAB_LABELS[tab]);
      control.addEventListener('click', () => {
        showAppearanceTab(tabFromValue(tab));
      });
      tabList.append(control);
    }

    showAppearanceTab(activeTab);
  }

  function copyRewardCard(
    view: FieldViewId,
    sourcePrefix: string,
    targetPrefixes: readonly string[],
  ): void {
    const fields = fieldsOf(view);
    const container = containerOf(view);
    const sourceFields = fields.filter((field) => field.path.startsWith(sourcePrefix));

    clearFieldErrors(container, sourceFields);
    const outcome = copyReward(fields, readFieldValues(container, fields), sourcePrefix, targetPrefixes);

    if (!outcome.ok) {
      showFieldErrors(container, outcome.errors);
      return;
    }

    const targetFields = fields.filter((field) => Object.hasOwn(outcome.values, field.selector));
    clearFieldErrors(container, targetFields);
    writeFieldValues(container, targetFields, outcome.values);
  }

  function buildRewardCopyActions(): void {
    for (const { view, cards } of REWARD_COPY_SETS) {
      const fields = fieldsOf(view);

      for (const sourcePrefix of cards) {
        const anchor = fields.find((field) => field.path.startsWith(sourcePrefix));
        if (anchor === undefined) {
          continue;
        }

        const targetPrefixes = cards.filter((prefix) => prefix !== sourcePrefix);
        const label = copyLabel(targetPrefixes.map((prefix) => groupOf(prefix)));

        appendGroupAction(document, containerOf(view), anchor.selector, label, () => {
          copyRewardCard(view, sourcePrefix, targetPrefixes);
        });
      }
    }
  }

  function paintFields(): void {
    for (const view of FIELD_VIEWS) {
      const fields = fieldsOf(view);
      writeFieldValues(containerOf(view), fields, valuesFrom(fields, config));
      clearFieldErrors(containerOf(view), fields);
    }

    // Le repli ne se décide qu'ici : le recalculer à la frappe refermerait sous les doigts un
    // groupe que l'utilisateur vient d'ouvrir.
    for (const tab of APPEARANCE_TABS) {
      const fields = fieldsOf(tab);
      const container = containerOf(tab);
      setGroupsCollapsed(container, inactiveGroups(fields, readFieldValues(container, fields)));
      refreshAppearanceState(tab);
    }

    renderGoalTiers(readGoalTiersFromConfig());
    paintGoal();
    paintGoalView();
    paintGoalMode();
  }

  async function refreshConfig(): Promise<void> {
    const payload = await api.get<{ config: unknown }>('/api/config');
    config = payload.config;
    paintFields();
  }

  async function saveView(view: FieldViewId, extra?: Record<string, unknown>): Promise<void> {
    const fields = fieldsOf(view);
    const container = containerOf(view);

    clearFieldErrors(container, fields);
    const { patch, errors } = patchFrom(fields, readFieldValues(container, fields), config);

    const allErrors: FieldError[] = [...errors];
    const tierMessages: string[] = [];

    if (view === 'goals') {
      const { tiers, errors: goalErrors } = normalizeGoalTiers(readGoalRows());
      if (goalErrors.length > 0) {
        tierMessages.push(...goalErrors);
      } else if (JSON.stringify(tiers) !== JSON.stringify(readGoalTiersFromConfig())) {
        patch['goals'] = { ...(patch['goals'] as object | undefined), tiers };
      }
    }

    if (allErrors.length > 0 || tierMessages.length > 0) {
      showFieldErrors(container, allErrors);
      const first = allErrors[0]?.message ?? tierMessages[0] ?? '';
      showBanner(`Rien n’a été enregistré. ${first}`, 'banner--error');
      return;
    }

    if (Object.keys(patch).length === 0 && extra === undefined) {
      showBanner('Aucune modification à enregistrer.', 'banner--success');
      return;
    }

    await api.patch('/api/config', { ...(Object.keys(patch).length > 0 ? { config: patch } : {}), ...extra });
    await refreshConfig();
    showBanner('Modifications enregistrées.', 'banner--success');
  }

  function readGoalTiersFromConfig(): readonly { target: number; label: string }[] {
    return (
      (config as { goals?: { tiers?: { target: number; label: string }[] } }).goals?.tiers ?? []
    );
  }

  // Dérivé des vues à formulaire, et non d'une liste tenue à la main : c'est une telle liste qui a
  // laissé le bouton de l'onglet « Barre d'objectif » sans effet. Twitch a son propre gestionnaire,
  // qui joint le secret client.
  for (const view of FIELD_VIEWS.filter((candidate) => candidate !== 'twitch')) {
    const control = button(`#save-${view}`);
    control.addEventListener('click', () => {
      void guarded(control, () => saveView(view));
    });
  }

  async function refreshTwitch(): Promise<void> {
    const status = await api.get<TwitchDescription>('/api/twitch/status');

    setText(requireElement(document, '#twitch-login'), status.broadcasterLogin || '—');

    const connection = requireElement(document, '#twitch-connection');
    setText(connection, status.connected ? 'Connecté' : 'Non connecté');
    connection.className = status.connected ? 'pill pill--ok' : 'pill pill--warning';

    const secret = requireElement(document, '#twitch-secret');
    setText(secret, status.hasClientSecret ? 'Secret enregistré' : 'Aucun secret');
    secret.className = status.hasClientSecret ? 'pill pill--ok' : 'pill pill--warning';

    setText(
      requireElement(document, '#twitch-scopes'),
      status.missingScopes.length === 0
        ? 'Toutes les autorisations nécessaires ont été accordées.'
        : 'Autorisations manquantes : le compteur fonctionne, mais ces sources ne créditeront rien.',
      200,
    );

    const missing = requireElement(document, '#twitch-missing-scopes');
    clearChildren(missing);
    for (const scope of status.missingScopes) {
      const item = document.createElement('li');
      setText(item, scope);
      missing.append(item);
    }
  }

  async function refreshSubscriptions(): Promise<void> {
    const { subscriptions } = await api.get<{
      subscriptions: readonly { id: string; type: string; status: string }[];
    }>('/api/twitch/subscriptions');

    const list = requireElement(document, '#twitch-subscriptions');
    clearChildren(list);
    requireElement(document, '#twitch-subscriptions-empty').hidden = subscriptions.length > 0;

    for (const subscription of subscriptions) {
      const item = document.createElement('li');
      setText(item, `${subscription.type} — ${subscription.status}`, 120);
      list.append(item);
    }
  }

  const saveTwitch = button('#save-twitch');
  saveTwitch.addEventListener('click', () => {
    void guarded(saveTwitch, async () => {
      const secretField = input('#twitch-client-secret');
      const secret = secretField.value;

      await saveView('twitch', secret === '' ? undefined : { clientSecret: secret });
      secretField.value = '';
      await refreshTwitch();
    });
  });

  const reconnect = button('#twitch-reconnect');
  reconnect.addEventListener('click', () => {
    void guarded(reconnect, async () => {
      const result = await api.post<{ authorizationUrl: string }>('/api/twitch/connect');
      if (result !== null) {
        window.location.assign(result.authorizationUrl);
      }
    });
  });

  const revoke = button('#twitch-revoke');
  revoke.addEventListener('click', () => {
    void guarded(revoke, async () => {
      await api.post('/api/twitch/revoke');
      await refreshTwitch();
      await refreshSubscriptions();
      showBanner('Accès révoqué.', 'banner--success');
    });
  });

  const refreshSubs = button('#twitch-refresh');
  refreshSubs.addEventListener('click', () => {
    void guarded(refreshSubs, refreshSubscriptions);
  });

  const startupSettings = button('#open-startup-settings');
  startupSettings.addEventListener('click', () => {
    void guarded(startupSettings, async () => {
      await api.post('/api/system/startup-settings');
    });
  });

  const HISTORY_PAGE_SIZE = 25;

  let historyEntries: readonly HistoryEntry[] = [];

  const formatClockTime = (timestamp: number): string =>
    new Date(timestamp).toLocaleTimeString('fr-FR');
  let historyPage = 0;

  const historyList = requireElement(document, '#history-list');

  function paintHistory(): void {
    const applied = input('#history-applied').value;
    const filtered = filterHistory(historyEntries, {
      type: input('#history-type').value,
      ...(applied === '' ? {} : { applied: applied === 'yes' }),
      search: input('#history-search').value,
    });

    const page = paginate(filtered, historyPage, HISTORY_PAGE_SIZE);
    historyPage = page.page;

    clearChildren(historyList);
    requireElement(document, '#history-empty').hidden = filtered.length > 0;
    setText(
      requireElement(document, '#history-page'),
      `Page ${String(page.page + 1)} sur ${String(page.pageCount)} — ${String(filtered.length)} entrée(s)`,
      80,
    );
    button('#history-prev').disabled = page.page === 0;
    button('#history-next').disabled = page.page >= page.pageCount - 1;

    for (const item of page.items) {
      const described = describeEntry(item, formatClockTime);

      const row = document.createElement('li');
      row.className = [
        'record',
        ...(described.skipped ? ['record--skipped'] : []),
        ...(described.manual ? ['record--manual'] : []),
      ].join(' ');

      const time = document.createElement('span');
      time.className = 'record__time';
      setText(time, formatClockTime(described.at), 20);

      const type = document.createElement('span');
      type.className = 'record__scope';
      setText(type, described.scope);

      const main = document.createElement('span');
      main.className = 'record__main';

      const title = document.createElement('span');
      title.className = 'record__title';
      setText(title, described.title);

      const detail = document.createElement('span');
      detail.className = 'record__detail';
      setText(detail, described.detail, 200);

      main.append(title, detail);

      const reward = document.createElement('span');
      reward.className = 'record__reward';
      setText(reward, described.outcome);

      row.append(time, type, main, reward);
      historyList.append(row);
    }
  }

  async function refreshHistory(): Promise<void> {
    const limit = input('#history-limit').value;
    const payload = await api.get<{ entries: readonly HistoryEntry[] }>(
      `/api/history?limit=${encodeURIComponent(limit)}`,
    );
    historyEntries = payload.entries;
    paintHistory();
  }

  for (const selector of ['#history-type', '#history-applied', '#history-search']) {
    requireElement(document, selector).addEventListener('input', () => {
      historyPage = 0;
      paintHistory();
    });
  }

  requireElement(document, '#history-limit').addEventListener('change', () => {
    historyPage = 0;
    void guarded(button('#history-refresh'), refreshHistory);
  });

  button('#history-prev').addEventListener('click', () => {
    historyPage -= 1;
    paintHistory();
  });

  button('#history-next').addEventListener('click', () => {
    historyPage += 1;
    paintHistory();
  });

  const historyRefresh = button('#history-refresh');
  historyRefresh.addEventListener('click', () => {
    void guarded(historyRefresh, refreshHistory);
  });

  let summary: SubathonSummary | null = null;

  const summaryCopy = button('#summary-copy');
  const summaryRefresh = button('#summary-refresh');
  const summaryContributors = requireElement(document, '#summary-contributors');

  function formatStartDateTime(timestamp: number): string {
    const date = new Date(timestamp);
    const day = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return `le ${day} à ${time}`;
  }

  function paintSummary(): void {
    if (summary === null) {
      return;
    }

    const described = describeSummary(summary, {
      formatDateTime: formatStartDateTime,
      unitLabel: unitLabel(),
    });

    setText(requireElement(document, '#summary-started'), described.started, 200);
    setText(requireElement(document, '#summary-supports'), described.supports, 300);
    setText(requireElement(document, '#summary-credited'), described.credited, 200);
    setText(requireElement(document, '#summary-credited-by-type'), described.creditedByType, 300);
    setText(requireElement(document, '#summary-manual'), described.manual, 200);

    clearChildren(summaryContributors);
    for (const contributor of described.contributors) {
      const row = document.createElement('li');
      row.className = 'ranking__item';

      const name = document.createElement('span');
      setText(name, contributor.name);

      const points = document.createElement('span');
      points.className = 'ranking__points';
      setText(points, contributor.points);

      row.append(name, points);
      summaryContributors.append(row);
    }

    requireElement(document, '#summary-contributors-empty').hidden =
      described.contributors.length > 0;
    summaryCopy.disabled = !described.active;
  }

  async function refreshSummary(): Promise<void> {
    const payload = await api.get<{ summary: SubathonSummary }>('/api/summary');
    summary = payload.summary;
    paintSummary();
  }

  summaryRefresh.addEventListener('click', () => {
    void guarded(summaryRefresh, refreshSummary);
  });

  async function copySummary(): Promise<void> {
    if (summary === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(discordSummary(summary, unitLabel()));
      showBanner('Résumé copié : collez-le sur Discord.', 'banner--success');
    } catch {
      showBanner('Copie impossible : réessayez depuis la vue Bilan.', 'banner--error');
    }
  }

  summaryCopy.addEventListener('click', () => {
    void copySummary();
  });

  let logs: LogBuffer = createLogBuffer();
  let logsPaused = false;

  const logsList = requireElement(document, '#logs-list');
  const logsScope = requireElement(document, '#logs-scope') as HTMLSelectElement;

  function logClassOf(level: string): string {
    if (level === 'error') {
      return 'record record--error';
    }
    return level === 'warning' ? 'record record--warning' : 'record';
  }

  function paintScopes(): void {
    const chosen = logsScope.value;
    const scopes = scopesOf(logs.records);

    clearChildren(logsScope);
    const all = document.createElement('option');
    all.value = '';
    setText(all, 'Toutes');
    logsScope.append(all);

    for (const scope of scopes) {
      const option = document.createElement('option');
      option.value = scope;
      setText(option, scope, 80);
      logsScope.append(option);
    }

    logsScope.value = scopes.includes(chosen) ? chosen : '';
  }

  function paintLogs(): void {
    const filtered = filterRecords(logs.records, {
      level: input('#logs-level').value,
      scope: logsScope.value,
      search: input('#logs-search').value,
    });

    clearChildren(logsList);
    requireElement(document, '#logs-empty').hidden = filtered.length > 0;

    for (const item of filtered) {
      const row = document.createElement('li');
      row.className = logClassOf(item.level);

      const time = document.createElement('span');
      time.className = 'record__time';
      setText(time, new Date(item.timestamp).toLocaleTimeString('fr-FR'), 20);

      const scope = document.createElement('span');
      scope.className = 'record__scope';
      setText(scope, item.scope, 40);

      const main = document.createElement('span');
      main.className = 'record__main';

      const title = document.createElement('span');
      title.className = 'record__title';
      setText(title, item.message, 500);
      main.append(title);

      if (item.context !== undefined) {
        const context = document.createElement('pre');
        context.className = 'record__context';
        setText(context, JSON.stringify(item.context, null, 2), 2_000);
        main.append(context);
      }

      row.append(time, scope, main);
      logsList.append(row);
    }
  }

  function paintLogState(): void {
    setText(
      requireElement(document, '#logs-state'),
      logsPaused
        ? 'Affichage figé. Les enregistrements continuent d’arriver et seront montrés à la reprise.'
        : `${String(logs.records.length)} enregistrement(s) en mémoire.`,
      160,
    );
    setText(button('#logs-pause'), logsPaused ? 'Reprendre' : 'Mettre en pause');
  }

  async function refreshLogs(): Promise<void> {
    const payload = await api.get<{ records: readonly LogRecord[] }>('/api/logs?limit=1000');
    logs = appendRecords(createLogBuffer(), payload.records);
    paintScopes();
    paintLogs();
    paintLogState();
  }

  for (const selector of ['#logs-level', '#logs-scope', '#logs-search']) {
    requireElement(document, selector).addEventListener('input', () => {
      paintLogs();
    });
  }

  const logsPause = button('#logs-pause');
  logsPause.addEventListener('click', () => {
    logsPaused = !logsPaused;
    if (!logsPaused) {
      paintScopes();
      paintLogs();
    }
    paintLogState();
  });

  const logsRefresh = button('#logs-refresh');
  logsRefresh.addEventListener('click', () => {
    void guarded(logsRefresh, refreshLogs);
  });

  const logsCopy = button('#logs-copy');
  logsCopy.addEventListener('click', () => {
    void navigator.clipboard.writeText(logsList.textContent).then(
      () => {
        showBanner('Journaux copiés.', 'banner--success');
      },
      () => {
        showBanner('Copie impossible : sélectionnez le texte à la main.', 'banner--error');
      },
    );
  });

  const importButton = button('#import-config');
  importButton.addEventListener('click', () => {
    void guarded(importButton, async () => {
      const file = input('#import-file').files?.[0];
      if (file === undefined) {
        showBanner('Choisissez d’abord un fichier.', 'banner--error');
        return;
      }

      await api.post('/api/config/import', { content: await file.text() });
      await refreshConfig();
      showBanner('Configuration importée.', 'banner--success');
    });
  });

  for (const view of FIELD_VIEWS) {
    renderFieldGroups(document, containerOf(view), fieldsOf(view), groupsOf(view), {
      // Les deux vues qui alignent plus de sept groupes : sans repli, on ne voit plus le formulaire.
      collapsible: view === 'appearance' || view === 'goals',
    });
  }

  buildRewardCopyActions();

  buildNav();
  buildAppearanceTabs();
  showView(viewFromHash(window.location.hash));
  window.addEventListener('hashchange', () => {
    const view = viewFromHash(window.location.hash);
    showView(view);
    // Le bilan se recalcule à chaque lecture : l'ouvrir montre toujours l'état du moment.
    if (view === 'summary') {
      void guarded(summaryRefresh, refreshSummary);
    }
  });

  setText(requireElement(document, '#overlay-url'), `${window.location.origin}/overlay`, 200);
  setText(requireElement(document, '#goal-url'), `${window.location.origin}/goal`, 200);
  setText(
    requireElement(document, '#supporters-url'),
    `${window.location.origin}/supporters`,
    200,
  );

  const client = createWsClient({
    url: resolveWebSocketUrl({
      host: window.location.host,
      protocol: window.location.protocol,
      port: readWebSocketPort(document),
    }),
    channels: DEFAULT_CHANNELS,
    createSocket: createBrowserSocket,
    onMessage: handle,
    onStatusChange: (status) => {
      linkState.className = LINK_CLASSES[status];
    },
    timers: {
      setTimeout: (run, delay) => window.setTimeout(run, delay),
      clearTimeout: (id) => {
        window.clearTimeout(id);
      },
    },
  });

  void refreshConfig().then(
    () => {
      const initial = (config as { counter?: { initialSeconds?: number } }).counter?.initialSeconds;
      if (initial !== undefined) {
        input('#initial-hours').value = String(initial / 3_600);
      }
    },
    (error: unknown) => {
      reportFailure(error);
    },
  );

  const updateNoticeCard = requireElement(document, '#update-notice');

  function paintUpdateNotice(notice: UpdateNoticeView | null): void {
    setText(requireElement(document, '#update-notice-goals'), goalsResetNotice(notice), 600);
    updateNoticeCard.hidden = notice === null;
  }

  const updateNoticeAck = button('#update-notice-ack');
  updateNoticeAck.addEventListener('click', () => {
    void guarded(updateNoticeAck, async () => {
      await api.post('/api/update-notice/acknowledge');
      paintUpdateNotice(null);
    });
  });

  void api
    .get<{ notice: UpdateNoticeView | null }>('/api/update-notice')
    .then(({ notice }) => {
      paintUpdateNotice(notice);
    })
    .catch((error: unknown) => {
      reportFailure(error);
    });

  void refreshHistory().catch((error: unknown) => {
    reportFailure(error);
  });
  void refreshSummary().catch((error: unknown) => {
    reportFailure(error);
  });
  void refreshLogs().catch((error: unknown) => {
    reportFailure(error);
  });

  void refreshTwitch().catch((error: unknown) => {
    reportFailure(error);
  });
  void refreshSubscriptions().catch(() => {
    // Sans jeton, cette route répond 502 sur une installation neuve.
  });

  client.start();
  window.requestAnimationFrame(render);
}

start();
