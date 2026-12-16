import { describe, expect, it } from 'vitest';

import type { HistoryEntry as CoreHistoryEntry } from '../../../../src/core/history/event-history-service.js';
import type { HistoryEntry as WebHistoryEntry } from '../../../../src/web/admin/history-view.js';

// `src/web/` ne peut rien importer du noyau : le contrat de `GET /api/history` y est redéclaré, et
// ce test refuse de compiler dès que les deux déclarations divergent.
type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Aligned<T extends true> = T;

export type HistoryEntryAligned = Aligned<MutuallyAssignable<CoreHistoryEntry, WebHistoryEntry>>;

describe('contrat de l’historique', () => {
  it('redéclare côté panneau exactement les entrées que le noyau renvoie', () => {
    const aligned: HistoryEntryAligned = true;

    expect(aligned).toBe(true);
  });
});
