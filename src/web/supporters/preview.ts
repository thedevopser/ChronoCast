import type { SupportersConfig } from '../shared/protocol.js';
import {
  isRecord,
  matchesShape,
  matchesTree,
  readPreviewEnvelope,
  type PreviewSource,
  type Shape,
} from '../shared/preview.js';

const BLOCK: Shape = { enabled: 'boolean', title: 'string', count: 'number' };

const OVERLAY_ROOT: Shape = {
  fontFamily: 'string',
  fontSize: 'number',
  fontWeight: 'number',
  letterSpacing: 'number',
  color: 'string',
  titleColor: 'string',
  pointsColor: 'string',
  textAlign: 'string',
};

const OVERLAY_BRANCHES: Readonly<Record<string, Shape>> = {
  background: { color: 'string', opacity: 'number', radius: 'number' },
  shadow: { enabled: 'boolean', color: 'string', blur: 'number', offsetX: 'number', offsetY: 'number' },
  outline: { enabled: 'boolean', color: 'string', width: 'number' },
  glow: { enabled: 'boolean', color: 'string', radius: 'number' },
};

function isSupportersConfig(value: unknown): value is SupportersConfig {
  return (
    isRecord(value) &&
    matchesShape(value['recent'], BLOCK) &&
    matchesShape(value['top'], { ...BLOCK, showPoints: 'boolean' }) &&
    matchesTree(value['overlay'], OVERLAY_ROOT, OVERLAY_BRANCHES)
  );
}

/** Le brouillon de réglages poussé par l'aperçu du panneau, ou `null`. */
export function readSupportersPreviewMessage(
  source: PreviewSource,
  expectedOrigin: string,
): SupportersConfig | null {
  const data = readPreviewEnvelope(source, expectedOrigin);
  if (data?.['kind'] !== 'config') {
    return null;
  }

  const draft = data['supportersOverlay'];
  return isSupportersConfig(draft) ? draft : null;
}
