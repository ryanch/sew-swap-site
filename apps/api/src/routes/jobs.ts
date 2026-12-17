import type { FastifyInstance, FastifyRequest } from 'fastify';
import { OAuth2Client } from 'google-auth-library';
import { hasRole } from '../auth/roles';
import { config } from '../config';
import { sendProgressPostReminders } from '../jobs/progressPosts';
import { sendShipDayReminders } from '../jobs/shipReminders';

// Scheduled jobs. Cloud Scheduler calls them with a Google-signed OIDC token for the scheduler's
// service account (JOBS_INVOKER_EMAIL, with audience config.jobs.audience; see deploy.sh). Signed-in
// admins may run them too, which is how e2e tests them and how to rerun a missed day. Every job is
// safe to run twice.

const google = new OAuth2Client();

async function isScheduler(req: FastifyRequest) {
  const invoker = config.jobs.invokerEmail;
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  if (!invoker || !token) return false;
  try {
    const ticket = await google.verifyIdToken({ idToken: token, audience: config.jobs.audience });
    const payload = ticket.getPayload();
    return payload?.email === invoker && payload.email_verified === true;
  } catch {
    return false;
  }
}

export async function jobRoutes(app: FastifyInstance) {
  const jobs = {
    'progress-post-reminders': sendProgressPostReminders,
    'ship-reminders': sendShipDayReminders,
  };
  for (const [name, run] of Object.entries(jobs)) {
    app.post(`/api/jobs/${name}`, async (req, reply) => {
      const admin = req.user && hasRole(req.user, 'admin');
      if (!admin && !(await isScheduler(req))) return reply.code(403).send({ error: 'forbidden' });
      const result = await run(req.log);
      // A failure answers 500 so Cloud Scheduler retries; people already emailed are skipped.
      if (result.swaps.some((s) => s.failed > 0)) reply.code(500);
      return result;
    });
  }
}
