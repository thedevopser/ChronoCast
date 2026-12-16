import { requireElement, setCssVariables } from '../shared/safe-dom.js';
import {
  PROTOCOL_VERSION,
  type Channel,
  type ServerMessage,
  type SupportersConfig,
  type SupportersMessage,
} from '../shared/protocol.js';
import { createWsClient, type WsSocket } from '../shared/ws-client.js';
import { readWebSocketPort, resolveWebSocketUrl } from '../shared/ws-url.js';
import { readSupportersPreviewMessage } from './preview.js';
import { renderBlock, type BlockElements } from './supporters-render.js';
import { supportersCssVariables } from './supporters-style.js';
import { supportersDisplay } from './supporters-view.js';

// Ni le compteur ni les événements bruts : une page qui ne reçoit que ce qu'elle montre se laisse
// ouverte des jours dans OBS.
const SUPPORTERS_CHANNELS: readonly Channel[] = ['supporters', 'config'];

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

function blockElements(prefix: 'recent' | 'top'): BlockElements {
  return {
    root: requireElement(document, `#${prefix}-block`),
    title: requireElement(document, `#${prefix}-title`),
    list: requireElement(document, `#${prefix}-list`),
    waiting: requireElement(document, `#${prefix}-waiting`),
  };
}

function start(): void {
  const root = document.documentElement;
  const panel = requireElement(document, '#panel');
  const recentElements = blockElements('recent');
  const topElements = blockElements('top');

  let config: SupportersConfig | null = null;
  let supporters: SupportersMessage | null = null;
  let knownRecent: ReadonlySet<string> = new Set();
  let knownTop: ReadonlySet<string> = new Set();

  function paint(): void {
    if (config === null) {
      return;
    }

    const display = supportersDisplay(supporters, config);
    knownRecent = renderBlock(recentElements, display.recent, knownRecent);
    knownTop = renderBlock(topElements, display.top, knownTop);
    panel.hidden = !display.recent.visible && !display.top.visible;
  }

  function applyConfig(next: SupportersConfig): void {
    config = next;
    setCssVariables(root, supportersCssVariables(next));
    paint();
  }

  /**
   * Le panneau prévisualise ses réglages en poussant un brouillon dans l'iframe qu'il embarque.
   * L'écouteur n'est posé que sur une page encadrée : une Browser Source OBS n'a pas de parent.
   */
  function listenToPreview(): void {
    if (window.parent === window) {
      return;
    }

    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      const draft = readSupportersPreviewMessage(
        { origin: event.origin, data: event.data },
        window.location.origin,
      );

      if (draft !== null) {
        applyConfig(draft);
      }
    });
  }

  function handle(message: ServerMessage): void {
    switch (message.type) {
      case 'hello':
        if (message.protocolVersion !== PROTOCOL_VERSION) {
          root.dataset['protocolMismatch'] = String(message.protocolVersion);
        }
        applyConfig(message.supportersOverlay);
        break;

      case 'config':
        applyConfig(message.supportersOverlay);
        break;

      case 'supporters':
        supporters = message;
        paint();
        break;

      case 'state':
      case 'counter':
      case 'event':
      case 'twitch:status':
      case 'log':
      case 'goal':
      case 'pong':
      case 'error':
        break;
    }
  }

  const client = createWsClient({
    url: resolveWebSocketUrl({
      host: window.location.host,
      protocol: window.location.protocol,
      port: readWebSocketPort(document),
    }),
    channels: SUPPORTERS_CHANNELS,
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
}

start();
