import { composeTextShadow, withOpacity } from '../shared/css-style.js';
import type { SupportersConfig } from '../shared/protocol.js';

/**
 * Traduit l'apparence de la page `/supporters` en variables CSS, toutes préfixées `--cc-sup-` :
 * une même feuille personnelle peut viser les trois pages sans qu'un réglage déteigne.
 */
export function supportersCssVariables(config: SupportersConfig): Record<string, string> {
  const { overlay } = config;

  return {
    '--cc-sup-font-family': overlay.fontFamily,
    '--cc-sup-font-size': `${String(overlay.fontSize)}px`,
    '--cc-sup-font-weight': String(overlay.fontWeight),
    '--cc-sup-letter-spacing': `${String(overlay.letterSpacing)}px`,
    '--cc-sup-color': overlay.color,
    '--cc-sup-title-color': overlay.titleColor,
    '--cc-sup-points-color': overlay.pointsColor,
    '--cc-sup-text-align': overlay.textAlign,

    '--cc-sup-background': withOpacity(overlay.background.color, overlay.background.opacity),
    '--cc-sup-radius': `${String(overlay.background.radius)}px`,

    '--cc-sup-text-shadow': composeTextShadow(overlay.shadow, overlay.glow),
    '--cc-sup-outline-width': overlay.outline.enabled ? `${String(overlay.outline.width)}px` : '0px',
    '--cc-sup-outline-color': overlay.outline.color,
  };
}
