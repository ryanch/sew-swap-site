import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeRules, rulesView, validateRulesQuestions, type RulesQuestionDoc } from './rules';

const err = (v: unknown) => (validateRulesQuestions(v) as { error: string }).error;

test('questions are tidied and get ids', () => {
  const out = validateRulesQuestions([
    { prompt: ' Mail  early? ', choices: ['Yes', ' No '], correct: ['No'] },
    { id: 'keep-me', prompt: 'Duck?', choices: ['A', 'B'], correct: ['B', 'A'] },
  ]) as RulesQuestionDoc[];
  assert.equal(out[0].Prompt, 'Mail early?');
  assert.deepEqual(out[0].Choices, ['Yes', 'No']);
  assert.match(out[0].Id, /^[0-9a-f-]{36}$/);
  assert.equal(out[1].Id, 'keep-me');
  // Correct answers keep the order of the choices.
  assert.deepEqual(out[1].Correct, ['A', 'B']);
  assert.deepEqual(validateRulesQuestions(undefined), []);
});

test('bad questions are refused', () => {
  assert.match(err('x'), /list/);
  assert.match(err([{ prompt: '', choices: ['a', 'b'], correct: ['a'] }]), /needs a question/);
  assert.match(err([{ prompt: 'Q', choices: ['a'], correct: ['a'] }]), /two answers/);
  assert.match(err([{ prompt: 'Q', choices: ['a', ' '], correct: ['a'] }]), /blank/);
  assert.match(err([{ prompt: 'Q', choices: ['a', 'a'], correct: ['a'] }]), /same answer/);
  assert.match(err([{ prompt: 'Q', choices: ['a', 'b'], correct: [] }]), /right answer/);
  assert.match(err([{ prompt: 'Q', choices: ['a', 'b'], correct: ['c'] }]), /isn't one/);
  assert.match(err(Array.from({ length: 11 }, () => ({ prompt: 'Q', choices: ['a', 'b'], correct: ['a'] }))), /at most 10/);
});

test('repeated ids are replaced', () => {
  const out = validateRulesQuestions([
    { id: 'same', prompt: 'Q1', choices: ['a', 'b'], correct: ['a'] },
    { id: 'same', prompt: 'Q2', choices: ['a', 'b'], correct: ['a'] },
  ]) as RulesQuestionDoc[];
  assert.notEqual(out[0].Id, out[1].Id);
});

test('grading names wrong and missing answers', () => {
  const qs: RulesQuestionDoc[] = [
    { Id: 'q1', Prompt: 'Q1', Choices: ['a', 'b'], Correct: ['a'] },
    { Id: 'q2', Prompt: 'Q2', Choices: ['a', 'b'], Correct: ['a', 'b'] },
    { Id: 'q3', Prompt: 'Q3', Choices: ['a', 'b'], Correct: ['b'] },
  ];
  assert.deepEqual(gradeRules(qs, { q1: 'a', q2: 'b', q3: 'b' }), { wrong: [], answers: { q1: 'a', q2: 'b', q3: 'b' } });
  assert.deepEqual(gradeRules(qs, { q1: 'b', q2: 'z' }).wrong, ['q1', 'q2', 'q3']);
  assert.deepEqual(gradeRules(qs, null).wrong, ['q1', 'q2', 'q3']);
  assert.deepEqual(gradeRules(undefined, {}), { wrong: [], answers: {} });
});

test('the answer key is only in the editor view', () => {
  const qs: RulesQuestionDoc[] = [{ Id: 'q1', Prompt: 'Q1', Choices: ['a', 'b'], Correct: ['a'] }];
  assert.deepEqual(rulesView(qs, false), [{ id: 'q1', prompt: 'Q1', choices: ['a', 'b'] }]);
  assert.deepEqual(rulesView(qs, true)[0].correct, ['a']);
});
