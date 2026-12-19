import type { FastifyInstance } from 'fastify';
import { isGoogleInvoker } from '../auth/googleInvoker';
import { hasRole } from '../auth/roles';
import { config } from '../config';
import { sendProgressPostReminders } from '../jobs/progressPosts';
import { sendShipDayReminders } from '../jobs/shipReminders';

// Scheduled jobs. Cloud Scheduler calls them with a Google-signed OIDC token for the scheduler's
// service account (JOBS_INVOKER_EMAIL, with audience config.jobs.audience; see deploy.sh). Signed-in
// admins may run them too, which is how e2e tests them and how to rerun a missed day. Every job is
// safe to run twice. A job queues its emails (email/queue.ts); the queue sends and retries them.

const isScheduler = (req: Parameters<typeof isGoogleInvoker>[0]) =>
  isGoogleInvoker(req, config.jobs.invokerEmail, config.jobs.audience);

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
      // An email that couldn't be queued answers 500 so Cloud Scheduler retries; people already
      // queued or emailed are skipped.
      if (result.swaps.some((s) => s.failed > 0)) reply.code(500);
      return result;
    });
  }
}
