import type { CounterState } from '../shared/protocol.js';
import { formatRemaining, type TimeFormatOptions } from '../shared/time-format.js';

export interface ElapsedLineInput {
  readonly counter: Pick<CounterState, 'startedAt' | 'finishedAt'>;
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
