import { describe, expect, it } from 'vitest';

import type { SubathonSummary as CoreSubathonSummary } from '../../../../src/core/summary/subathon-summary.js';
import type { SubathonSummary as WebSubathonSummary } from '../../../../src/web/admin/summary-view.js';

// `src/web/` ne peut rien importer du noyau : le contrat de `GET /api/summary` y est redéclaré, et
// ce test refuse de compiler dès que les deux déclarations divergent.
type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Aligned<T extends true> = T;

export type SummaryAligned = Aligned<MutuallyAssignable<CoreSubathonSummary, WebSubathonSummary>>;

describe('contrat du bilan', () => {
  it('redéclare côté panneau exactement le bilan que le noyau renvoie', () => {
    const aligned: SummaryAligned = true;

    expect(aligned).toBe(true);
  });
});
