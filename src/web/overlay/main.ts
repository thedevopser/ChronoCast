import { createCountdown, type SyncMode } from '../shared/countdown.js';
import {
  requireElement,
  setCssVariables,
  setText,
  MAX_TEXT_LENGTH,
} from '../shared/safe-dom.js';
import { formatRemaining, formatReward, type TimeFormatOptions } from '../shared/time-format.js';
import {
  PROTOCOL_VERSION,
  type Channel,
  type CounterState,
  type CounterChangeOrigin,
  type DomainEventType,
  type OverlayConfig,
  type ServerMessage,
} from '../shared/protocol.js';
import { createWsClient, type WsSocket } from '../shared/ws-client.js';
import { readWebSocketPort, resolveWebSocketUrl } from '../shared/ws-url.js';
import { overlayCssVariables } from './overlay-style.js';
import { readPreviewMessage } from './preview.js';
import { createToastQueue } from '../shared/toast-queue.js';
import { elapsedLineText, withPreviewSample } from './elapsed-line.js';

const OVERLAY_CHANNELS: readonly Channel[] = ['counter', 'event', 'config'];

interface Toast {
  readonly id: string;
  readonly userName: string;
  readonly rewardSeconds: number;
  readonly type: DomainEventType;

  readonly label?: string;
}

const ANIMATION_CLASSES: Readonly<Record<string, string>> = {
  flash: 'is-flash',
  pulse: 'is-pulse',
  shake: 'is-shake',
};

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
  const root = document.documentElement;
  const countdownElement = requireElement(document, '#countdown');
  const elapsedElement = requireElement(document, '#elapsed');
  const isPreview = window.parent !== window;
  const toastElement = requireElement(document, '#toast');
  const toastLabelElement = requireElement(document, '#toast-label');
  const toastUserElement = requireElement(document, '#toast-user');
  const toastRewardElement = requireElement(document, '#toast-reward');

  const countdown = createCountdown();
  const toasts = createToastQueue<Toast>();

  let overlayConfig: OverlayConfig | null = null;
  let animationTimer: number | null = null;

  let counterState: CounterState | null = null;

  let renderedCountdown = '';
  let renderedElapsed: string | null = null;
  let renderedToastId: string | null = null;

  function applyConfig(config: OverlayConfig): void {
    overlayConfig = config;
    setCssVariables(root, overlayCssVariables(config));
  }

  function playAddAnimation(): void {
    const effect = overlayConfig?.animation.onAdd ?? 'none';
    const className = ANIMATION_CLASSES[effect];
    if (className === undefined) {
      return;
    }

    countdownElement.classList.remove(className);
    // Force un recalcul de mise en page : sans lui, retirer puis reposer la classe ne rejoue pas l'animation.
    countdownElement.getBoundingClientRect();
    countdownElement.classList.add(className);

    if (animationTimer !== null) {
      window.clearTimeout(animationTimer);
    }
    animationTimer = window.setTimeout(() => {
      countdownElement.classList.remove(className);
      animationTimer = null;
    }, overlayConfig?.animation.durationMs ?? 600);
  }

  function syncModeOf(origin: CounterChangeOrigin): SyncMode {
    return origin === 'tick' ? 'tick' : 'authoritative';
  }

  let demoCount = 0;

  function playDemoToast(): void {
    playAddAnimation();

    if (!(overlayConfig?.toast.enabled ?? false)) {
      return;
    }

    demoCount += 1;
    toasts.push(
      {
        id: `apercu-${String(demoCount)}`,
        userName: 'ChronoCast',
        rewardSeconds: 300,
        type: 'sub',
      },
      performance.now(),
      overlayConfig?.toast.durationMs ?? 4_000,
    );
  }

  /**
   * Le panneau prévisualise ses réglages en poussant un brouillon dans l'iframe qu'il embarque.
   *
   * L'écouteur n'est posé que sur une page encadrée : une Browser Source OBS n'a pas de parent, et
   * n'expose donc rien. Seule une page de même origine peut atteindre ce chemin, et la seule qui
   * existe — le panneau — peut déjà écrire la configuration par `PATCH /api/config`.
   */
  function listenToPreview(): void {
    if (window.parent === window) {
      return;
    }

    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      const message = readPreviewMessage(
        { origin: event.origin, data: event.data },
        window.location.origin,
      );

      if (message === null) {
        return;
      }

      if (message.kind === 'config') {
        applyConfig(message.overlay);
        return;
      }

      playDemoToast();
    });
  }

  function handle(message: ServerMessage): void {
    switch (message.type) {
      case 'hello':
        if (message.protocolVersion !== PROTOCOL_VERSION) {
          root.dataset['protocolMismatch'] = String(message.protocolVersion);
        }
        applyConfig(message.overlay);
        break;

      case 'state':
        counterState = message.counter;
        countdown.sync(message.counter, performance.now(), 'authoritative');
        break;

      case 'counter':
        counterState = message.state;
        countdown.sync(message.state, performance.now(), syncModeOf(message.origin));
        if (message.deltaMs > 0) {
          playAddAnimation();
        }
        break;

      case 'event':
        if (message.applied && (overlayConfig?.toast.enabled ?? false)) {
          const toast = {
            id: message.event.id,
            userName: message.event.userName,
            rewardSeconds: message.rewardSeconds,
            type: message.event.type,
          };

          toasts.push(
            message.label === undefined ? toast : { ...toast, label: message.label },
            performance.now(),
            overlayConfig?.toast.durationMs ?? 4_000,
          );
        }
        break;

      case 'config':
        applyConfig(message.overlay);
        break;

      // L'overlay du compteur ne montre rien des objectifs, mais il reçoit le message : le hub
      // l'envoie à l'accueil, avant tout abonnement, et OBS ne recharge pas une page tout seul.
      case 'goal':
      case 'twitch:status':
      case 'log':
      case 'supporters':
      case 'pong':
      case 'error':
        break;
    }
  }

  function currentElapsedText(format: TimeFormatOptions): string | null {
    if (overlayConfig === null || !overlayConfig.elapsed.enabled || counterState === null) {
      return null;
    }

    const wallNow = Date.now();
    return elapsedLineText({
      counter: isPreview ? withPreviewSample(counterState, wallNow) : counterState,
      now: wallNow,
      label: overlayConfig.elapsed.label,
      format,
    });
  }

  function renderElapsed(format: TimeFormatOptions): void {
    const text = currentElapsedText(format);
    if (text === renderedElapsed) {
      return;
    }

    elapsedElement.hidden = text === null;
    setText(elapsedElement, text ?? '', MAX_TEXT_LENGTH);
    renderedElapsed = text;
  }

  function render(): void {
    const now = performance.now();
    const format: TimeFormatOptions = {
      showDays: overlayConfig?.showDays ?? true,
      hideEmptyHours: overlayConfig?.hideEmptyHours ?? false,
    };

    const text = formatRemaining(countdown.remainingAt(now), format);
    if (text !== renderedCountdown) {
      setText(countdownElement, text, MAX_TEXT_LENGTH);
      renderedCountdown = text;
    }

    renderElapsed(format);

    const toast = toasts.current(now);
    if (toast === null) {
      if (renderedToastId !== null) {
        toastElement.hidden = true;
        renderedToastId = null;
      }
    } else if (toast.id !== renderedToastId) {
      const label = toast.label ?? '';
      setText(toastLabelElement, label);
      toastLabelElement.hidden = label === '';

      setText(toastUserElement, toast.userName);
      setText(toastRewardElement, formatReward(toast.rewardSeconds));
      toastElement.hidden = false;
      renderedToastId = toast.id;
    }

    window.requestAnimationFrame(render);
  }

  const client = createWsClient({
    url: resolveWebSocketUrl({
      host: window.location.host,
      protocol: window.location.protocol,
      port: readWebSocketPort(document),
    }),
    channels: OVERLAY_CHANNELS,
    createSocket: createBrowserSocket,
    onMessage: handle,
    timers: {
      setTimeout: (run, delay) => window.setTimeout(run, delay),
      clearTimeout: (id) => {
        window.clearTimeout(id);
      },
    },
  });

  client.start();
  listenToPreview();
  window.requestAnimationFrame(render);
}

start();
