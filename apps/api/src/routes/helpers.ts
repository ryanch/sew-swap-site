import { randomUUID } from 'node:crypto';
import { Timestamp, type Transaction } from '@google-cloud/firestore';
import type { FastifyInstance } from 'fastify';
import { hmac, randomToken } from '../auth/crypto';
import { EMAIL_RE } from '../auth/emailLogin';
import { requireAuth } from '../auth/plugin';
import { normalizeEmail } from '../auth/users';
import { config } from '../config';
import { col, inTransaction, memberId, now, Problem, rows, toIso } from '../db/firestore';
import { lookupPeople, type UserDoc } from '../db/people';
import { sendMail, sendUserMail } from '../email/mailer';
import { helperInviteEmail } from '../email/templates';
import { getSwap, isSuper, swapParamsSchema, type HelperDoc } from '../swaps/access';
import { DEFAULT_POD, queryMembers, refuse } from './pods';

// Helpers look after some of a swap's pods (see refuseViewer in routes/pods.ts for what they see).
// A manager invites someone by email, or picks one of the swap's participants; the invite email has
// a link, and the person becomes a helper only when they open it, sign in and accept. Whoever accepts
// becomes the helper, so the manager sees who that was and can remove them.
// A super helper (`Super` on the invite and the helper doc) runs the whole swap like a manager,
// except deleting it (see canManage and canDelete in swaps/access.ts). They have no pods.

/** How long an invite link works. */
const INVITE_DAYS = 14;
/** Most pending invites a swap can have at once. */
const MAX_PENDING_INVITES = 50;

/** The `helperInvites/{InviteId}` doc. */
type InviteDoc = {
  InviteId: string;
  SwapId: string;
  Email: string;
  PodIds: string[];
  Super?: boolean;
  TokenHash: string;
  CreatedBy: string;
  CreatedAt: Timestamp;
  ExpiresAt: Timestamp;
  AcceptedAt: Timestamp | null;
  AcceptedBy: string | null;
  RevokedAt: Timestamp | null;
};

type PodDoc = { PodId: string; Name: string };

const DEFAULT_POD_NAME = 'Default';

function inviteStatus(i: InviteDoc): 'pending' | 'expired' | 'revoked' | 'accepted' {
  if (i.AcceptedAt) return 'accepted';
  if (i.RevokedAt) return 'revoked';
  return i.ExpiresAt.toMillis() <= Date.now() ? 'expired' : 'pending';
}

/** The swap's pod names by id, Default included. */
async function podNames(swapId: string, tx?: Transaction) {
  const q = col.pods.where('SwapId', '==', swapId);
  const pods = rows<PodDoc>(tx ? await tx.get(q) : await q.get());
  return new Map<string, string>([[DEFAULT_POD, DEFAULT_POD_NAME], ...pods.map((p) => [p.PodId, p.Name] as [string, string])]);
}

/** Pods in `ids` order, as `{ podId, name }`, skipping any that no longer exist. */
const namedPods = (ids: string[], names: Map<string, string>) =>
  ids.filter((id) => names.has(id)).map((id) => ({ podId: id, name: names.get(id)! }));

const podIdsSchema = { type: 'array', minItems: 1, maxItems: 100, items: { type: 'string', maxLength: 36 } } as const;

/** Unique pod ids, all of which must be pods of the swap. */
function checkPods(podIds: string[], names: Map<string, string>) {
  const ids = [...new Set(podIds)];
  if (ids.length === 0) throw new Problem('Please pick at least one pod.');
  if (ids.some((id) => !names.has(id))) throw new Problem('One of those pods was not found.', 404);
  return ids;
}

const helperRef = (swapId: string, userId: string) => col.swapMembers.doc(memberId(swapId, userId, 'helper'));
const tokenParams = {
  type: 'object',
  required: ['token'],
  properties: { token: { type: 'string', minLength: 10, maxLength: 100 } },
} as const;

export async function helperRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const params = (...names: string[]) =>
    ({
      type: 'object',
      required: ['swapId', ...names],
      properties: Object.fromEntries(['swapId', ...names].map((n) => [n, { type: 'string', maxLength: 36 }])),
    }) as const;

  // The manager's list: helpers, invites still waiting, and the pods to choose from.
  app.get<{ Params: { swapId: string } }>(
    '/api/swaps/:swapId/helpers',
    { ...auth, schema: { params: swapParamsSchema } },
    async (req, reply) => {
      if (await refuse(req, reply)) return reply;
      const { swapId } = req.params;
      const [names, helperSnap, inviteSnap] = await Promise.all([
        podNames(swapId),
        col.swapMembers.where('SwapId', '==', swapId).where('Role', '==', 'helper').get(),
        col.helperInvites.where('SwapId', '==', swapId).get(),
      ]);
      const helpers = rows<HelperDoc>(helperSnap);
      const people = await lookupPeople(helpers.map((h) => h.UserId));
      return {
        helpers: helpers
          .filter((h) => people.has(h.UserId))
          .map((h) => {
            const p = people.get(h.UserId)!;
            return {
              userId: h.UserId,
              name: p.name,
              email: p.email,
              super: isSuper(h),
              pods: namedPods(h.PodIds, names),
              addedAt: toIso(h.CreatedAt),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
        invites: rows<InviteDoc>(inviteSnap)
          .filter((i) => ['pending', 'expired'].includes(inviteStatus(i)))
          .sort((a, b) => b.CreatedAt.toMillis() - a.CreatedAt.toMillis())
          .map((i) => ({
            inviteId: i.InviteId,
            email: i.Email,
            super: isSuper(i),
            pods: namedPods(i.PodIds, names),
            createdAt: toIso(i.CreatedAt),
            expiresAt: toIso(i.ExpiresAt),
            status: inviteStatus(i),
          })),
        pods: namedPods([...names.keys()], names).sort(
          (a, b) => Number(a.podId !== DEFAULT_POD) - Number(b.podId !== DEFAULT_POD) || a.name.localeCompare(b.name, undefined, { numeric: true }),
        ),
      };
    },
  );

  // "Add helper" search: only this swap's participants, so managers can't look through every account.
  app.get<{ Params: { swapId: string }; Querystring: { q: string } }>(
    '/api/swaps/:swapId/helper-candidates',
    {
      ...auth,
      schema: {
        params: swapParamsSchema,
        querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 1, maxLength: 200 } } },
      },
    },
    async (req, reply) => {
      if (await refuse(req, reply)) return reply;
      const q = req.query.q.trim();
      if (q.length < 2) return { people: [] };
      const { rows: found } = await queryMembers(req.params.swapId, { q }, { limit: 10 });
      return {
        people: found.map((r) => ({
          userId: r.UserId,
          name: r.name,
          email: r.user.Email,
          instagramHandle: r.profile?.InstagramHandle ?? null,
        })),
      };
    },
  );

  app.post<{ Params: { swapId: string }; Body: { userId?: string; email?: string; podIds?: string[]; super?: boolean } }>(
    '/api/swaps/:swapId/helper-invites',
    {
      ...auth,
      schema: {
        params: swapParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            userId: { type: 'string', maxLength: 36 },
            email: { type: 'string', maxLength: 320 },
            podIds: podIdsSchema,
            super: { type: 'boolean' },
          },
        },
      },
    },
    async (req, reply) => {
      if (await refuse(req, reply)) return reply;
      const { swapId } = req.params;
      const { userId, podIds } = req.body;
      const asSuper = req.body.super === true;
      if (!asSuper && !podIds) return reply.code(400).send({ error: 'Please pick at least one pod.' });
      if (!userId === !req.body.email) return reply.code(400).send({ error: 'Please pick a person or type an email address.' });
      const token = randomToken();
      const inviteId = randomUUID();
      const created = await inTransaction(reply, async (tx) => {
        const names = await podNames(swapId, tx);
        let email: string;
        let accountId: string | null = null;
        if (userId) {
          const [member, user] = await tx.getAll(col.swapMembers.doc(memberId(swapId, userId, 'participant')), col.users.doc(userId));
          if (!member.exists || !user.exists) throw new Problem("That person isn't in this swap.", 404);
          email = normalizeEmail((user.data() as UserDoc).Email);
          accountId = userId;
        } else {
          email = normalizeEmail(req.body.email!);
          if (!EMAIL_RE.test(email)) throw new Problem('Please enter a valid email address.');
          const index = await tx.get(col.userEmails.doc(email));
          accountId = index.exists ? (index.get('UserId') as string) : null;
        }
        // Super helpers see every pod, so they're given none.
        const ids = asSuper ? [] : checkPods(podIds!, names);
        if (accountId && (await tx.get(helperRef(swapId, accountId))).exists) {
          throw new Problem(
            asSuper ? 'That person is already a helper. Make them a super helper instead.' : 'That person is already a helper. Change their pods instead.',
            409,
          );
        }
        const invites = rows<InviteDoc>(await tx.get(col.helperInvites.where('SwapId', '==', swapId)));
        const pending = invites.filter((i) => inviteStatus(i) === 'pending');
        // Inviting the same email again replaces the old invite, so only the newest link works.
        const replaced = pending.filter((i) => i.Email === email);
        if (pending.length - replaced.length >= MAX_PENDING_INVITES) {
          throw new Problem(`This swap already has ${MAX_PENDING_INVITES} invitations waiting. Revoke some first.`, 429);
        }
        const at = now();
        for (const i of replaced) tx.update(col.helperInvites.doc(i.InviteId), { RevokedAt: at });
        const expires = Timestamp.fromMillis(at.toMillis() + INVITE_DAYS * 24 * 60 * 60 * 1000);
        const invite: InviteDoc = {
          InviteId: inviteId,
          SwapId: swapId,
          Email: email,
          PodIds: ids,
          ...(asSuper ? { Super: true } : {}),
          TokenHash: hmac(token),
          CreatedBy: req.user!.userId,
          CreatedAt: at,
          ExpiresAt: expires,
          AcceptedAt: null,
          AcceptedBy: null,
          RevokedAt: null,
        };
        tx.create(col.helperInvites.doc(inviteId), invite);
        return { invite, accountId, pods: namedPods(ids, names) };
      });
      if (!created) return reply;

      const swap = (await getSwap(swapId))!;
      const { invite, accountId, pods } = created;
      const email = helperInviteEmail(
        swap,
        {
          inviterName: req.user!.displayName || req.user!.email,
          podNames: pods.map((p) => p.name),
          super: asSuper,
          token,
          expiresOn: toIso(invite.ExpiresAt)!.slice(0, 10),
        },
        config.appBaseUrl,
      );
      let emailed = true;
      try {
        // People with an account can read it again at /emails; others have no log yet, like sign-in emails.
        if (accountId) await sendUserMail({ userId: accountId, email: invite.Email }, 'helper_invite', swapId, email);
        else await sendMail(invite.Email, email.subject, email.text, email.html);
      } catch (err) {
        emailed = false;
        req.log.error({ err, inviteId }, 'Could not send helper invite');
      }
      return reply.code(201).send({
        invite: { inviteId, email: invite.Email, super: asSuper, pods, createdAt: toIso(invite.CreatedAt), expiresAt: toIso(invite.ExpiresAt), status: 'pending' },
        emailed,
      });
    },
  );

  app.delete<{ Params: { swapId: string; inviteId: string } }>(
    '/api/swaps/:swapId/helper-invites/:inviteId',
    { ...auth, schema: { params: params('inviteId') } },
    async (req, reply) => {
      if (await refuse(req, reply)) return reply;
      const { swapId, inviteId } = req.params;
      const done = await inTransaction(reply, async (tx) => {
        const snap = await tx.get(col.helperInvites.doc(inviteId));
        const invite = snap.data() as InviteDoc | undefined;
        if (!invite || invite.SwapId !== swapId) throw new Problem('That invitation was not found.', 404);
        if (!invite.AcceptedAt && !invite.RevokedAt) tx.update(snap.ref, { RevokedAt: now() });
        return true;
      });
      return done && reply.code(204).send();
    },
  );

  // Changes a helper's pods, or makes them a super helper (`super: true`) or a regular one again
  // (`super: false`, which needs pods: these, or the ones they still have).
  app.put<{ Params: { swapId: string; userId: string }; Body: { podIds?: string[]; super?: boolean } }>(
    '/api/swaps/:swapId/helpers/:userId',
    {
      ...auth,
      schema: {
        params: params('userId'),
        body: {
          type: 'object',
          minProperties: 1,
          additionalProperties: false,
          properties: { podIds: podIdsSchema, super: { type: 'boolean' } },
        },
      },
    },
    async (req, reply) => {
      if (await refuse(req, reply)) return reply;
      const { swapId, userId } = req.params;
      const result = await inTransaction(reply, async (tx) => {
        const names = await podNames(swapId, tx);
        const ref = helperRef(swapId, userId);
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Problem("That person isn't a helper here.", 404);
        const helper = snap.data() as HelperDoc;
        const asSuper = req.body.super ?? isSuper(helper);
        const ids = req.body.podIds
          ? checkPods(req.body.podIds, names)
          : (helper.PodIds ?? []).filter((id) => names.has(id));
        if (!asSuper && ids.length === 0) throw new Problem('Please pick at least one pod.');
        tx.update(ref, { PodIds: ids, Super: asSuper });
        return { super: asSuper, pods: namedPods(ids, names) };
      });
      return result || reply;
    },
  );

  app.delete<{ Params: { swapId: string; userId: string } }>(
    '/api/swaps/:swapId/helpers/:userId',
    { ...auth, schema: { params: params('userId') } },
    async (req, reply) => {
      if (await refuse(req, reply)) return reply;
      await helperRef(req.params.swapId, req.params.userId).delete();
      return reply.code(204).send();
    },
  );

  /** The invite a link's token belongs to, if any. */
  const byToken = async (token: string, tx?: Transaction) => {
    const q = col.helperInvites.where('TokenHash', '==', hmac(token));
    return rows<InviteDoc>(tx ? await tx.get(q) : await q.get())[0] ?? null;
  };

  // What the invite page shows before the person accepts.
  app.get<{ Params: { token: string } }>('/api/helper-invites/:token', { ...auth, schema: { params: tokenParams } }, async (req, reply) => {
    const invite = await byToken(req.params.token);
    const swap = invite && (await getSwap(invite.SwapId));
    if (!invite || !swap) return reply.code(404).send({ error: 'That invitation was not found.' });
    const [names, inviter, already] = await Promise.all([
      podNames(invite.SwapId),
      lookupPeople([invite.CreatedBy]),
      helperRef(invite.SwapId, req.user!.userId).get(),
    ]);
    return {
      swap: { swapId: swap.swapId, title: swap.title },
      super: isSuper(invite),
      pods: namedPods(invite.PodIds, names),
      inviterName: inviter.get(invite.CreatedBy)?.name ?? null,
      status: inviteStatus(invite),
      // Whether it was this person who accepted it (so the page can say "you're all set").
      acceptedByYou: invite.AcceptedBy === req.user!.userId,
      alreadyHelper: already.exists,
    };
  });

  app.post<{ Params: { token: string } }>(
    '/api/helper-invites/:token/accept',
    { ...auth, schema: { params: tokenParams } },
    async (req, reply) => {
      const userId = req.user!.userId;
      const result = await inTransaction(reply, async (tx) => {
        const invite = await byToken(req.params.token, tx);
        if (!invite) throw new Problem('That invitation was not found.', 404);
        const swapSnap = await tx.get(col.swaps.doc(invite.SwapId));
        if (!swapSnap.exists) throw new Problem('That swap was not found.', 404);
        const status = inviteStatus(invite);
        if (status === 'accepted' && invite.AcceptedBy === userId) return { swapId: invite.SwapId };
        if (status === 'accepted') throw new Problem('This invitation has already been used.', 409);
        if (status === 'revoked') throw new Problem('This invitation was cancelled by the organizer.', 410);
        if (status === 'expired') throw new Problem('This invitation has expired. Please ask the organizer for a new one.', 410);
        const names = await podNames(invite.SwapId, tx);
        const ref = helperRef(invite.SwapId, userId);
        const existing = await tx.get(ref);
        const ids = invite.PodIds.filter((id) => names.has(id));
        if (ids.length === 0 && !isSuper(invite)) throw new Problem('The pods in this invitation no longer exist. Please ask the organizer for a new one.', 410);
        const at = now();
        if (existing.exists) {
          const merged = [...new Set([...((existing.data() as HelperDoc).PodIds ?? []), ...ids])];
          // A super invite promotes an existing helper; a regular one never demotes a super helper.
          tx.update(ref, { PodIds: merged, ...(isSuper(invite) ? { Super: true } : {}) });
        } else {
          const helper: HelperDoc = {
            SwapId: invite.SwapId,
            UserId: userId,
            Role: 'helper',
            PodIds: ids,
            ...(isSuper(invite) ? { Super: true } : {}),
            AddedBy: invite.CreatedBy,
            InviteId: invite.InviteId,
            CreatedAt: at,
          };
          tx.create(ref, helper);
        }
        tx.update(col.helperInvites.doc(invite.InviteId), { AcceptedAt: at, AcceptedBy: userId });
        return { swapId: invite.SwapId };
      });
      return result && { accepted: true, swapId: result.swapId };
    },
  );

  // The helper's own list for "Manage my pods": each swap they help with, and their pods in it.
  app.get<{ Params: { swapId: string } }>(
    '/api/me/helping/:swapId',
    { ...auth, schema: { params: swapParamsSchema } },
    async (req, reply) => {
      const { swapId } = req.params;
      const [swap, helper] = await Promise.all([getSwap(swapId), helperRef(swapId, req.user!.userId).get()]);
      if (!swap || !helper.exists) return reply.code(404).send({ error: "You aren't a helper for that swap." });
      const names = await podNames(swapId);
      const counts = new Map<string, number>();
      const members = await col.swapMembers.where('SwapId', '==', swapId).where('Role', '==', 'participant').get();
      for (const m of rows<{ PodId?: string | null }>(members)) {
        const id = m.PodId ?? DEFAULT_POD;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return {
        swap,
        super: isSuper(helper.data() as HelperDoc),
        pods: namedPods((helper.data() as HelperDoc).PodIds ?? [], names).map((p) => ({ ...p, count: counts.get(p.podId) ?? 0 })),
      };
    },
  );
}
