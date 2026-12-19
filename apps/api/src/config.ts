function required(name: string, fallback?: string): string {
  const value = process.env[name] || fallback;
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

const appBaseUrl = required('APP_BASE_URL', 'http://localhost:5173').replace(/\/$/, '');
const googleClientId = process.env.GOOGLE_CLIENT_ID || undefined;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || undefined;

export const config = {
  port: Number(process.env.PORT ?? 8080),
  projectId: required('GOOGLE_CLOUD_PROJECT'),
  appBaseUrl,
  smtp: {
    host: required('SMTP_HOST'),
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: required('MAIL_FROM'),
    // Our SES account (us-east-2) allows 14 emails per second and 50,000 a day; we send at 10 to stay under.
    maxPerSecond: Number(process.env.SMTP_MAX_PER_SECOND ?? 10),
  },
  auth: {
    secret: required('AUTH_SECRET'),
    sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 30),
    loginTokenTtlMinutes: 15,
    maxLoginRequestsPerHour: Number(process.env.LOGIN_REQUESTS_PER_HOUR ?? 5),
    // Always admins; lowercased like Users.Email.
    adminEmails: (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    maxCodeAttempts: 5,
    cookieSecure: appBaseUrl.startsWith('https://'),
  },
  instagram: {
    // Tried in order on a typed name, when the post strategies get no answer. `fake` is for local development only.
    strategies: (process.env.INSTAGRAM_CHECK_STRATEGIES ?? 'webProfileInfo,crawlerPage')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    // Tried in order on the post link; see src/instagram/strategies.ts. `fakePost` is for local development only.
    postStrategies: (process.env.INSTAGRAM_POST_STRATEGIES ?? 'crawlerPost')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    minSecondsBetweenChecks: Number(process.env.INSTAGRAM_CHECK_MIN_SECONDS ?? 10),
    maxChecksPerHour: 15,
    // A passing check counts for joining swaps for this long.
    checkValidDays: 30,
  },
  jobs: {
    // The service account Cloud Scheduler signs its calls with. Unset: only admins can run jobs.
    invokerEmail: process.env.JOBS_INVOKER_EMAIL || undefined,
    // What the scheduler's OIDC tokens are issued for (deploy.sh uses the same value).
    audience: `${appBaseUrl}/api/jobs`,
  },
  tasks: {
    // The Cloud Tasks queue that bulk emails go through (see email/queue.ts). It sets one send rate for
    // every API instance. Unset (compose, e2e): bulk emails are sent in the request instead.
    queue: process.env.TASKS_QUEUE || undefined,
    location: process.env.TASKS_LOCATION || undefined,
    // The service account the queue signs its calls with, and the audience of those tokens.
    invokerEmail: process.env.TASKS_INVOKER_EMAIL || undefined,
    audience: `${appBaseUrl}/api/tasks`,
    url: `${appBaseUrl}/api/tasks/send-email`,
  },
  google: {
    enabled: Boolean(googleClientId && googleClientSecret),
    clientId: googleClientId,
    clientSecret: googleClientSecret,
    redirectUri: `${appBaseUrl}/api/auth/google/callback`,
  },
};
