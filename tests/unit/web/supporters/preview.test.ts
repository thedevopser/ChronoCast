import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG } from '../../../../src/core/config/defaults.js';
import { configSchema } from '../../../../src/core/config/schema.js';
import { fieldsOf } from '../../../../src/web/admin/fields.js';
import { valuesFrom } from '../../../../src/web/admin/form-binding.js';
import { draftSubtree } from '../../../../src/web/admin/overlay-draft.js';
import { PREVIEW_MESSAGE_TYPE } from '../../../../src/web/shared/preview.js';
import { readSupportersPreviewMessage } from '../../../../src/web/supporters/preview.js';

const ORIGIN = 'http://127.0.0.1:3777';
const SUPPORTERS = configSchema.parse({}).supporters;

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: PREVIEW_MESSAGE_TYPE, kind: 'config', supportersOverlay: SUPPORTERS, ...overrides };
}

describe('readSupportersPreviewMessage', () => {
  it('accepte le brouillon poussé par le panneau', () => {
    expect(readSupportersPreviewMessage({ origin: ORIGIN, data: envelope() }, ORIGIN)).toEqual(SUPPORTERS);
  });

  it('refuse un brouillon venu d’une autre origine', () => {
    expect(readSupportersPreviewMessage({ origin: 'https://exemple.test', data: envelope() }, ORIGIN)).toBeNull();
  });

  it('refuse un brouillon amputé d’un bloc', () => {
    const { top: _top, ...amputé } = SUPPORTERS;

    expect(
      readSupportersPreviewMessage({ origin: ORIGIN, data: envelope({ supportersOverlay: amputé }) }, ORIGIN),
    ).toBeNull();
  });

  it('refuse un brouillon dont une valeur a changé de type', () => {
    const faussé = { ...SUPPORTERS, recent: { ...SUPPORTERS.recent, count: 'cinq' } };

    expect(
      readSupportersPreviewMessage({ origin: ORIGIN, data: envelope({ supportersOverlay: faussé }) }, ORIGIN),
    ).toBeNull();
  });
});

describe('brouillon construit par le panneau', () => {
  it('a la forme que la page accepte, saisie en cours comprise', () => {
    const fields = fieldsOf('supporters-appearance');
    const values = { ...valuesFrom(fields, DEFAULT_CONFIG), '#sup-top-count': '3' };
    const draft = draftSubtree('supporters.', fields, values, DEFAULT_CONFIG);

    const accepted = readSupportersPreviewMessage(
      { origin: ORIGIN, data: envelope({ supportersOverlay: draft }) },
      ORIGIN,
    );

    expect(accepted?.top.count).toBe(3);
  });
});
