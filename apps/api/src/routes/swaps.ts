import { randomUUID } from 'node:crypto';
import type { Timestamp } from '@google-cloud/firestore';
import type { FastifyInstance } from 'fastify';
import type { AuthUser } from '../auth/users';
import { requireAuth } from '../auth/plugin';
import { hasRole, requireRole } from '../auth/roles';
import { config } from '../config';
import { col, db, getMany, inTransaction, memberId, now, Problem, rows, todayUtc, toIso } from '../db/firestore';
import type { ProfileDoc } from '../db/people';
import { validateAddress } from '../profile/address';
import { validatePhone } from '../profile/phone';
import { toShipment, type Shipment } from '../shipping/tracking';
import { bySignUpOpens, canDelete, canManage, getSwap, getSwapDoc, isSuper, swapParamsSchema, toSwap, type SwapDoc } from '../swaps/access';
import { aboutColumns, experienceColumns, validateAbout, validateExperience } from '../profile/about';
import { gradeRules, rulesView, validateRulesQuestions } from '../swaps/rules';
import { addressColumns, extraColumns, validateShips } from './profile';
import { sendUserMail } from '../email/mailer';
import { signupReceivedEmail } from '../email/templates';

type JoinBody =
  | {
      address?: unknown;
      phone?: unknown;
      shipsInternationally?: unknown;
      instagramPublicConfirmed?: boolean;
      experience?: unknown;
      about?: unknown;
      volunteer?: unknown;
      rules?: unknown;
      agreed?: unknown;
    }
  | undefined;

type SwapBody = {
  title: string;
  description?: string;
  makingDeadline: string;
  partnersAnnounced: string;
  shipBy: string;
  signUpOpens: string;
  signUpCloses: string;
  rulesPostUrl?: string | null;
  rulesQuestions?: unknown;
  progressPostDirections?: string;
};

const dateField = { type: 'string', format: 'date' } as const;
const swapBodySchema = {
  type: 'object',
  required: ['title', 'makingDeadline', 'partnersAnnounced', 'shipBy', 'signUpOpens', 'signUpCloses'],
  additionalProperties: false,
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 200 },
    description: { type: 'string', maxLength: 5000 },
    makingDeadline: dateField,
    partnersAnnounced: dateField,
    shipBy: dateField,
    signUpOpens: dateField,
    signUpCloses: dateField,
    rulesPostUrl: { type: ['string', 'null'], maxLength: 500 },
    // Checked by validateRulesQuestions.
    rulesQuestions: { type: 'array', maxItems: 50 },
    progressPostDirections: { type: 'string', maxLength: 5000 },
  },
} as const;

/** A link to the swap's post, or null. Only https links, since participants open it. */
function cleanPostUrl(v: string | null | undefined): string | null | { error: string } {
  const s = (v ?? '').trim();
  if (!s) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString();
  } catch {
    // Falls through.
  }
  return { error: 'The swap post link should be a web address, like https://example.com/blog/my-swap/.' };
}

/** The checked swap columns, or an error message. ISO dates compare correctly as strings. */
function validate(body: SwapBody) {
  if (!body.title.trim()) return { error: 'Please give the swap a title.' };
  if (body.signUpCloses < body.signUpOpens) return { error: 'Sign-up must close on or after the day it opens.' };
  const postUrl = cleanPostUrl(body.rulesPostUrl);
  if (postUrl && typeof postUrl === 'object') return postUrl;
  const questions = validateRulesQuestions(body.rulesQuestions);
  if ('error' in questions) return questions;
  return { columns: { ...columns(body), RulesPostUrl: postUrl, RulesQuestions: questions } };
}

function columns(body: SwapBody) {
  return {
    Title: body.title.trim(),
    Description: (body.description ?? '').trim(),
    MakingDeadline: body.makingDeadline,
    PartnersAnnounced: body.partnersAnnounced,
    ShipBy: body.shipBy,
    SignUpOpens: body.signUpOpens,
    SignUpCloses: body.signUpCloses,
    ProgressPostDirections: (body.progressPostDirections ?? '').trim(),
  };
}

type MemberDoc = { SwapId: string; UserId: string; Role: string; CreatedAt: Timestamp; PodIds?: string[]; Super?: boolean };
type PackageDoc = { MakerId: string; RecipientId: string; ShippedAt: Timestamp | null; Carrier: string | null; TrackingNumber: string | null };

/** Whether a member doc lets its person run the swap: a manager, or a super helper. */
const runs = (m: MemberDoc) => m.Role === 'manager' || (m.Role === 'helper' && isSuper(m));

/** Swaps the caller is a manager or super helper of (every swap, for admins: `null`). */
async function managedSwapIds(user: AuthUser): Promise<Set<string> | null> {
  if (hasRole(user, 'admin')) return null;
  const snap = await col.swapMembers.where('UserId', '==', user.userId).where('Role', 'in', ['manager', 'helper']).get();
  return new Set(rows<MemberDoc>(snap).filter(runs).map((m) => m.SwapId));
}

/** Sign-up numbers are only for the swap's managers and admins. */
async function toListedSwaps(swaps: SwapDoc[], managed: Set<string> | null) {
  const sorted = [...swaps].sort(bySignUpOpens);
  return Promise.all(
    sorted.map(async (s) => {
      if (managed && !managed.has(s.SwapId)) return toSwap(s);
      const count = await col.swapMembers.where('SwapId', '==', s.SwapId).where('Role', '==', 'participant').count().get();
      return { ...toSwap(s), swapperCount: count.data().count };
    }),
  );
}

/** The two volunteer answers (Swap Guardian and Swap Angel). */
function validateVolunteer(input: unknown): { guardian: boolean; angel: boolean } | { error: string } {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  if (typeof v.guardian !== 'boolean') return { error: 'Please tell us whether you would like to be a Swap Guardian.' };
  if (typeof v.angel !== 'boolean') return { error: 'Please tell us whether you would like to be a Swap Angel.' };
  return { guardian: v.guardian, angel: v.angel };
}

/** 'upcoming', 'open' or 'closed', on today's UTC date. ISO dates compare correctly as strings. */
function signUpStatus(swap: { signUpOpens: string; signUpCloses: string }) {
  const today = todayUtc();
  if (today < swap.signUpOpens) return 'upcoming';
  if (today > swap.signUpCloses) return 'closed';
  return 'open';
}

export async function swapRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const manager = { preHandler: requireRole('swap_manager') };

  app.get('/api/swaps', auth, async (req) => {
    const [swaps, managed] = await Promise.all([col.swaps.get(), managedSwapIds(req.user!)]);
    return { swaps: await toListedSwaps(rows<SwapDoc>(swaps), managed) };
  });

  // For the home page: swaps the caller joined as a participant, swaps they run (as a manager or a
  // super helper), and swaps they help with (with how many pods; a helper whose pods were all
  // deleted has none).
  app.get('/api/me/swaps', auth, async (req) => {
    const members = rows<MemberDoc>(await col.swapMembers.where('UserId', '==', req.user!.userId).get());
    const swaps = await getMany<SwapDoc>(col.swaps, members.map((m) => m.SwapId));
    const list = (keep: (m: MemberDoc) => boolean) => [
      ...new Map(members.filter((m) => keep(m) && swaps.has(m.SwapId)).map((m) => [m.SwapId, swaps.get(m.SwapId)!])).values(),
    ]
      .sort(bySignUpOpens)
      .map(toSwap);
    const helping = members
      .filter((m) => m.Role === 'helper' && !isSuper(m) && swaps.has(m.SwapId))
      .sort((a, b) => bySignUpOpens(swaps.get(a.SwapId)!, swaps.get(b.SwapId)!))
      .map((m) => ({ ...toSwap(swaps.get(m.SwapId)!), podCount: m.PodIds?.length ?? 0 }));
    return { joined: list((m) => m.Role === 'participant'), owned: list(runs), helping };
  });

  app.get('/api/swaps/mine', manager, async (req) => {
    const managed = await managedSwapIds(req.user!);
    const swaps = managed ? [...(await getMany<SwapDoc>(col.swaps, [...managed])).values()] : rows<SwapDoc>(await col.swaps.get());
    return { swaps: await toListedSwaps(swaps, managed) };
  });

  app.get<{ Params: { swapId: string } }>(
    '/api/swaps/:swapId',
    { ...auth, schema: { params: swapParamsSchema } },
    async (req, reply) => {
      const doc = await getSwapDoc(req.params.swapId);
      if (!doc) return reply.code(404).send({ error: 'That swap was not found.' });
      const swap = toSwap(doc);
      const userId = req.user!.userId;
      const [membership, canEdit, deletable, helper] = await Promise.all([
        col.swapMembers.doc(memberId(swap.swapId, userId, 'participant')).get(),
        canManage(req.user!, swap.swapId),
        canDelete(req.user!, swap.swapId),
        col.swapMembers.doc(memberId(swap.swapId, userId, 'helper')).get(),
      ]);
      // Packages on their way to the caller. Only the tracking: who made it stays a surprise.
      let packages: Shipment[] = [];
      if (membership.exists && swap.makersPublishedAt) {
        const snap = await col.assignments.where('SwapId', '==', swap.swapId).where('RecipientId', '==', userId).get();
        packages = rows<PackageDoc>(snap)
          .filter((a) => a.ShippedAt)
          .sort((a, b) => a.ShippedAt!.toMillis() - b.ShippedAt!.toMillis())
          .map((a) => toShipment({ ...a, ShippedAt: toIso(a.ShippedAt) })!);
      }
      return {
        // The answer key only goes to people who can edit the swap; joining grades the answers.
        swap: { ...swap, rulesQuestions: rulesView(doc.RulesQuestions, canEdit) },
        canEdit,
        canDelete: deletable,
        // The pods the caller helps with, or null when they aren't a helper (or are a super helper,
        // who sees everything through canEdit).
        helperPods: helper.exists && !isSuper(helper.data() as MemberDoc) ? ((helper.data() as MemberDoc).PodIds ?? []) : null,
        signUpStatus: signUpStatus(swap),
        membership: membership.exists ? { joinedAt: toIso((membership.data() as MemberDoc).CreatedAt), packages } : null,
      };
    },
  );

  // Joining and leaving act on the caller's own `participant` doc. Any signed-in user may join,
  // including the swap's managers: member docs are keyed by swap, user and role.
  // Joining needs a mailing address, a phone number, a favorite sweet treat and whether they'll ship
  // internationally (all saved to the profile), and a recent passing Instagram check
  // from POST /api/me/instagram/check. If that check couldn't confirm the account is public, the
  // person must say it is (`instagramPublicConfirmed`), and managers see it flagged.
  // The body is checked in the handler so a closed swap answers 403 whatever was sent.
  app.put<{ Params: { swapId: string }; Body: JoinBody }>(
    '/api/swaps/:swapId/membership',
    { ...auth, schema: { params: swapParamsSchema } },
    async (req, reply) => {
      const { swapId } = req.params;
      const userId = req.user!.userId;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const memberRef = col.swapMembers.doc(memberId(swapId, userId, 'participant'));
      const profileRef = col.userProfiles.doc(userId);
      const joined = await inTransaction(reply, async (tx) => {
        const [swapSnap, profileSnap, existing] = await tx.getAll(col.swaps.doc(swapId), profileRef, memberRef);
        if (!swapSnap.exists) throw new Problem('That swap was not found.', 404);
        const swap = swapSnap.data() as SwapDoc;
        if (signUpStatus({ signUpOpens: swap.SignUpOpens, signUpCloses: swap.SignUpCloses }) !== 'open') {
          throw new Problem('Sign-up for this swap is not open.', 403);
        }
        const checked = validateAddress(body.address);
        if ('error' in checked) throw new Problem(checked.error);
        const phone = validatePhone(body.phone);
        if ('error' in phone) throw new Problem(phone.error);
        const ships = validateShips(body);
        if ('error' in ships) throw new Problem(ships.error);
        const experience = validateExperience(body.experience);
        if ('error' in experience) throw new Problem(experience.error);
        const volunteer = validateVolunteer(body.volunteer);
        if ('error' in volunteer) throw new Problem(volunteer.error);
        const rules = gradeRules(swap.RulesQuestions, body.rules);
        if (rules.wrong.length > 0) {
          throw new Problem(
            rules.wrong.length === 1
              ? "One of your rules check answers isn't right. Please check the swap post and change it."
              : "Some of your rules check answers aren't right. Please check the swap post and change them.",
            400,
            { wrongRules: rules.wrong },
          );
        }
        const about = validateAbout(body.about);
        if ('error' in about) throw new Problem(about.error);
        if (swap.RulesPostUrl && body.agreed !== true) {
          throw new Problem('Please tick the box to say you have read the swap post and agree to the rules.');
        }
        const profile = profileSnap.exists ? (profileSnap.data() as ProfileDoc) : null;
        if (!profile?.InstagramStatus) throw new Problem('Please check your Instagram before joining.');
        const freshSince = Date.now() - config.instagram.checkValidDays * 24 * 60 * 60 * 1000;
        if (!profile.InstagramCheckedAt || profile.InstagramCheckedAt.toMillis() <= freshSince) {
          throw new Problem('Please check your Instagram again before joining.');
        }
        const isPublic = profile.InstagramStatus === 'public';
        if (!isPublic && body.instagramPublicConfirmed !== true) {
          throw new Problem("We couldn't confirm your Instagram is public. Please tick the box to say it is.");
        }

        tx.set(
          profileRef,
          {
            UserId: userId,
            ...addressColumns(checked.address),
            ...extraColumns({ ...ships, phone: phone.phone }),
            ...experienceColumns(experience),
            ...aboutColumns(about),
            UpdatedAt: now(),
          },
          { merge: true },
        );
        const answers = {
          InstagramPublicConfirmed: isPublic ? null : true,
          Guardian: volunteer.guardian,
          Angel: volunteer.angel,
          RulesAnswers: rules.answers,
          AgreedToRulesAt: swap.RulesPostUrl ? now() : null,
        };
        if (existing.exists) {
          // Joining again keeps the original join time, skill and pod.
          tx.update(memberRef, answers);
          return { swap, isNew: false };
        } else {
          tx.create(memberRef, {
            SwapId: swapId,
            UserId: userId,
            Role: 'participant',
            ...answers,
            SkillLevel: null,
            PodId: null,
            CreatedAt: now(),
          });
        }
        return { swap, isNew: true };
      });
      if (!joined) return reply;
      // Only a first sign-up gets the email, not a change to the answers. Sent before the reply
      // (Cloud Run throttles CPU after it); a failed send never fails the sign-up.
      if (joined.isNew) {
        const email = signupReceivedEmail(
          { swapId, title: joined.swap.Title, signUpCloses: joined.swap.SignUpCloses, partnersAnnounced: joined.swap.PartnersAnnounced },
          config.appBaseUrl,
        );
        await sendUserMail({ userId, email: req.user!.email }, 'signup_received', swapId, email).catch((err) =>
          req.log.error({ err, userId, swapId }, 'Could not send the sign-up email'),
        );
      }
      return { joined: true };
    },
  );

  app.delete<{ Params: { swapId: string } }>(
    '/api/swaps/:swapId/membership',
    { ...auth, schema: { params: swapParamsSchema } },
    async (req, reply) => {
      const { swapId } = req.params;
      const userId = req.user!.userId;
      // Their pairings go too, so the manager sees who now needs a maker. Deleting a doc that
      // doesn't exist is a no-op, so leaving twice is fine.
      await db.runTransaction(async (tx) => {
        const inSwap = col.assignments.where('SwapId', '==', swapId);
        const [making, madeBy] = await Promise.all([
          tx.get(inSwap.where('MakerId', '==', userId)),
          tx.get(inSwap.where('RecipientId', '==', userId)),
        ]);
        for (const d of [...making.docs, ...madeBy.docs]) tx.delete(d.ref);
        tx.delete(col.swapMembers.doc(memberId(swapId, userId, 'participant')));
      });
      return reply.code(204).send();
    },
  );

  app.post<{ Body: SwapBody }>(
    '/api/swaps',
    { ...manager, schema: { body: swapBodySchema } },
    async (req, reply) => {
      const checked = validate(req.body);
      if ('error' in checked) return reply.code(400).send({ error: checked.error });
      const swapId = randomUUID();
      const userId = req.user!.userId;
      const at = now();
      const swap: SwapDoc = {
        SwapId: swapId,
        ...checked.columns,
        MakersPublishedAt: null,
        MakersPublishedBy: null,
        CreatedBy: userId,
        CreatedAt: at,
        UpdatedAt: at,
      };
      await db
        .batch()
        .create(col.swaps.doc(swapId), swap)
        .create(col.swapMembers.doc(memberId(swapId, userId, 'manager')), { SwapId: swapId, UserId: userId, Role: 'manager', CreatedAt: at })
        .commit();
      return reply.code(201).send({ swap: toSwap(swap) });
    },
  );

  app.put<{ Params: { swapId: string }; Body: SwapBody }>(
    '/api/swaps/:swapId',
    { ...auth, schema: { params: swapParamsSchema, body: swapBodySchema } },
    async (req, reply) => {
      const { swapId } = req.params;
      if (!(await getSwap(swapId))) return reply.code(404).send({ error: 'That swap was not found.' });
      if (!(await canManage(req.user!, swapId))) {
        return reply.code(403).send({ error: "You can't change this swap." });
      }
      const checked = validate(req.body);
      if ('error' in checked) return reply.code(400).send({ error: checked.error });
      await col.swaps.doc(swapId).update({ ...checked.columns, UpdatedAt: now() });
      return { swap: await getSwap(swapId) };
    },
  );

  // Removes the swap with its members (helpers too), helper invites, pods and pairings. Past emails stay in each person's log.
  // The body must repeat the swap's title, so a stray request can't delete one.
  app.delete<{ Params: { swapId: string }; Body: { confirmTitle: string } }>(
    '/api/swaps/:swapId',
    {
      ...auth,
      schema: {
        params: swapParamsSchema,
        body: { type: 'object', required: ['confirmTitle'], properties: { confirmTitle: { type: 'string' } } },
      },
    },
    async (req, reply) => {
      const { swapId } = req.params;
      const swap = await getSwap(swapId);
      if (!swap) return reply.code(404).send({ error: 'That swap was not found.' });
      if (!(await canDelete(req.user!, swapId))) {
        return reply.code(403).send({ error: "You can't delete this swap." });
      }
      if (req.body.confirmTitle.trim() !== swap.title) {
        return reply.code(400).send({ error: 'Type the swap title exactly to delete it.' });
      }
      const related = await Promise.all(
        [col.swapMembers, col.helperInvites, col.pods, col.assignments].map((c) => c.where('SwapId', '==', swapId).get()),
      );
      const writer = db.bulkWriter();
      for (const snap of related) for (const doc of snap.docs) void writer.delete(doc.ref);
      void writer.delete(col.swaps.doc(swapId));
      await writer.close();
      return reply.code(204).send();
    },
  );
}
