import { describe, expect, it } from 'vitest';

import { formatCount } from '../../../../src/web/shared/count-format.js';

describe('formatCount', () => {
  it('groupe les milliers par une espace fine insécable', () => {
    expect(formatCount(1_234_567)).toBe('1 234 567');
  });

  it('laisse un petit nombre tel quel', () => {
    expect(formatCount(950)).toBe('950');
  });
});
