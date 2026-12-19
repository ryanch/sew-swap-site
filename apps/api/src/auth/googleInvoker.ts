import type { FastifyRequest } from 'fastify';
import { OAuth2Client } from 'google-auth-library';

const google = new OAuth2Client();

/**
 * Whether the request carries a Google-signed OIDC token for service account `invoker`, issued for
 * `audience`. Cloud Scheduler (routes/jobs.ts) and Cloud Tasks (routes/tasks.ts) call the API this way.
 */
export async function isGoogleInvoker(req: FastifyRequest, invoker: string | undefined, audience: string) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  if (!invoker || !token) return false;
  try {
    const ticket = await google.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    return payload?.email === invoker && payload.email_verified === true;
  } catch {
    return false;
  }
}
