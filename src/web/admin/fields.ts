import type { FieldDescriptor } from './form-binding.js';
import type { FieldViewId } from './router.js';

export interface AdminField extends FieldDescriptor {
  readonly view: FieldViewId;
  readonly label: string;
  readonly hint?: string;
}

export const UNBOUND_PATHS: Readonly<Record<string, string>> = {
  schemaVersion:
    'Métadonnée de migration et non un réglage : l’exposer inviterait à la modifier, ce qui ferait repartir de zéro une configuration parfaitement valide.',

  'setup.completed':
    'État de l’assistant de première configuration, écrit par lui seul. Le remettre à faux depuis le panneau n’aurait d’autre effet que de renvoyer la racine vers /setup.',

  'twitch.broadcasterUserId':
    'Résolu automatiquement à la validation du jeton OAuth, jamais saisi. Le modifier à la main pointerait le subathon vers une chaîne qui n’a pas autorisé l’application.',

  'twitch.broadcasterLogin':
    'Résolu en même temps que l’identifiant, et affiché en lecture seule dans la vue Twitch. Le saisir ne changerait pas la chaîne réellement écoutée.',

  'goals.mode':
    'Changer ce que compte la barre remet son compte à zéro : c’est un geste confirmé, tenu par un bouton de la vue Objectifs, et non une case à enregistrer avec le reste.',

  'rewards.happyHour':
    'Bascule à effet immédiat, tenue par un bouton du tableau de bord et de la vue Happy Hour. En faire aussi une case à enregistrer donnerait deux gestes pour un même état.',

  'goals.tiers':
    'Échelle de paliers nommés, à cardinalité variable : ce n’est pas un champ mais un éditeur, tenu par la vue Objectifs avec son propre module.',
};

const DAY = 86_400;

// Les deux champs du taux des bits se lisent à la suite, comme une phrase.
const BITS_UNIT_LABEL = 'Pour ce nombre de bits…';
const BITS_SECONDS_LABEL = '…créditer ce nombre de secondes';

function reward(selector: string, path: string, label: string, view: FieldViewId = 'rewards'): AdminField {
  return { selector, path, label, view, kind: 'integer', min: 0, max: DAY };
}

// Le barème Happy Hour d'une configuration mise à jour vaut le double du barème normal : sa borne
// doit laisser passer le double de la borne normale.
function happyHourReward(selector: string, leaf: string, label: string): AdminField {
  return {
    selector,
    path: `rewards.happyHourRewards.${leaf}`,
    label,
    view: 'happy-hour',
    kind: 'integer',
    min: 0,
    max: 2 * DAY,
  };
}

const REWARD_FIELDS: readonly AdminField[] = [
  happyHourReward('#reward-hh-sub-prime', 'sub.prime', 'Prime'),
  happyHourReward('#reward-hh-sub-tier1', 'sub.tier1', 'Tier 1'),
  happyHourReward('#reward-hh-sub-tier2', 'sub.tier2', 'Tier 2'),
  happyHourReward('#reward-hh-sub-tier3', 'sub.tier3', 'Tier 3'),

  happyHourReward('#reward-hh-resub-prime', 'resub.prime', 'Prime'),
  happyHourReward('#reward-hh-resub-tier1', 'resub.tier1', 'Tier 1'),
  happyHourReward('#reward-hh-resub-tier2', 'resub.tier2', 'Tier 2'),
  happyHourReward('#reward-hh-resub-tier3', 'resub.tier3', 'Tier 3'),

  happyHourReward('#reward-hh-gift-tier1', 'gift.tier1', 'Tier 1'),
  happyHourReward('#reward-hh-gift-tier2', 'gift.tier2', 'Tier 2'),
  happyHourReward('#reward-hh-gift-tier3', 'gift.tier3', 'Tier 3'),
  {
    selector: '#reward-hh-bits-unit',
    path: 'rewards.happyHourRewards.bits.unit',
    label: BITS_UNIT_LABEL,
    hint: 'Le taux du Happy Hour, indépendant du taux normal. Chaque bit compte : à 100 bits pour 120 secondes, 1 bit ajoute 1,2 s.',
    view: 'happy-hour',
    kind: 'integer',
    min: 1,
  },
  happyHourReward('#reward-hh-bits-seconds', 'bits.seconds', BITS_SECONDS_LABEL),

  reward('#reward-sub-prime', 'rewards.sub.prime', 'Prime'),
  reward('#reward-sub-tier1', 'rewards.sub.tier1', 'Tier 1'),
  reward('#reward-sub-tier2', 'rewards.sub.tier2', 'Tier 2'),
  reward('#reward-sub-tier3', 'rewards.sub.tier3', 'Tier 3'),

  reward('#reward-resub-prime', 'rewards.resub.prime', 'Prime'),
  reward('#reward-resub-tier1', 'rewards.resub.tier1', 'Tier 1'),
  reward('#reward-resub-tier2', 'rewards.resub.tier2', 'Tier 2'),
  reward('#reward-resub-tier3', 'rewards.resub.tier3', 'Tier 3'),

  reward('#reward-gift-tier1', 'rewards.gift.tier1', 'Tier 1'),
  reward('#reward-gift-tier2', 'rewards.gift.tier2', 'Tier 2'),
  reward('#reward-gift-tier3', 'rewards.gift.tier3', 'Tier 3'),
  {
    selector: '#reward-bits-unit',
    path: 'rewards.bits.unit',
    label: BITS_UNIT_LABEL,
    hint: 'Les deux champs forment un taux, et chaque bit compte : à 100 bits pour 60 secondes, 1 bit ajoute 0,6 s et 150 bits ajoutent 90 s.',
    view: 'rewards',
    kind: 'integer',
    min: 1,
  },
  reward('#reward-bits-seconds', 'rewards.bits.seconds', BITS_SECONDS_LABEL),
  {
    selector: '#reward-command-name',
    path: 'rewards.chatCommand.name',
    label: 'Nom de la commande',
    hint: 'Sans le « ! », qui est toujours le préfixe. Un modérateur tape « !addtime 300 » pour créditer cinq minutes.',
    view: 'rewards',
    kind: 'text',
    readOnly: true,
  },
  {
    selector: '#reward-command-max',
    path: 'rewards.chatCommand.maxSeconds',
    label: 'Plafond par commande',
    hint: 'Au-delà, la commande est refusée : une valeur démesurée est une faute de frappe bien plus souvent qu’une intention.',
    view: 'rewards',
    kind: 'integer',
    min: 1,
    max: DAY,
    readOnly: true,
  },
  {
    selector: '#reward-command-label',
    path: 'rewards.chatCommand.overlayText',
    label: 'Libellé sur l’overlay',
    hint: 'Affiché au-dessus du pseudo dans la bulle de l’overlay.',
    view: 'rewards',
    kind: 'text',
    allowEmpty: true,
    max: 40,
    readOnly: true,
  },
];

function goalColor(selector: string, path: string, label: string, hint?: string): AdminField {
  const field = { selector, path, label, view: 'goal-appearance', kind: 'color' } as const;
  return hint === undefined ? field : { ...field, hint };
}

function goalPixels(
  selector: string,
  path: string,
  label: string,
  min: number,
  max: number,
): AdminField {
  return {
    selector,
    path,
    label,
    view: 'goal-appearance',
    kind: 'number',
    min,
    max,
    slider: true,
    unit: 'px',
  };
}

const MAX_GOAL_POINTS = 1_000_000;

function goalPoints(selector: string, leaf: string, label: string): AdminField {
  return {
    selector,
    path: `goals.points.${leaf}`,
    label,
    view: 'goals',
    kind: 'integer',
    min: 0,
    max: MAX_GOAL_POINTS,
  };
}

// Le poids d'un abonnement quand la barre ne compte que des abonnements.
function goalSubWeight(selector: string, leaf: string, label: string): AdminField {
  return {
    selector,
    path: `goals.subWeights.${leaf}`,
    label,
    view: 'goals',
    kind: 'integer',
    min: 0,
    max: MAX_GOAL_POINTS,
  };
}

const GOAL_FIELDS: readonly AdminField[] = [
  goalPoints('#goal-points-sub-prime', 'sub.prime', 'Prime'),
  goalPoints('#goal-points-sub-tier1', 'sub.tier1', 'Tier 1'),
  goalPoints('#goal-points-sub-tier2', 'sub.tier2', 'Tier 2'),
  goalPoints('#goal-points-sub-tier3', 'sub.tier3', 'Tier 3'),

  goalPoints('#goal-points-resub-prime', 'resub.prime', 'Prime'),
  goalPoints('#goal-points-resub-tier1', 'resub.tier1', 'Tier 1'),
  goalPoints('#goal-points-resub-tier2', 'resub.tier2', 'Tier 2'),
  goalPoints('#goal-points-resub-tier3', 'resub.tier3', 'Tier 3'),

  goalPoints('#goal-points-gift-tier1', 'gift.tier1', 'Tier 1'),
  goalPoints('#goal-points-gift-tier2', 'gift.tier2', 'Tier 2'),
  goalPoints('#goal-points-gift-tier3', 'gift.tier3', 'Tier 3'),

  goalSubWeight('#goal-subs-sub-prime', 'sub.prime', 'Prime'),
  goalSubWeight('#goal-subs-sub-tier1', 'sub.tier1', 'Tier 1'),
  goalSubWeight('#goal-subs-sub-tier2', 'sub.tier2', 'Tier 2'),
  goalSubWeight('#goal-subs-sub-tier3', 'sub.tier3', 'Tier 3'),

  goalSubWeight('#goal-subs-resub-prime', 'resub.prime', 'Prime'),
  goalSubWeight('#goal-subs-resub-tier1', 'resub.tier1', 'Tier 1'),
  goalSubWeight('#goal-subs-resub-tier2', 'resub.tier2', 'Tier 2'),
  goalSubWeight('#goal-subs-resub-tier3', 'resub.tier3', 'Tier 3'),

  goalSubWeight('#goal-subs-gift-tier1', 'gift.tier1', 'Tier 1'),
  goalSubWeight('#goal-subs-gift-tier2', 'gift.tier2', 'Tier 2'),
  goalSubWeight('#goal-subs-gift-tier3', 'gift.tier3', 'Tier 3'),

  {
    selector: '#goal-unit-label',
    path: 'goals.unitLabel',
    label: 'Nom de l’unité',
    hint: 'Écrit après le compte dans ce panneau : « points », « abo. »… Vos spectateurs ne le voient pas, la barre affiche « 620 / 1000 » sans unité.',
    view: 'goals',
    kind: 'text',
    allowEmpty: true,
    max: 40,
  },

  {
    selector: '#goal-font-family',
    path: 'goals.overlay.fontFamily',
    label: 'Police',
    hint: 'Polices installées sur la machine uniquement : l’application doit fonctionner hors ligne.',
    view: 'goal-appearance',
    kind: 'text',
  },
  {
    selector: '#goal-font-size',
    path: 'goals.overlay.fontSize',
    label: 'Taille',
    view: 'goal-appearance',
    kind: 'integer',
    min: 1,
    max: 1_000,
    slider: true,
    unit: 'px',
  },
  {
    selector: '#goal-font-weight',
    path: 'goals.overlay.fontWeight',
    label: 'Graisse',
    view: 'goal-appearance',
    kind: 'integer',
    min: 100,
    max: 900,
    slider: true,
  },
  {
    // Bornes propres à l'interface : le schéma ne borne pas, mais un curseur a besoin d'une course.
    selector: '#goal-letter-spacing',
    path: 'goals.overlay.letterSpacing',
    label: 'Interlettrage',
    view: 'goal-appearance',
    kind: 'number',
    min: -20,
    max: 40,
    slider: true,
    unit: 'px',
  },
  goalColor('#goal-color', 'goals.overlay.color', 'Couleur'),
  {
    selector: '#goal-text-align',
    path: 'goals.overlay.textAlign',
    label: 'Alignement dans la barre',
    view: 'goal-appearance',
    kind: 'enum',
    options: ['left', 'center', 'right'],
  },
  {
    selector: '#goal-show-count',
    path: 'goals.overlay.showCount',
    label: 'Afficher le compte',
    hint: 'Le libellé du palier reste affiché ; seul le « 12 / 50 » disparaît.',
    view: 'goal-appearance',
    kind: 'boolean',
  },

  {
    selector: '#goal-bar-width',
    path: 'goals.overlay.bar.width',
    label: 'Largeur',
    hint: 'À 0, la barre occupe toute la largeur de la source. Au-delà, elle se centre.',
    view: 'goal-appearance',
    kind: 'integer',
    min: 0,
    max: 3840,
    unit: 'px',
  },
  goalPixels('#goal-bar-height', 'goals.overlay.bar.height', 'Hauteur', 0, 400),
  goalPixels('#goal-bar-radius', 'goals.overlay.bar.radius', 'Arrondi des coins', 0, 200),
  goalColor(
    '#goal-bar-fill-color',
    'goals.overlay.bar.fillColor',
    'Couleur de remplissage',
    'Ignorée quand le dégradé porte sur la barre.',
  ),
  goalColor('#goal-bar-track-color', 'goals.overlay.bar.trackColor', 'Couleur du fond'),
  {
    selector: '#goal-bar-track-opacity',
    path: 'goals.overlay.bar.trackOpacity',
    label: 'Opacité du fond',
    hint: '0 laisse voir la scène à travers la barre, 1 la masque.',
    view: 'goal-appearance',
    kind: 'number',
    min: 0,
    max: 1,
    slider: true,
  },
  goalPixels('#goal-bar-border-width', 'goals.overlay.bar.borderWidth', 'Épaisseur du trait', 0, 40),
  goalColor('#goal-bar-border-color', 'goals.overlay.bar.borderColor', 'Couleur du trait'),

  {
    selector: '#goal-shadow-enabled',
    path: 'goals.overlay.shadow.enabled',
    label: 'Ombre portée',
    view: 'goal-appearance',
    kind: 'boolean',
  },
  goalColor('#goal-shadow-color', 'goals.overlay.shadow.color', 'Couleur de l’ombre'),
  goalPixels('#goal-shadow-blur', 'goals.overlay.shadow.blur', 'Flou', 0, 100),
  goalPixels('#goal-shadow-offset-x', 'goals.overlay.shadow.offsetX', 'Décalage horizontal', -50, 50),
  goalPixels('#goal-shadow-offset-y', 'goals.overlay.shadow.offsetY', 'Décalage vertical', -50, 50),

  {
    selector: '#goal-outline-enabled',
    path: 'goals.overlay.outline.enabled',
    label: 'Contour des lettres',
    view: 'goal-appearance',
    kind: 'boolean',
  },
  goalColor('#goal-outline-color', 'goals.overlay.outline.color', 'Couleur du contour'),
  goalPixels('#goal-outline-width', 'goals.overlay.outline.width', 'Épaisseur', 0, 20),

  {
    selector: '#goal-glow-enabled',
    path: 'goals.overlay.glow.enabled',
    label: 'Halo',
    view: 'goal-appearance',
    kind: 'boolean',
  },
  goalColor('#goal-glow-color', 'goals.overlay.glow.color', 'Couleur du halo'),
  goalPixels('#goal-glow-radius', 'goals.overlay.glow.radius', 'Rayon', 0, 100),

  {
    selector: '#goal-gradient-on-text',
    path: 'goals.overlay.gradient.onText',
    label: 'Dégradé sur le texte',
    view: 'goal-appearance',
    kind: 'boolean',
  },
  {
    selector: '#goal-gradient-on-bar',
    path: 'goals.overlay.gradient.onBar',
    label: 'Dégradé sur la barre',
    view: 'goal-appearance',
    kind: 'boolean',
  },
  goalColor('#goal-gradient-from', 'goals.overlay.gradient.from', 'Première couleur'),
  goalColor('#goal-gradient-to', 'goals.overlay.gradient.to', 'Seconde couleur'),
  {
    selector: '#goal-gradient-angle',
    path: 'goals.overlay.gradient.angleDeg',
    label: 'Sens du dégradé',
    hint: '0 monte, 90 va vers la droite.',
    view: 'goal-appearance',
    kind: 'integer',
    min: 0,
    max: 360,
    slider: true,
    unit: '°',
  },

  {
    selector: '#goal-announce-enabled',
    path: 'goals.overlay.announce.enabled',
    label: 'Annoncer un palier franchi',
    hint: 'Un bandeau remplace la barre quelques secondes, puis rend la main au palier suivant.',
    view: 'goal-appearance',
    kind: 'boolean',
  },
  {
    selector: '#goal-announce-duration',
    path: 'goals.overlay.announce.durationMs',
    label: 'Durée de l’annonce',
    view: 'goal-appearance',
    kind: 'integer',
    min: 1,
    max: 60_000,
    slider: true,
    unit: 'ms',
  },
  goalColor('#goal-announce-color', 'goals.overlay.announce.color', 'Couleur de l’annonce'),
  {
    selector: '#goal-announce-text',
    path: 'goals.overlay.announce.text',
    label: 'Texte de l’annonce',
    hint: 'Affiché au-dessus du libellé du palier. Vide, seul le libellé s’affiche.',
    view: 'goal-appearance',
    kind: 'text',
    allowEmpty: true,
    max: 40,
  },
];

const APPEARANCE_FIELDS: readonly AdminField[] = [
  {
    selector: '#overlay-font-family',
    path: 'overlay.fontFamily',
    label: 'Police',
    hint: 'Polices installées sur la machine uniquement : l’application doit fonctionner hors ligne.',
    view: 'appearance',
    kind: 'text',
  },
  {
    selector: '#overlay-font-size',
    path: 'overlay.fontSize',
    label: 'Taille',
    view: 'appearance',
    kind: 'integer',
    min: 1,
    max: 1_000,
    slider: true,
    unit: 'px',
  },
  {
    selector: '#overlay-font-weight',
    path: 'overlay.fontWeight',
    label: 'Graisse',
    view: 'appearance',
    kind: 'integer',
    min: 100,
    max: 900,
    slider: true,
  },
  {
    // Bornes propres à l'interface : le schéma ne borne pas, mais un curseur a besoin d'une course.
    selector: '#overlay-letter-spacing',
    path: 'overlay.letterSpacing',
    label: 'Interlettrage',
    view: 'appearance',
    kind: 'number',
    min: -20,
    max: 40,
    slider: true,
    unit: 'px',
  },
  { selector: '#overlay-color', path: 'overlay.color', label: 'Couleur', view: 'appearance', kind: 'color' },
  {
    selector: '#overlay-text-align',
    path: 'overlay.textAlign',
    label: 'Alignement',
    view: 'appearance',
    kind: 'enum',
    options: ['left', 'center', 'right'],
  },
  {
    selector: '#overlay-show-days',
    path: 'overlay.showDays',
    label: 'Afficher les jours au-delà de 24 h',
    view: 'appearance',
    kind: 'boolean',
  },
  {
    selector: '#overlay-hide-empty-hours',
    path: 'overlay.hideEmptyHours',
    label: 'Masquer les heures sous une heure',
    view: 'appearance',
    kind: 'boolean',
  },

  { selector: '#overlay-shadow-enabled', path: 'overlay.shadow.enabled', label: 'Ombre portée', view: 'appearance', kind: 'boolean' },
  { selector: '#overlay-shadow-color', path: 'overlay.shadow.color', label: 'Couleur de l’ombre', view: 'appearance', kind: 'color' },
  { selector: '#overlay-shadow-blur', path: 'overlay.shadow.blur', label: 'Flou', view: 'appearance', kind: 'number', min: 0, max: 100, slider: true, unit: 'px' },
  { selector: '#overlay-shadow-offset-x', path: 'overlay.shadow.offsetX', label: 'Décalage horizontal', view: 'appearance', kind: 'number', min: -50, max: 50, slider: true, unit: 'px' },
  { selector: '#overlay-shadow-offset-y', path: 'overlay.shadow.offsetY', label: 'Décalage vertical', view: 'appearance', kind: 'number', min: -50, max: 50, slider: true, unit: 'px' },

  { selector: '#overlay-outline-enabled', path: 'overlay.outline.enabled', label: 'Contour des chiffres', view: 'appearance', kind: 'boolean' },
  { selector: '#overlay-outline-color', path: 'overlay.outline.color', label: 'Couleur du contour', view: 'appearance', kind: 'color' },
  { selector: '#overlay-outline-width', path: 'overlay.outline.width', label: 'Épaisseur', view: 'appearance', kind: 'number', min: 0, max: 20, slider: true, unit: 'px' },

  { selector: '#overlay-glow-enabled', path: 'overlay.glow.enabled', label: 'Halo', view: 'appearance', kind: 'boolean' },
  { selector: '#overlay-glow-color', path: 'overlay.glow.color', label: 'Couleur du halo', view: 'appearance', kind: 'color' },
  { selector: '#overlay-glow-radius', path: 'overlay.glow.radius', label: 'Rayon', view: 'appearance', kind: 'number', min: 0, max: 100, slider: true, unit: 'px' },

  { selector: '#overlay-gradient-on-text', path: 'overlay.gradient.onText', label: 'Dégradé sur les chiffres', view: 'appearance', kind: 'boolean' },
  { selector: '#overlay-gradient-on-frame', path: 'overlay.gradient.onFrame', label: 'Dégradé sur le cadre', view: 'appearance', kind: 'boolean' },
  { selector: '#overlay-gradient-from', path: 'overlay.gradient.from', label: 'Première couleur', view: 'appearance', kind: 'color' },
  { selector: '#overlay-gradient-to', path: 'overlay.gradient.to', label: 'Seconde couleur', view: 'appearance', kind: 'color' },
  { selector: '#overlay-gradient-angle', path: 'overlay.gradient.angleDeg', label: 'Sens du dégradé', hint: '0 monte, 90 va vers la droite.', view: 'appearance', kind: 'integer', min: 0, max: 360, slider: true, unit: '°' },

  { selector: '#overlay-frame-enabled', path: 'overlay.frame.enabled', label: 'Cadre autour du compteur', view: 'appearance', kind: 'boolean' },
  { selector: '#overlay-frame-color', path: 'overlay.frame.color', label: 'Couleur du cadre', hint: 'Ignorée quand le dégradé porte sur le cadre.', view: 'appearance', kind: 'color' },
  { selector: '#overlay-frame-width', path: 'overlay.frame.width', label: 'Épaisseur du trait', view: 'appearance', kind: 'number', min: 0, max: 40, slider: true, unit: 'px' },
  { selector: '#overlay-frame-radius', path: 'overlay.frame.radius', label: 'Arrondi des coins', view: 'appearance', kind: 'number', min: 0, max: 200, slider: true, unit: 'px' },
  { selector: '#overlay-frame-padding-x', path: 'overlay.frame.paddingX', label: 'Marge intérieure horizontale', view: 'appearance', kind: 'number', min: 0, max: 400, slider: true, unit: 'px' },
  { selector: '#overlay-frame-padding-y', path: 'overlay.frame.paddingY', label: 'Marge intérieure verticale', view: 'appearance', kind: 'number', min: 0, max: 400, slider: true, unit: 'px' },
  { selector: '#overlay-frame-fill-color', path: 'overlay.frame.fillColor', label: 'Remplissage intérieur', view: 'appearance', kind: 'color' },
  { selector: '#overlay-frame-fill-opacity', path: 'overlay.frame.fillOpacity', label: 'Opacité du remplissage', hint: '0 laisse voir la scène à travers le cadre, 1 la masque.', view: 'appearance', kind: 'number', min: 0, max: 1, slider: true },

  {
    selector: '#overlay-animation-on-add',
    path: 'overlay.animation.onAdd',
    label: 'Effet à chaque ajout',
    view: 'appearance',
    kind: 'enum',
    options: ['none', 'flash', 'pulse', 'shake'],
  },
  {
    selector: '#overlay-animation-duration',
    path: 'overlay.animation.durationMs',
    label: 'Durée de l’effet',
    view: 'appearance',
    kind: 'integer',
    min: 1,
    max: 10_000,
    slider: true,
    unit: 'ms',
  },

  { selector: '#overlay-toast-enabled', path: 'overlay.toast.enabled', label: 'Bulles d’annonce', view: 'appearance', kind: 'boolean' },
  {
    selector: '#overlay-toast-duration',
    path: 'overlay.toast.durationMs',
    label: 'Durée d’une bulle',
    view: 'appearance',
    kind: 'integer',
    min: 1,
    max: 60_000,
    slider: true,
    unit: 'ms',
  },
  { selector: '#overlay-toast-color', path: 'overlay.toast.color', label: 'Couleur des bulles', view: 'appearance', kind: 'color' },
  {
    selector: '#overlay-toast-font-size',
    path: 'overlay.toast.fontSize',
    label: 'Taille des bulles',
    view: 'appearance',
    kind: 'integer',
    min: 1,
    max: 500,
    slider: true,
    unit: 'px',
  },

  { selector: '#overlay-elapsed-enabled', path: 'overlay.elapsed.enabled', label: 'Ligne de temps écoulé', hint: 'Sous le décompte, depuis le premier démarrage du subathon, pauses comprises.', view: 'appearance', kind: 'boolean' },
  {
    selector: '#overlay-elapsed-label',
    path: 'overlay.elapsed.label',
    label: 'Libellé',
    hint: 'Vide, la ligne montre la durée seule.',
    view: 'appearance',
    kind: 'text',
    allowEmpty: true,
    max: 40,
  },
  {
    selector: '#overlay-elapsed-font-size',
    path: 'overlay.elapsed.fontSize',
    label: 'Taille de la ligne',
    view: 'appearance',
    kind: 'integer',
    min: 1,
    max: 500,
    slider: true,
    unit: 'px',
  },
  { selector: '#overlay-elapsed-color', path: 'overlay.elapsed.color', label: 'Couleur de la ligne', view: 'appearance', kind: 'color' },
  {
    selector: '#overlay-custom-css',
    path: 'overlay.enableCustomCss',
    label: 'Charger custom.css depuis le répertoire de données',
    hint: 'Appliquée en dernier, elle peut tout surcharger.',
    view: 'appearance',
    kind: 'boolean',
  },
];

const TWITCH_FIELDS: readonly AdminField[] = [
  {
    selector: '#twitch-client-id',
    path: 'twitch.clientId',
    label: 'Client ID',
    hint: 'Le secret associé ne se lit jamais : pour le changer, saisissez-en un nouveau.',
    view: 'twitch',
    kind: 'text',
  },
  {
    selector: '#twitch-chat-notifications',
    path: 'twitch.enableChatNotifications',
    label: 'Distinguer les abonnements Prime',
    hint: 'Seul channel.chat.notification expose is_prime. Sans lui, Prime est traité comme un Tier 1.',
    view: 'twitch',
    kind: 'boolean',
  },
  {
    selector: '#twitch-enable-chat-commands',
    path: 'twitch.enableChatCommands',
    label: 'Lire le chat pour les commandes',
    hint: 'Nécessaire à « !addtime ». N’exige aucune autorisation de plus que la détection Prime, et ChronoCast n’écrit jamais dans le chat.',
    view: 'twitch',
    kind: 'boolean',
  },
];

const MAX_INITIAL_SECONDS = 2_592_000;

const SETTINGS_FIELDS: readonly AdminField[] = [
  {
    selector: '#app-start-minimized',
    path: 'app.startMinimized',
    label: 'Démarrer dans la zone de notification',
    hint: 'La fenêtre reste accessible par un clic sur l’icône. Fermer la fenêtre n’arrête jamais le compteur.',
    view: 'settings',
    kind: 'boolean',
  },
  {
    selector: '#counter-initial',
    path: 'counter.initialSeconds',
    label: 'Valeur de départ, en secondes',
    hint: 'La changer en plein subathon ne touche pas au temps restant.',
    view: 'settings',
    kind: 'integer',
    min: 1,
    max: MAX_INITIAL_SECONDS,
  },
  {
    selector: '#counter-min',
    path: 'counter.minRemainingSeconds',
    label: 'Plancher, en secondes',
    view: 'settings',
    kind: 'integer',
    min: 0,
  },
  {
    selector: '#counter-resume',
    path: 'counter.resumeOnStartup',
    label: 'Reprendre le décompte au démarrage',
    view: 'settings',
    kind: 'boolean',
  },

  {
    selector: '#server-port',
    path: 'server.httpPort',
    label: 'Port HTTP',
    hint: 'Prend effet au prochain démarrage.',
    view: 'settings',
    kind: 'integer',
    min: 1,
    max: 65_535,
  },


];

const SUPPORTERS_VIEW = 'supporters-appearance';

function supportersColor(selector: string, path: string, label: string): AdminField {
  return { selector, path, label, view: SUPPORTERS_VIEW, kind: 'color' };
}

function supportersPixels(
  selector: string,
  path: string,
  label: string,
  min: number,
  max: number,
): AdminField {
  return { selector, path, label, view: SUPPORTERS_VIEW, kind: 'number', min, max, slider: true, unit: 'px' };
}

function supportersToggle(selector: string, path: string, label: string, hint?: string): AdminField {
  const field = { selector, path, label, view: SUPPORTERS_VIEW, kind: 'boolean' } as const;
  return hint === undefined ? field : { ...field, hint };
}

function supportersBlockFields(block: 'recent' | 'top', prefix: string): readonly AdminField[] {
  return [
    supportersToggle(`#sup-${prefix}-enabled`, `supporters.${block}.enabled`, 'Afficher ce bloc'),
    {
      selector: `#sup-${prefix}-title`,
      path: `supporters.${block}.title`,
      label: 'Titre',
      hint: 'Vide, le bloc s’affiche sans titre.',
      view: SUPPORTERS_VIEW,
      kind: 'text',
      allowEmpty: true,
      max: 40,
    },
    {
      selector: `#sup-${prefix}-count`,
      path: `supporters.${block}.count`,
      label: 'Nombre de lignes',
      view: SUPPORTERS_VIEW,
      kind: 'integer',
      min: 1,
      max: 10,
      slider: true,
    },
  ];
}

const SUPPORTERS_FIELDS: readonly AdminField[] = [
  ...supportersBlockFields('recent', 'recent'),
  ...supportersBlockFields('top', 'top'),
  supportersToggle(
    '#sup-top-show-points',
    'supporters.top.showPoints',
    'Afficher les points',
    'Masqués, le top ne montre que les pseudos, dans l’ordre.',
  ),

  {
    selector: '#sup-font-family',
    path: 'supporters.overlay.fontFamily',
    label: 'Police',
    hint: 'Polices installées sur la machine uniquement : l’application doit fonctionner hors ligne.',
    view: SUPPORTERS_VIEW,
    kind: 'text',
  },
  {
    selector: '#sup-font-size',
    path: 'supporters.overlay.fontSize',
    label: 'Taille',
    view: SUPPORTERS_VIEW,
    kind: 'integer',
    min: 1,
    max: 1_000,
    slider: true,
    unit: 'px',
  },
  {
    selector: '#sup-font-weight',
    path: 'supporters.overlay.fontWeight',
    label: 'Graisse',
    view: SUPPORTERS_VIEW,
    kind: 'integer',
    min: 100,
    max: 900,
    slider: true,
  },
  {
    // Bornes propres à l'interface : le schéma ne borne pas, mais un curseur a besoin d'une course.
    selector: '#sup-letter-spacing',
    path: 'supporters.overlay.letterSpacing',
    label: 'Interlettrage',
    view: SUPPORTERS_VIEW,
    kind: 'number',
    min: -20,
    max: 40,
    slider: true,
    unit: 'px',
  },
  supportersColor('#sup-color', 'supporters.overlay.color', 'Couleur du texte'),
  supportersColor('#sup-title-color', 'supporters.overlay.titleColor', 'Couleur des titres'),
  supportersColor('#sup-points-color', 'supporters.overlay.pointsColor', 'Couleur des points'),
  {
    selector: '#sup-text-align',
    path: 'supporters.overlay.textAlign',
    label: 'Alignement',
    view: SUPPORTERS_VIEW,
    kind: 'enum',
    options: ['left', 'center', 'right'],
  },

  supportersColor('#sup-background-color', 'supporters.overlay.background.color', 'Couleur du fond'),
  {
    selector: '#sup-background-opacity',
    path: 'supporters.overlay.background.opacity',
    label: 'Opacité du fond',
    hint: '0 laisse voir la scène à travers le panneau, 1 la masque.',
    view: SUPPORTERS_VIEW,
    kind: 'number',
    min: 0,
    max: 1,
    slider: true,
  },
  supportersPixels('#sup-background-radius', 'supporters.overlay.background.radius', 'Arrondi des coins', 0, 200),

  supportersToggle('#sup-shadow-enabled', 'supporters.overlay.shadow.enabled', 'Ombre portée'),
  supportersColor('#sup-shadow-color', 'supporters.overlay.shadow.color', 'Couleur de l’ombre'),
  supportersPixels('#sup-shadow-blur', 'supporters.overlay.shadow.blur', 'Flou', 0, 100),
  supportersPixels('#sup-shadow-offset-x', 'supporters.overlay.shadow.offsetX', 'Décalage horizontal', -50, 50),
  supportersPixels('#sup-shadow-offset-y', 'supporters.overlay.shadow.offsetY', 'Décalage vertical', -50, 50),

  supportersToggle('#sup-outline-enabled', 'supporters.overlay.outline.enabled', 'Contour des lettres'),
  supportersColor('#sup-outline-color', 'supporters.overlay.outline.color', 'Couleur du contour'),
  supportersPixels('#sup-outline-width', 'supporters.overlay.outline.width', 'Épaisseur', 0, 20),

  supportersToggle('#sup-glow-enabled', 'supporters.overlay.glow.enabled', 'Halo'),
  supportersColor('#sup-glow-color', 'supporters.overlay.glow.color', 'Couleur du halo'),
  supportersPixels('#sup-glow-radius', 'supporters.overlay.glow.radius', 'Rayon', 0, 100),
];

export const ADMIN_FIELDS: readonly AdminField[] = [
  ...REWARD_FIELDS,
  ...GOAL_FIELDS,
  ...SUPPORTERS_FIELDS,
  ...APPEARANCE_FIELDS,
  ...TWITCH_FIELDS,
  ...SETTINGS_FIELDS,
];

export function fieldsOf(view: FieldViewId): readonly AdminField[] {
  return ADMIN_FIELDS.filter((field) => field.view === view);
}

// Un préfixe terminé par un point couvre un sous-arbre ; sans point final, il désigne une feuille
// et rien d'autre.
const GROUPS: readonly (readonly [string, string])[] = [
  ['rewards.sub.', 'Abonnements'],
  ['rewards.resub.', 'Réabonnements'],
  ['rewards.gift.', 'Sub offerts'],
  ['rewards.bits.', 'Bits'],
  ['rewards.happyHourRewards.sub.', 'Happy Hour · Abonnements'],
  ['rewards.happyHourRewards.resub.', 'Happy Hour · Réabonnements'],
  ['rewards.happyHourRewards.gift.', 'Happy Hour · Sub offerts'],
  ['rewards.happyHourRewards.bits.', 'Happy Hour · Bits'],
  ['rewards.chatCommand.', 'Commande de chat'],

  // Tout ce qui n'est pas comptage dans `goals.` est l'apparence de la page /goal. Une feuille de
  // comptage ajoutée plus tard tombera dans « Divers », et le garde-fou la signalera — c'est voulu.
  ['goals.points.sub.', 'Points · Abonnements'],
  ['goals.points.resub.', 'Points · Réabonnements'],
  ['goals.points.gift.', 'Points · Sub offerts'],
  ['goals.subWeights.sub.', 'Subs · Abonnements'],
  ['goals.subWeights.resub.', 'Subs · Réabonnements'],
  ['goals.subWeights.gift.', 'Subs · Sub offerts'],
  ['goals.unitLabel', 'Unité'],
  ['goals.overlay.bar.', 'Barre'],
  ['goals.overlay.shadow.', 'Ombre du texte'],
  ['goals.overlay.outline.', 'Contour du texte'],
  ['goals.overlay.glow.', 'Halo du texte'],
  ['goals.overlay.gradient.', 'Dégradé du texte et de la barre'],
  ['goals.overlay.announce.', 'Annonce d’un palier'],
  ['goals.overlay.', 'Texte'],

  ['supporters.recent.', 'Derniers soutiens'],
  ['supporters.top.', 'Top contributeurs'],
  ['supporters.overlay.background.', 'Fond du panneau'],
  ['supporters.overlay.shadow.', 'Ombre des lignes'],
  ['supporters.overlay.outline.', 'Contour des lignes'],
  ['supporters.overlay.glow.', 'Halo des lignes'],
  ['supporters.overlay.', 'Police et couleurs'],

  ['overlay.gradient.', 'Dégradé'],
  ['overlay.frame.', 'Cadre'],
  ['overlay.shadow.', 'Ombre portée'],
  ['overlay.outline.', 'Contour'],
  ['overlay.glow.', 'Halo'],
  ['overlay.animation.', 'Animation'],
  ['overlay.toast.', 'Bulles d’annonce'],
  ['overlay.elapsed.', 'Temps écoulé'],
  ['overlay.', 'Texte du compteur'],

  ['twitch.', 'Connexion et souscriptions'],

  ['app.', 'Application'],

  ['counter.', 'Compteur'],
  ['server.', 'Serveur local'],
];

function covers(prefix: string, path: string): boolean {
  return prefix.endsWith('.') ? path.startsWith(prefix) : path === prefix;
}

export function groupsOf(view: FieldViewId): readonly string[] {
  const seen: string[] = [];

  for (const [prefix, label] of GROUPS) {
    const matches = ADMIN_FIELDS.some(
      (field) => field.view === view && groupOf(field.path) === label && covers(prefix, field.path),
    );
    if (matches && !seen.includes(label)) {
      seen.push(label);
    }
  }

  return seen;
}

export type GoalMode = 'points' | 'subs';

// Chaque mode de la barre a sa table de poids ; l'autre n'a pas à encombrer la vue.
const GOAL_MODE_PREFIXES: Readonly<Record<GoalMode, string>> = {
  points: 'goals.points.',
  subs: 'goals.subWeights.',
};

/** Les groupes de la vue Objectifs à montrer quand la barre est dans ce mode. */
export function goalGroupsFor(mode: GoalMode): readonly string[] {
  const hidden = Object.entries(GOAL_MODE_PREFIXES)
    .filter(([candidate]) => candidate !== mode)
    .map(([, prefix]) => prefix);

  const shown = new Set(
    fieldsOf('goals')
      .filter((field) => !hidden.some((prefix) => field.path.startsWith(prefix)))
      .map((field) => groupOf(field.path)),
  );

  return groupsOf('goals').filter((group) => shown.has(group));
}

export function groupOf(path: string): string {
  for (const [prefix, label] of GROUPS) {
    if (covers(prefix, path)) {
      return label;
    }
  }

  return 'Divers';
}
