import type { GoalsConfig } from '../config/schema.js';
import type { DomainEvent, GiftTier, SubscriptionTier } from '../events/domain-event.js';
import { pointsGained } from '../goals/goal-progress.js';
import type { SupportEntry } from '../history/event-history-service.js';

const SUBSCRIPTION_TIERS: readonly SubscriptionTier[] = ['tier1', 'tier2', 'tier3', 'prime'];

// Une ligne ancienne ne garde de son soutien que le type et le détail : un don n'y a pas son tier,
// un abonnement illisible n'en a plus. Le tier 1 est le plus prudent des deux cas.
const FALLBACK_TIER = 'tier1';

function tierOf(detail: SupportEntry['detail']): SubscriptionTier {
  return SUBSCRIPTION_TIERS.find((tier) => tier === detail) ?? FALLBACK_TIER;
}

function quantityOf(detail: SupportEntry['detail']): number {
  return typeof detail === 'number' && Number.isFinite(detail) && detail > 0 ? detail : 0;
}

// Reconstitue l'événement minimal que `pointsGained` sait peser, pour ne jamais réécrire sa règle.
function eventOf(entry: SupportEntry): DomainEvent {
  const base = {
    id: entry.id,
    occurredAt: entry.occurredAt,
    userId: entry.userId,
    userName: entry.userName,
    source: entry.source,
  };

  switch (entry.type) {
    case 'sub':
      return { ...base, type: 'sub', tier: tierOf(entry.detail) };
    case 'resub':
      return { ...base, type: 'resub', tier: tierOf(entry.detail), cumulativeMonths: 0 };
    case 'gift':
      return {
        ...base,
        type: 'gift',
        tier: FALLBACK_TIER satisfies GiftTier,
        total: quantityOf(entry.detail),
        isAnonymous: false,
      };
    case 'bits':
      return { ...base, type: 'bits', bits: quantityOf(entry.detail) };
    case 'command':
      return { ...base, type: 'command', command: String(entry.detail), seconds: 0 };
  }
}

/**
 * Les points qu'un soutien a rapportés à la barre : ceux enregistrés à son arrivée, sinon, pour une
 * ligne écrite avant, ceux que lui donne le barème actuel.
 */
export function supportPoints(entry: SupportEntry, goals: GoalsConfig): number {
  return entry.goalPoints ?? pointsGained(eventOf(entry), goals);
}
