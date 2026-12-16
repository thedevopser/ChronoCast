import { z } from 'zod';

export const MANUAL_ACTIONS = [
  'counter.pause',
  'counter.resume',
  'counter.reset',
  'counter.add',
  'counter.remove',
  'counter.initial',
  'goal.set',
  'goal.add',
  'goal.remove',
  'goal.mode',
  'goal.reset',
  'happy-hour.schedule',
  'happy-hour.cancel',
  'freeze.schedule',
  'freeze.cancel',
  'overlay.test',
] as const;

export type ManualAction = (typeof MANUAL_ACTIONS)[number];

const positiveInteger = z.number().int().positive();
const nonNegativeInteger = z.number().int().nonnegative();

const timeAdjustment = { seconds: positiveInteger, reason: z.string() };
const goalAdjustment = { amount: positiveInteger };

const gestureSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('counter.pause') }),
  z.object({ action: z.literal('counter.resume') }),
  z.object({ action: z.literal('counter.reset') }),
  z.object({ action: z.literal('counter.add'), ...timeAdjustment }),
  z.object({ action: z.literal('counter.remove'), ...timeAdjustment }),
  z.object({ action: z.literal('counter.initial'), seconds: positiveInteger }),
  z.object({ action: z.literal('goal.set'), count: nonNegativeInteger }),
  z.object({ action: z.literal('goal.add'), ...goalAdjustment }),
  z.object({ action: z.literal('goal.remove'), ...goalAdjustment }),
  z.object({ action: z.literal('goal.mode'), mode: z.enum(['points', 'subs']) }),
  z.object({ action: z.literal('goal.reset') }),
  z.object({
    action: z.literal('happy-hour.schedule'),
    startAt: nonNegativeInteger,
    endAt: nonNegativeInteger,
  }),
  z.object({ action: z.literal('happy-hour.cancel') }),
  z.object({
    action: z.literal('freeze.schedule'),
    mode: z.enum(['freeze', 'resume']),
    startAt: nonNegativeInteger,
    endAt: nonNegativeInteger,
  }),
  z.object({ action: z.literal('freeze.cancel') }),
  z.object({
    action: z.literal('overlay.test'),
    eventType: z.enum(['sub', 'resub', 'gift', 'bits', 'command']),
    userName: z.string().min(1),
    // Le barème des bits arrondit à la milliseconde : un crédit n'est pas toujours un entier.
    rewardSeconds: z.number().nonnegative(),
  }),
]);

// Le panneau est local et protégé par jeton : son seul auteur possible est le streamer, il n'a
// donc pas d'identité à consigner. Un geste du chat, lui, est signé de son modérateur. Une plage
// programmée signe la pause et la reprise qu'elle fait à l'heure dite.
const actorSchema = z.discriminatedUnion('origin', [
  z.object({ origin: z.literal('panel') }),
  z.object({ origin: z.literal('schedule') }),
  z.object({ origin: z.literal('chat'), userId: z.string().min(1), userName: z.string().min(1) }),
]);

// Le décompte avance sur l'horloge monotone, qui compte en fractions de milliseconde : le restant
// n'est pas un entier dès que le compteur a tourné.
const effectSchema = z.object({
  remainingMsAfter: z.number().nonnegative().nullable(),
  goalCountAfter: nonNegativeInteger.nullable(),
});

export const manualActionEntrySchema = z.object({
  kind: z.literal('action'),
  id: z.string().min(1),
  recordedAt: nonNegativeInteger,
  actor: actorSchema,
  gesture: gestureSchema,
  effect: effectSchema,
});

export type ManualActionEntry = z.infer<typeof manualActionEntrySchema>;

export type ManualActionDraft = Omit<ManualActionEntry, 'kind'>;

export type ManualActionGesture = ManualActionEntry['gesture'];

export type ManualActionActor = ManualActionEntry['actor'];

export type ManualActionEffect = ManualActionEntry['effect'];

export class InvalidManualActionError extends Error {
  public constructor(action: string, detail: string) {
    super(`geste manuel « ${action} » invalide : ${detail}`);
    this.name = 'InvalidManualActionError';
  }
}

function describeAction(draft: ManualActionDraft): string {
  const action: unknown = (draft.gesture as { action?: unknown } | undefined)?.action;
  return typeof action === 'string' ? action : 'inconnu';
}

export function buildManualActionEntry(draft: ManualActionDraft): ManualActionEntry {
  const parsed = manualActionEntrySchema.safeParse({ kind: 'action', ...draft });

  if (!parsed.success) {
    throw new InvalidManualActionError(describeAction(draft), z.prettifyError(parsed.error));
  }

  return parsed.data;
}
