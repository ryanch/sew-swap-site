import type { Timestamp } from '@google-cloud/firestore';
import type { AuthUser } from '../auth/users';
import { hasRole } from '../auth/roles';
import { col, db, memberId, toIso } from '../db/firestore';
import type { RulesQuestionDoc } from './rules';

/** The `swaps/{SwapId}` doc. Dates are stored as YYYY-MM-DD strings, which is what the API sends. */
export type SwapDoc = {
  SwapId: string;
  Title: string;
  Description: string;
  MakingDeadline: string;
  PartnersAnnounced: string;
  ShipBy: string;
  SignUpOpens: string;
  SignUpCloses: string;
  /** The swap's post with its rules. When set, people must agree to them to join. */
  RulesPostUrl?: string | null;
  RulesQuestions?: RulesQuestionDoc[];
  /** What to put in the progress post (due on MakingDeadline). Emailed to makers that day. */
  ProgressPostDirections?: string;
  /** When the progress post reminders last went out (set by jobs/progressPosts.ts). */
  ProgressPostEmailedAt?: Timestamp | null;
  /** When the ship-by day reminders went out (set by jobs/shipReminders.ts). */
  ShipReminderEmailedAt?: Timestamp | null;
  MakersPublishedAt: Timestamp | null;
  MakersPublishedBy: string | null;
  CreatedBy: string;
  CreatedAt: Timestamp;
  UpdatedAt: Timestamp;
};

export function toSwap(doc: SwapDoc) {
  return {
    swapId: doc.SwapId,
    title: doc.Title,
    description: doc.Description,
    makingDeadline: doc.MakingDeadline,
    partnersAnnounced: doc.PartnersAnnounced,
    shipBy: doc.ShipBy,
    signUpOpens: doc.SignUpOpens,
    signUpCloses: doc.SignUpCloses,
    rulesPostUrl: doc.RulesPostUrl ?? null,
    progressPostDirections: doc.ProgressPostDirections ?? '',
    progressPostEmailedAt: toIso(doc.ProgressPostEmailedAt),
    shipReminderEmailedAt: toIso(doc.ShipReminderEmailedAt),
    // Until then, nobody but the swap's managers can see who makes for whom.
    makersPublishedAt: toIso(doc.MakersPublishedAt),
  };
}

/** Newest sign-up first, then by title. */
export function bySignUpOpens(a: SwapDoc, b: SwapDoc) {
  if (a.SignUpOpens !== b.SignUpOpens) return a.SignUpOpens < b.SignUpOpens ? 1 : -1;
  return a.Title < b.Title ? -1 : a.Title > b.Title ? 1 : 0;
}

export async function getSwapDoc(swapId: string) {
  const snap = await col.swaps.doc(swapId).get();
  return snap.exists ? (snap.data() as SwapDoc) : null;
}

export async function getSwap(swapId: string) {
  const doc = await getSwapDoc(swapId);
  return doc ? toSwap(doc) : null;
}

/**
 * Admins manage every swap; everyone else only swaps where they are a manager or a super helper.
 * Super helpers can do everything a manager can except delete the swap (see `canDelete`).
 */
export async function canManage(user: AuthUser, swapId: string): Promise<boolean> {
  if (hasRole(user, 'admin')) return true;
  const [manager, helper] = await db.getAll(
    col.swapMembers.doc(memberId(swapId, user.userId, 'manager')),
    col.swapMembers.doc(memberId(swapId, user.userId, 'helper')),
  );
  return manager.exists || isSuper(helper.data() as HelperDoc | undefined);
}

/** Only admins and the swap's own managers can delete it: super helpers can't. */
export async function canDelete(user: AuthUser, swapId: string): Promise<boolean> {
  if (hasRole(user, 'admin')) return true;
  return (await col.swapMembers.doc(memberId(swapId, user.userId, 'manager')).get()).exists;
}

/**
 * The `swapMembers` doc of a helper: the pods they look after (`'default'` is the Default pod).
 * A super helper (`Super`) runs the whole swap like a manager, so their `PodIds` don't matter.
 */
export type HelperDoc = {
  SwapId: string;
  UserId: string;
  Role: 'helper';
  PodIds: string[];
  Super?: boolean;
  AddedBy: string;
  InviteId: string;
  CreatedAt: Timestamp;
};

export const isSuper = (h: { Super?: boolean } | undefined | null) => h?.Super === true;

/** How someone may see a swap's people: as a manager (everything), or as a helper (only their pods, no skill). */
export type SwapAccess = { kind: 'manager' } | { kind: 'helper'; userId: string; podIds: Set<string> };

export async function swapAccess(user: AuthUser, swapId: string): Promise<SwapAccess | null> {
  if (hasRole(user, 'admin')) return { kind: 'manager' };
  const [manager, helper] = await db.getAll(
    col.swapMembers.doc(memberId(swapId, user.userId, 'manager')),
    col.swapMembers.doc(memberId(swapId, user.userId, 'helper')),
  );
  if (manager.exists) return { kind: 'manager' };
  if (helper.exists) {
    if (isSuper(helper.data() as HelperDoc)) return { kind: 'manager' };
    const podIds = (helper.data() as HelperDoc).PodIds ?? [];
    if (podIds.length) return { kind: 'helper', userId: user.userId, podIds: new Set(podIds) };
  }
  return null;
}

export const swapParamsSchema = {
  type: 'object',
  required: ['swapId'],
  properties: { swapId: { type: 'string', maxLength: 36 } },
} as const;
