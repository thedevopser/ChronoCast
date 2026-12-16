import { describe, expect, it } from 'vitest';

import { configSchema } from '../../../../src/core/config/schema.js';
import type { SupportersConfig } from '../../../../src/web/shared/protocol.js';
import { supportersCssVariables } from '../../../../src/web/supporters/supporters-style.js';

function variables(patch: Record<string, unknown> = {}): Record<string, string> {
  const config: SupportersConfig = configSchema.parse({ supporters: { overlay: patch } }).supporters;
  return supportersCssVariables(config);
}

describe('supportersCssVariables', () => {
  it('n’émet que des variables préfixées --cc-sup-', () => {
    for (const name of Object.keys(variables())) {
      expect(name.startsWith('--cc-sup-')).toBe(true);
    }
  });

  it('reporte la police, les couleurs et l’alignement', () => {
    const css = variables({ fontSize: 30, color: '#112233', titleColor: '#445566', pointsColor: '#778899', textAlign: 'center' });

    expect(css).toMatchObject({
      '--cc-sup-font-size': '30px',
      '--cc-sup-color': '#112233',
      '--cc-sup-title-color': '#445566',
      '--cc-sup-points-color': '#778899',
      '--cc-sup-text-align': 'center',
    });
  });

  it('compose un fond semi-transparent et son arrondi', () => {
    const css = variables({ background: { color: '#000000', opacity: 0.5, radius: 8 } });

    expect(css['--cc-sup-background']).toBe('#00000080');
    expect(css['--cc-sup-radius']).toBe('8px');
  });

  it('ne dessine aucun contour quand il est éteint', () => {
    expect(variables({ outline: { enabled: false, width: 4 } })['--cc-sup-outline-width']).toBe('0px');
    expect(variables({ outline: { enabled: true, width: 4 } })['--cc-sup-outline-width']).toBe('4px');
  });
});
