import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextStep, taskId, toTask } from './queue';

test('task ids are stable per email and attempt, and allowed by Cloud Tasks', () => {
  const id = taskId('publish_swap1_user1', 0);
  assert.equal(id, taskId('publish_swap1_user1', 0));
  assert.notEqual(id, taskId('publish_swap1_user1', 1));
  assert.notEqual(id, taskId('publish_swap1_user2', 0));
  assert.match(id, /^[0-9a-f]{32}-0$/);
});

test('a new email is queued; a queued one again with the same task; a failed one with a new task', () => {
  assert.deepEqual(nextStep(undefined), { queue: true, attempt: 0, write: true });
  assert.deepEqual(nextStep({ Status: 'queued', Attempt: 2 }), { queue: true, attempt: 2, write: false });
  assert.deepEqual(nextStep({ Status: 'queued' }), { queue: true, attempt: 0, write: false });
  assert.deepEqual(nextStep({ Status: 'failed', Attempt: 1 }), { queue: true, attempt: 2, write: true });
  assert.deepEqual(nextStep({ Status: 'failed' }), { queue: true, attempt: 1, write: true });
});

test('sent emails, and ones being sent, are never queued again', () => {
  assert.deepEqual(nextStep({ Status: 'sent' }), { queue: false });
  assert.deepEqual(nextStep({ Status: 'sending', Attempt: 3 }), { queue: false });
});

test('a task posts the payload as JSON, signed for the tasks audience, with no email text', () => {
  const parent = 'projects/p/locations/us-central1/queues/email-sends';
  const payload = { emailId: 'publish_s_u', userId: 'u', template: 'makers_published' as const, swapId: 's' };
  const task = toTask(parent, payload, 1);
  assert.equal(task.name, `${parent}/tasks/${taskId('publish_s_u', 1)}`);
  assert.equal(task.httpRequest.httpMethod, 'POST');
  assert.match(task.httpRequest.url, /\/api\/tasks\/send-email$/);
  assert.equal(task.httpRequest.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(Buffer.from(task.httpRequest.body, 'base64').toString()), payload);
  assert.match(task.httpRequest.oidcToken.audience, /\/api\/tasks$/);
});
