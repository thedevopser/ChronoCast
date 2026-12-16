export interface SupportCounts {
  readonly subs: number;
  readonly resubs: number;
  readonly giftedSubs: number;
  readonly bits: number;
  readonly commands: number;
}

export type CreditedSeconds = Readonly<
  Record<'sub' | 'resub' | 'gift' | 'bits' | 'command' | 'total', number>
>;

export interface Contributor {
  readonly userId: string;
  readonly userName: string;
  readonly points: number;
}

export interface SubathonSummary {
  readonly active: boolean;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly durationMs: number;
  readonly counts: SupportCounts;
  readonly creditedSeconds: CreditedSeconds;
  readonly manualAddedSeconds: number;
  readonly manualRemovedSeconds: number;
  readonly contributors: readonly Contributor[];
  readonly totalPoints: number;
}
