export type Swap = {
  swapId: string;
  title: string;
  description: string;
  makingDeadline: string;
  partnersAnnounced: string;
  shipBy: string;
  signUpOpens: string;
  signUpCloses: string;
  /** The swap's post with its rules. When set, people tick that they've read it to join. */
  rulesPostUrl: string | null;
  /** What to put in the progress post (due on makingDeadline). Makers are emailed it that day. May be empty. */
  progressPostDirections: string;
  /** When the progress post reminders went out, or null. */
  progressPostEmailedAt: string | null;
  /** When the ship-by day reminders went out, or null. */
  shipReminderEmailedAt: string | null;
  /** Only on a single swap's page. `correct` is only sent to people who can edit the swap. */
  rulesQuestions?: RulesQuestion[];
  /** When the manager published who makes for whom, or null. */
  makersPublishedAt: string | null;
  /** How many have signed up. Only sent to the swap's managers and admins, on swap lists. */
  swapperCount?: number;
};

/** 'YYYY-MM-DD' to 'March 5, 2026'. Built from the parts so the timezone can't shift the day. */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

export const DATE_FIELDS = [
  ['signUpOpens', 'Sign-up opens'],
  ['signUpCloses', 'Sign-up closes'],
  ['partnersAnnounced', 'Partners announced'],
  ['makingDeadline', 'Progress post'],
  ['shipBy', 'Ship by'],
] as const;

/** A multiple-choice question people must answer right to join. Every choice correct means any answer is fine. */
export type RulesQuestion = { id?: string; prompt: string; choices: string[]; correct?: string[] };

/** A starting point for new swaps (the Galentine's swap). The manager edits the dates. */
export const DEFAULT_RULES_QUESTIONS: RulesQuestion[] = [
  {
    prompt: 'When do you mail your package?',
    choices: ['February 2', 'February 9', 'February 11', 'February 14'],
    correct: ['February 11'],
  },
  { prompt: 'Can you mail your package early?', choices: ['Yes', 'No'], correct: ['No'] },
  {
    prompt: 'When is your check-in post due?',
    choices: ['February 2', 'February 9', 'February 11', 'February 14'],
    correct: ['February 2'],
  },
  {
    prompt: 'How long do you have to confirm your partner?',
    choices: ['12 hours', '24 hours', '48 hours', 'One week'],
    correct: ['24 hours'],
  },
  {
    prompt: 'Who would you fight: 100 duck-size horses or 1 horse-size duck?',
    choices: ['100 duck-size horses', '1 horse-size duck'],
    correct: ['100 duck-size horses', '1 horse-size duck'],
  },
];

export const STYLES = [
  ['modern', 'Modern'],
  ['scrappy', 'Scrappy'],
  ['minimal', 'Minimal'],
  ['bright', 'Bright'],
  ['low volume', 'Low volume'],
  ['other', 'Other'],
] as const;
export type Style = (typeof STYLES)[number][0];

export type Experience = { otherSwaps: string; comfortableTechniques: boolean; styles: Style[]; styleOther: string | null };

/** What someone told their maker about themselves. */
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

/** As the API sends it, with a link for the Pinterest answer. */
export type AboutView = About & { pinterestUrl: string | null };

export const styleText = (x: Experience) =>
  x.styles.map((s) => (s === 'other' ? (x.styleOther ?? 'Other') : STYLES.find(([k]) => k === s)?.[1] ?? s)).join(', ');

export type SignUpStatus = 'upcoming' | 'open' | 'closed';

/** Someone a member makes for, or who makes for them. */
export type Person = { userId: string; name: string; instagramHandle: string | null };

/** A package the maker has sent. `trackingUrl` is null when the carrier is "Other". */
export type Shipment = { shippedAt: string; carrier: string; trackingNumber: string; trackingUrl: string | null };

/** The other end of a pairing, whether the maker has confirmed it, and its tracking once shipped. */
export type Paired = Person & { confirmed: boolean; shipped: Shipment | null };

/** A participant as the swap's managers see them. Skill, pod and pairings are never shown to participants. */
export type SwapMember = {
  userId: string;
  email: string;
  displayName: string | null;
  name: string;
  joinedAt: string;
  instagramHandle: string | null;
  instagramConfirmed: boolean;
  /** Left out for helpers, who don't see skill. */
  skillLevel?: number | null;
  pod: { podId: string; name: string };
  country: string | null;
  region: string | null;
  city: string | null;
  /** Formatted for reading, like +1 201 555 0123. */
  phone: string | null;
  /** null for people who joined before we asked. */
  shipsInternationally: boolean | null;
  experience: Experience | null;
  about: AboutView | null;
  /** null for people who joined before we asked. */
  volunteer: { guardian: boolean; angel: boolean } | null;
  /** The choice picked for each rules question, by question id. */
  rulesAnswers: Record<string, string>;
  agreedToRulesAt: string | null;
  makingFor: Paired[];
  madeBy: Paired[];
  /** The last confirmation reminder this person was sent for this swap. */
  lastRemindedAt: string | null;
  /** The last shipping reminder this person was sent for this swap. */
  lastShipRemindedAt: string | null;
};

export type Pod = { podId: string; name: string; count: number };

/** The Default pod holds everyone not put in another pod. */
export const DEFAULT_POD = 'default';

export const MAX_RECIPIENTS = 5;

export const SKILL_LEVELS: [number, string][] = [
  [1, '1 - Beginner'],
  [2, '2'],
  [3, '3'],
  [4, '4'],
  [5, '5 - Expert'],
];

export type MemberFilters = {
  pod?: string;
  exceptPod?: string;
  q?: string;
  country?: string;
  region?: string;
  skill?: string;
  needs?: 'maker' | 'recipient' | 'confirmation' | 'shipping';
  ships?: 'yes' | 'no' | 'unknown';
  volunteer?: 'guardian' | 'angel';
};

/** How the caller sees a swap's people: a manager sees everything; a helper sees their pods, read-only, without skill. */
export type Access = { role: 'manager' } | { role: 'helper'; podIds: string[] };

export type MembersPage = { members: SwapMember[]; total: number; nextCursor: string | null; access?: Access };

/** A swap the caller helps with, as /api/me/swaps lists it. */
export type HelpingSwap = Swap & { podCount: number };

export function membersUrl(swapId: string, filters: MemberFilters & { after?: string; limit?: number } = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== '') params.set(k, String(v));
  const qs = params.toString();
  return `/api/swaps/${swapId}/members${qs ? `?${qs}` : ''}`;
}

/** An ISO timestamp as 'March 5, 2026'. */
export const formatTimestamp = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

/** How many people in plain words: '1 person', '3 people'. */
export const people = (n: number) => (n === 1 ? '1 person' : `${n} people`);

/** Where a manager stands before and after publishing makers (GET …/publish). */
export type PublishSummary = {
  publishedAt: string | null;
  partnersAnnounced: string;
  participants: number;
  withoutRecipient: number;
  withoutMaker: number;
  pairings: number;
  pairingsConfirmed: number;
  makers: number;
  makersConfirmed: number;
  pairingsShipped: number;
  /** Makers who have shipped to everyone they make for. */
  makersShipped: number;
  /** Once published: the emails telling makers, still going out (pending), sent, or failed. */
  publishEmails: { pending: number; sent: number; failed: number } | null;
};

export const MAX_REMINDERS_PER_BATCH = 50;

export const instagramUrl = (handle: string) => `https://www.instagram.com/${handle}/`;

/** The carriers a maker can pick. The API builds the tracking links. */
export const CARRIERS = [
  ['usps', 'USPS'],
  ['ups', 'UPS'],
  ['fedex', 'FedEx'],
  ['dhl', 'DHL'],
  ['canadapost', 'Canada Post'],
  ['purolator', 'Purolator'],
  ['canpar', 'Canpar Express'],
  ['other', 'Other'],
] as const;

export const carrierLabel = (id: string) => CARRIERS.find(([c]) => c === id)?.[1] ?? id;

/**
 * A likely carrier from the tracking number's format, to pre-select for the maker. Only a guess:
 * some formats are shared (Purolator and FedEx both use 12 digits), so the maker can change it.
 */
export function guessCarrier(input: string): string {
  const n = input.toUpperCase().replace(/[\s-]+/g, '');
  if (/^1Z[A-Z0-9]{16}$/.test(n)) return 'ups';
  if (/^[A-Z]{2}\d{9}CA$/.test(n)) return 'canadapost';
  if (/^[A-Z]{2}\d{9}US$/.test(n) || /^9\d{19,21}$/.test(n)) return 'usps';
  if (/^\d{16}$/.test(n)) return 'canadapost';
  if (/^\d{10}$/.test(n)) return 'dhl';
  if (/^(\d{12}|\d{15})$/.test(n)) return 'fedex';
  return '';
}
