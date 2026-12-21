/**
 * Deterministic ingredient Label Check (M7 Spec 07).
 *
 * Pure functional core: no store, no network, no model calls. Checks printed
 * ingredient text against personal EU-14 allergen rules, reproductive
 * life-phase rules, custom watch-list words (such as maltitol or inulin), and
 * optional Wave 2 shared household allergy profiles.
 *
 * STRICT TWO-STATE CONTRACT: this evaluator NEVER returns a "safe" badge or
 * status. Either it reports matched ingredients (`found`) or it states plainly
 * that nothing matched in the readable text and that this is not a safety
 * check (`none_found_unchecked`).
 */
import { PREGNANCY_CATEGORIES, type Allergen, type PregnancyCategory } from '#app/services/vision/schema';
import type { ReproductiveStatus } from '#app/lib/local-store/schema';

/** Common sugar-alcohol and gut watch-list quick picks offered in settings. */
export const SUGGESTED_LABEL_WATCH_TERMS = [
  'maltitol',
  'sorbitol',
  'xylitol',
  'erythritol',
  'isomalt',
  'inulin',
  'chicory',
  'polydextrose',
  'carrageenan',
] as const;

/** Multi-language deterministic synonym table for EU-14 allergens (en, de, fr, it, es, tr). */
const ALLERGEN_TERMS = {
  gluten: [
    'gluten',
    'wheat',
    'weizen',
    'roggen',
    'gerste',
    'dinkel',
    'hafer',
    'rye',
    'barley',
    'spelt',
    'blé',
    'ble',
    'seigle',
    'orge',
    'grano',
    'frumento',
    'trigo',
    'cebada',
    'centeno',
    'buğday',
    'bugday',
    'arpa',
    'çavdar',
    'cavdar',
    'semolina',
    'durum',
    'kamut',
    'einkorn',
    'emmer',
  ],
  crustaceans: [
    'crustacean',
    'shrimp',
    'prawn',
    'crab',
    'lobster',
    'crayfish',
    'krebstier',
    'garnele',
    'krabbe',
    'hummer',
    'crustacé',
    'crevette',
    'crostacei',
    'gamberi',
    'crustáceo',
    'gamba',
    'langostino',
    'karides',
    'yengeç',
    'istakoz',
  ],
  eggs: [
    'egg',
    'eggs',
    'egg white',
    'egg yolk',
    'albumin',
    'ovotransferrin',
    'ei',
    'eier',
    'eigelb',
    'eiweiß',
    'eiweiss',
    'hühnerei',
    'oeuf',
    'œuf',
    'uovo',
    'uova',
    'huevo',
    'yumurta',
  ],
  fish: [
    'fish',
    'salmon',
    'tuna',
    'cod',
    'anchovy',
    'sardine',
    'mackerel',
    'fisch',
    'lachs',
    'thunfisch',
    'kabeljau',
    'sardelle',
    'poisson',
    'pesce',
    'pescado',
    'balık',
    'balik',
  ],
  peanuts: [
    'peanut',
    'peanuts',
    'arachis',
    'erdnuss',
    'erdnüsse',
    'erdnuesse',
    'arachide',
    'cacahuète',
    'arachidi',
    'cacahuete',
    'maní',
    'yer fıstığı',
    'yer fistigi',
  ],
  soybeans: [
    'soy',
    'soya',
    'soybean',
    'soja',
    'sojalecithin',
    'soy lecithin',
    'tofu',
    'edamame',
    'miso',
    'tempeh',
    'soia',
    'soya lesitini',
  ],
  milk: [
    'milk',
    'lactose',
    'whey',
    'casein',
    'caseinate',
    'butter',
    'cream',
    'cheese',
    'yogurt',
    'yoghurt',
    'skimmed milk',
    'milch',
    'laktose',
    'molke',
    'kasein',
    'sahne',
    'käse',
    'kaese',
    'joghurt',
    'lait',
    'crème',
    'fromage',
    'latte',
    'panna',
    'formaggio',
    'leche',
    'nata',
    'queso',
    'süt',
    'sut',
    'peynir',
    'yoğurt',
    'krema',
  ],
  nuts: [
    'almond',
    'hazelnut',
    'walnut',
    'cashew',
    'pecan',
    'pistachio',
    'macadamia',
    'brazil nut',
    'tree nut',
    'mandel',
    'haselnuss',
    'walnuss',
    'pistazie',
    'schalenfrüchte',
    'schalenfruechte',
    'amande',
    'noisette',
    'noix',
    'mandorla',
    'nocciola',
    'almendra',
    'avellana',
    'nuez',
    'badem',
    'fındık',
    'findik',
    'ceviz',
    'antep fıstığı',
    'kaju',
  ],
  celery: ['celery', 'celeriac', 'sellerie', 'céleri', 'celeri', 'sedano', 'apio', 'kereviz'],
  mustard: ['mustard', 'senf', 'moutarde', 'senape', 'mostaza', 'hardal'],
  sesame: ['sesame', 'tahini', 'sesam', 'sésame', 'sesamo', 'sésamo', 'susam', 'tahin'],
  sulphites: [
    'sulphite',
    'sulfite',
    'sulphur dioxide',
    'sulfur dioxide',
    'schwefeldioxid',
    'sulfit',
    'sulfite',
    'solfiti',
    'sulfitos',
    'sülfit',
    'e220',
    'e221',
    'e222',
    'e223',
    'e224',
    'e226',
    'e227',
    'e228',
  ],
  lupin: ['lupin', 'lupine', 'lupini', 'altramuz', 'acı bakla'],
  molluscs: [
    'mollusc',
    'mollusk',
    'mussel',
    'oyster',
    'clam',
    'squid',
    'octopus',
    'scallop',
    'weichtier',
    'muschel',
    'tintenfisch',
    'mollusque',
    'moule',
    'huître',
    'molluschi',
    'cozze',
    'molusco',
    'mejillón',
    'midye',
    'kalamar',
    'ahtapot',
  ],
} as const satisfies Record<Allergen, readonly string[]>;

/** Multi-language deterministic synonym table for life-phase cautions. */
const LIFE_PHASE_TERMS = {
  'raw-dairy': ['raw milk', 'unpasteurized', 'unpasteurised', 'rohmilch', 'lait cru', 'latte crudo', 'leche cruda', 'çiğ süt'],
  'soft-cheese': ['brie', 'camembert', 'roquefort', 'gorgonzola', 'blue cheese', 'blausschimmel', 'weichkäse'],
  'raw-meat': ['salami', 'prosciutto', 'parma ham', 'mett', 'tartare', 'carpaccio', 'rohes fleisch', 'rohwurst', 'sucuk'],
  'raw-egg': ['raw egg', 'rohes ei', 'oeuf cru', 'uovo crudo'],
  'raw-fish': ['sushi', 'sashimi', 'ceviche', 'raw fish', 'roher fisch', 'oyster', 'auster'],
  'smoked-fish': ['smoked salmon', 'räucherlachs', 'raeucherlachs', 'gravlax', 'saumon fumé', 'salmone affumicato'],
  'high-mercury-fish': ['swordfish', 'schwertfisch', 'shark', 'hai', 'marlin', 'king mackerel', 'bigeye tuna'],
  'liver-retinol': ['liver', 'leber', 'leberwurst', 'foie', 'fegato', 'hígado', 'karaciğer', 'retinol'],
  alcohol: ['alcohol', 'alkohol', 'ethanol', 'wine', 'wein', 'beer', 'bier', 'rum', 'brandy', 'liqueur', 'likör', 'vodka', 'whisky'],
  caffeine: ['caffeine', 'koffein', 'caféine', 'caffeina', 'cafeína', 'kafein', 'guarana', 'espresso', 'matcha'],
  'raw-sprouts': ['raw sprouts', 'alfalfa sprouts', 'mung bean sprouts', 'rohe sprossen'],
} as const satisfies Record<PregnancyCategory, readonly string[]>;

const LACTATING_CATEGORIES: ReadonlySet<PregnancyCategory> = new Set(['alcohol', 'caffeine', 'high-mercury-fish']);

/** Household profile summary used in Wave 2 household checks (allergies/life-phase only, never private symptoms). */
export interface HouseholdAllergyProfile {
  label: string;
  allergens: readonly Allergen[];
  reproductiveStatus?: ReproductiveStatus | null;
}

export type LabelMatchSource = 'allergen' | 'life_phase' | 'watch_list' | 'household_allergen' | 'household_life_phase';

export interface LabelCheckMatch {
  source: LabelMatchSource;
  rule: string;
  matchedTerm: string;
  memberLabel: string | null;
}

export type LabelCheckVerdict =
  | {
      kind: 'found';
      matches: readonly LabelCheckMatch[];
      summary: string;
    }
  | {
      kind: 'none_found_unchecked';
      matches: readonly [];
      summary: string;
    };

export const LABEL_CHECK_NONE_FOUND_SUMMARY = 'Nothing found in what I could read, this is not a safety check.';

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeText(raw: string): string {
  return raw.toLowerCase().normalize('NFKC');
}

const SHORT_TERM_BOUNDARY_MAX_LENGTH = 3;

/**
 * Matches short terms (<= 3 chars, such as German "ei") on non-letter
 * boundaries so "ei" never triggers inside "weizen" or "protein", while
 * matching longer terms (>= 4 chars, such as "milch" or "weizen") inside
 * compound ingredient words like "Vollmilchpulver" or "Weizenmehl".
 */
function findMatchedTerm(normalizedText: string, terms: readonly string[]): string | null {
  for (const term of terms) {
    const cleaned = normalizeText(term).trim();
    if (cleaned === '') continue;
    if (cleaned.length <= SHORT_TERM_BOUNDARY_MAX_LENGTH) {
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(cleaned)}([^\\p{L}\\p{N}]|$)`, 'u');
      if (pattern.test(normalizedText)) return term;
      continue;
    }
    if (normalizedText.includes(cleaned)) return term;
  }
  return null;
}

function activeLifePhaseCategories(status: ReproductiveStatus | null | undefined): readonly PregnancyCategory[] {
  if (status === 'pregnant') return PREGNANCY_CATEGORIES;
  if (status === 'lactating') return [...LACTATING_CATEGORIES];
  return [];
}

/**
 * Evaluates raw ingredient text deterministically against personal rules and
 * optional Wave 2 household allergy profiles.
 */
export function evaluateLabelText({
  ingredientsText,
  allergens,
  reproductiveStatus = null,
  watchList = [],
  householdProfiles = [],
}: {
  ingredientsText: string;
  allergens: readonly Allergen[];
  reproductiveStatus?: ReproductiveStatus | null;
  watchList?: readonly string[];
  householdProfiles?: readonly HouseholdAllergyProfile[];
}): LabelCheckVerdict {
  const normalized = normalizeText(ingredientsText);
  if (normalized.trim() === '') {
    return { kind: 'none_found_unchecked', matches: [], summary: LABEL_CHECK_NONE_FOUND_SUMMARY };
  }

  const matches: LabelCheckMatch[] = [];
  const seen = new Set<string>();
  const pushUnique = (entry: LabelCheckMatch): void => {
    const key = `${entry.source}:${entry.rule}:${entry.memberLabel ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(entry);
  };

  for (const allergen of allergens) {
    const hit = findMatchedTerm(normalized, ALLERGEN_TERMS[allergen]);
    if (hit !== null) {
      pushUnique({ source: 'allergen', rule: allergen, matchedTerm: hit, memberLabel: null });
    }
  }

  for (const category of activeLifePhaseCategories(reproductiveStatus)) {
    const hit = findMatchedTerm(normalized, LIFE_PHASE_TERMS[category]);
    if (hit !== null) {
      pushUnique({ source: 'life_phase', rule: category, matchedTerm: hit, memberLabel: null });
    }
  }

  for (const term of watchList) {
    const cleaned = term.trim();
    if (cleaned === '') continue;
    const hit = findMatchedTerm(normalized, [cleaned]);
    if (hit !== null) {
      pushUnique({ source: 'watch_list', rule: cleaned.toLowerCase(), matchedTerm: hit, memberLabel: null });
    }
  }

  for (const member of householdProfiles) {
    for (const allergen of member.allergens) {
      const hit = findMatchedTerm(normalized, ALLERGEN_TERMS[allergen]);
      if (hit !== null) {
        pushUnique({
          source: 'household_allergen',
          rule: allergen,
          matchedTerm: hit,
          memberLabel: member.label,
        });
      }
    }
    for (const category of activeLifePhaseCategories(member.reproductiveStatus)) {
      const hit = findMatchedTerm(normalized, LIFE_PHASE_TERMS[category]);
      if (hit !== null) {
        pushUnique({
          source: 'household_life_phase',
          rule: category,
          matchedTerm: hit,
          memberLabel: member.label,
        });
      }
    }
  }

  if (matches.length === 0) {
    return { kind: 'none_found_unchecked', matches: [], summary: LABEL_CHECK_NONE_FOUND_SUMMARY };
  }

  const labels = matches.map((entry) =>
    entry.memberLabel ? `${entry.rule} (${entry.memberLabel}, "${entry.matchedTerm}")` : `${entry.rule} ("${entry.matchedTerm}")`,
  );
  return {
    kind: 'found',
    matches,
    summary: `Found ${labels.join(', ')}.`,
  };
}
