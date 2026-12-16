// The Experience and "About you, for your partner" answers from swap sign-up. Both are saved on the
// person's profile and filled in next time. Makers see About you; managers and helpers see both.

/** Free-text answers are typed by participants; this is the most we keep. */
export const TEXT_MAX = 300;
export const TREAT_MAX = 100;

export const STYLES = ['modern', 'scrappy', 'minimal', 'bright', 'low volume', 'other'] as const;
export type Style = (typeof STYLES)[number];

export type Experience = { otherSwaps: string; comfortableTechniques: boolean; styles: Style[]; styleOther: string | null };

export type About = {
  pinterest: string | null;
  fabricDesigners: string;
  patternDesigners: string;
  favoriteColors: string;
  favoriteTreat: string;
  allergies: string;
  pets: string;
  sewingMachine: string | null;
  dislikes: string;
};

const tidy = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A required free-text answer, or an error naming `what`. */
function text(v: unknown, what: string, max = TEXT_MAX): string | { error: string } {
  const s = tidy(v);
  if (!s) return { error: `Please answer: ${what}` };
  if (s.length > max) return { error: `Please keep "${what}" under ${max} letters.` };
  return s;
}

/** An optional free-text answer (blank is null), or an error. */
function optional(v: unknown, what: string): string | null | { error: string } {
  const s = tidy(v);
  if (!s) return null;
  if (s.length > TEXT_MAX) return { error: `Please keep "${what}" under ${TEXT_MAX} letters.` };
  return s;
}

const failed = (v: unknown): v is { error: string } => !!v && typeof v === 'object' && 'error' in v;

export function validateExperience(input: unknown): Experience | { error: string } {
  const b = obj(input);
  const otherSwaps = text(b.otherSwaps, 'Have you participated in other online swaps?');
  if (failed(otherSwaps)) return otherSwaps;
  if (typeof b.comfortableTechniques !== 'boolean') {
    return { error: 'Please tell us whether you are comfortable with binding, foundation paper piecing and English paper piecing.' };
  }
  const raw = Array.isArray(b.styles) ? b.styles : [];
  if (raw.some((s) => !STYLES.includes(s as Style))) return { error: "That isn't one of the styles." };
  const styles = STYLES.filter((s) => raw.includes(s));
  if (styles.length === 0) return { error: 'Please tick at least one style.' };
  let styleOther: string | null = null;
  if (styles.includes('other')) {
    const other = text(b.styleOther, 'your other style', 100);
    if (failed(other)) return other;
    styleOther = other;
  }
  return { otherSwaps, comfortableTechniques: b.comfortableTechniques, styles, styleOther };
}

/** A Pinterest username or a link to a profile or board, tidied. Blank is null. */
export function cleanPinterest(v: unknown): string | null | { error: string } {
  const s = tidy(v);
  if (!s) return null;
  if (s.length > TEXT_MAX) return { error: 'That Pinterest link is too long.' };
  const name = s.replace(/^@/, '');
  if (/^[A-Za-z0-9_.-]{1,50}$/.test(name)) return name;
  try {
    const url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (/(^|\.)pinterest\.[a-z.]+$/i.test(url.hostname) || url.hostname.toLowerCase() === 'pin.it') {
      url.protocol = 'https:';
      return url.toString();
    }
  } catch {
    // Falls through to the error.
  }
  return { error: 'Please give your Pinterest username or a link to your Pinterest board.' };
}

/** A link for a saved Pinterest answer. */
export function pinterestUrl(saved: string | null | undefined): string | null {
  if (!saved) return null;
  return saved.startsWith('https://') ? saved : `https://www.pinterest.com/${encodeURIComponent(saved)}/`;
}

export function validateAbout(input: unknown): About | { error: string } {
  const b = obj(input);
  const pinterest = cleanPinterest(b.pinterest);
  if (failed(pinterest)) return pinterest;
  const fields = [
    ['fabricDesigners', 'Who are your favorite fabric designers?'],
    ['patternDesigners', 'Who are your favorite pattern designers or favorite patterns?'],
    ['favoriteColors', 'Favorite colors?'],
    ['favoriteTreat', 'Favorite sweet treats?'],
    ['allergies', 'Do you have any allergies?'],
    ['pets', 'Do you have pets?'],
    ['dislikes', "Is there anything you don't want?"],
  ] as const;
  const out: Record<string, string> = {};
  for (const [key, what] of fields) {
    const v = text(b[key], what, key === 'favoriteTreat' ? TREAT_MAX : TEXT_MAX);
    if (failed(v)) return v;
    out[key] = v;
  }
  const sewingMachine = optional(b.sewingMachine, 'What sewing machine do you use?');
  if (failed(sewingMachine)) return sewingMachine;
  return { pinterest, sewingMachine, ...(out as Omit<About, 'pinterest' | 'sewingMachine'>) };
}

/** Profile columns for the two sections. */
export function experienceColumns(x: Experience) {
  return { OtherSwaps: x.otherSwaps, ComfortableTechniques: x.comfortableTechniques, Styles: x.styles, StyleOther: x.styleOther };
}

export function aboutColumns(a: About) {
  return {
    Pinterest: a.pinterest,
    FabricDesigners: a.fabricDesigners,
    PatternDesigners: a.patternDesigners,
    FavoriteColors: a.favoriteColors,
    FavoriteTreat: a.favoriteTreat,
    Allergies: a.allergies,
    Pets: a.pets,
    SewingMachine: a.sewingMachine,
    Dislikes: a.dislikes,
  };
}

type ProfileFields = {
  OtherSwaps?: string | null;
  ComfortableTechniques?: boolean | null;
  Styles?: string[] | null;
  StyleOther?: string | null;
  Pinterest?: string | null;
  FabricDesigners?: string | null;
  PatternDesigners?: string | null;
  FavoriteColors?: string | null;
  FavoriteTreat?: string | null;
  Allergies?: string | null;
  Pets?: string | null;
  SewingMachine?: string | null;
  Dislikes?: string | null;
};

/** Experience as the API sends it, or null for people who signed up before we asked. */
export function experienceView(p: ProfileFields | null | undefined): Experience | null {
  if (!p?.OtherSwaps) return null;
  return {
    otherSwaps: p.OtherSwaps,
    comfortableTechniques: p.ComfortableTechniques ?? false,
    styles: (p.Styles ?? []) as Style[],
    styleOther: p.StyleOther ?? null,
  };
}

/**
 * About you as the API sends it, or null for people who never answered. People who joined before
 * the section existed may have only a favorite treat; the other answers are then empty strings.
 */
export function aboutView(p: ProfileFields | null | undefined): (About & { pinterestUrl: string | null }) | null {
  if (!p?.FavoriteTreat && !p?.FabricDesigners) return null;
  return {
    pinterest: p.Pinterest ?? null,
    pinterestUrl: pinterestUrl(p.Pinterest),
    fabricDesigners: p.FabricDesigners ?? '',
    patternDesigners: p.PatternDesigners ?? '',
    favoriteColors: p.FavoriteColors ?? '',
    favoriteTreat: p.FavoriteTreat ?? '',
    allergies: p.Allergies ?? '',
    pets: p.Pets ?? '',
    sewingMachine: p.SewingMachine ?? null,
    dislikes: p.Dislikes ?? '',
  };
}

/** Labels for each style, as the page and CSV show them. */
export function styleLabels(x: Experience): string {
  return x.styles.map((s) => (s === 'other' ? (x.styleOther ?? 'other') : s)).join(', ');
}
