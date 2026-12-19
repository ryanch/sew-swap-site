import type { FastifyInstance } from 'fastify';
import { isGoogleInvoker } from '../auth/googleInvoker';
import { config } from '../config';
import { deliverQueuedEmail, TEMPLATES, type TaskPayload } from '../email/queue';

// Cloud Tasks calls this once per queued email (email/queue.ts), signed as TASKS_INVOKER_EMAIL with
// audience config.tasks.audience. A send that fails answers 500, so the queue retries it; one that
// already went out is skipped, so a task run twice still emails once. Nobody else may call it.
export async function taskRoutes(app: FastifyInstance) {
  app.post<{ Body: TaskPayload }>(
    '/api/tasks/send-email',
    {
      schema: {
        body: {
          type: 'object',
          required: ['emailId', 'userId', 'template', 'swapId'],
          additionalProperties: false,
          properties: {
            emailId: { type: 'string', minLength: 1, maxLength: 200 },
            userId: { type: 'string', minLength: 1, maxLength: 36 },
            template: { type: 'string', enum: Object.keys(TEMPLATES) },
            swapId: { type: 'string', minLength: 1, maxLength: 36 },
          },
        },
      },
    },
    async (req, reply) => {
      if (!(await isGoogleInvoker(req, config.tasks.invokerEmail, config.tasks.audience))) {
        return reply.code(403).send({ error: 'forbidden' });
      }
      try {
        return { result: await deliverQueuedEmail(req.body) };
      } catch (err) {
        req.log.error({ err, emailId: req.body.emailId }, 'Could not send queued email');
        return reply.code(500).send({ error: 'send failed' });
      }
    },
  );
}
