import type { CounterState } from '../shared/protocol.js';
import { formatRemaining, type TimeFormatOptions } from '../shared/time-format.js';

export type ElapsedCounter = Pick<CounterState, 'startedAt' | 'finishedAt'>;

export interface ElapsedLineInput {
  readonly counter: ElapsedCounter;
  readonly now: number;
  readonly label: string;
  readonly format: TimeFormatOptions;
}

/**
 * Durée calendaire, comme celle du bilan : les pauses comptent, et un changement d'heure la
 * décale puisque `startedAt` est un horodatage mural.
 */
export function elapsedLineText(input: ElapsedLineInput): string | null {
  const { startedAt, finishedAt } = input.counter;
  if (startedAt === null) {
    return null;
  }

  const elapsedMs = Math.max(0, (finishedAt ?? input.now) - startedAt);
  const duration = formatRemaining(elapsedMs, input.format);
  const label = input.label.trim();

  return label === '' ? duration : `${label} ${duration}`;
}

export const PREVIEW_SAMPLE_ELAPSED_MS = ((28 * 60 + 12) * 60 + 33) * 1_000;

/** Sans subathon démarré, l'aperçu du panneau n'aurait rien à montrer de la ligne qu'on y règle. */
export function withPreviewSample(counter: ElapsedCounter, now: number): ElapsedCounter {
  if (counter.startedAt !== null) {
    return counter;
  }

  return { startedAt: now - PREVIEW_SAMPLE_ELAPSED_MS, finishedAt: null };
}
