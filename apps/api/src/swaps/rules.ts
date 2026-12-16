import { randomUUID } from 'node:crypto';

// A swap's rules check: multiple-choice questions the manager writes, which people must answer
// correctly to join. The correct answers never leave the server for participants: the join route
// grades the answers and names the wrong ones. A question with every choice correct takes any answer.

export const MAX_QUESTIONS = 10;
export const MAX_CHOICES = 10;
export const RULES_TEXT_MAX = 200;

/** As stored on the swap doc. */
export type RulesQuestionDoc = { Id: string; Prompt: string; Choices: string[]; Correct: string[] };

/** As the API takes and sends it (`correct` only to people who can edit the swap). */
export type RulesQuestion = { id: string; prompt: string; choices: string[]; correct: string[] };

const tidy = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/** Checks the manager's questions. Questions without an id get a new one. */
export function validateRulesQuestions(input: unknown): RulesQuestionDoc[] | { error: string } {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return { error: 'The rules questions must be a list.' };
  if (input.length > MAX_QUESTIONS) return { error: `A swap can have at most ${MAX_QUESTIONS} rules questions.` };
  const out: RulesQuestionDoc[] = [];
  const ids = new Set<string>();
  for (const [i, raw] of input.entries()) {
    const n = i + 1;
    const q = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const prompt = tidy(q.prompt);
    if (!prompt) return { error: `Rules question ${n} needs a question.` };
    if (prompt.length > RULES_TEXT_MAX) return { error: `Rules question ${n} is too long.` };
    const choices = (Array.isArray(q.choices) ? q.choices : []).map(tidy);
    if (choices.length < 2) return { error: `Rules question ${n} needs at least two answers to pick from.` };
    if (choices.length > MAX_CHOICES) return { error: `Rules question ${n} can have at most ${MAX_CHOICES} answers.` };
    if (choices.some((c) => !c)) return { error: `Rules question ${n} has a blank answer.` };
    if (choices.some((c) => c.length > RULES_TEXT_MAX)) return { error: `An answer to rules question ${n} is too long.` };
    if (new Set(choices).size !== choices.length) return { error: `Rules question ${n} has the same answer twice.` };
    const correct = (Array.isArray(q.correct) ? q.correct : []).map(tidy);
    if (correct.some((c) => !choices.includes(c))) return { error: `A correct answer to rules question ${n} isn't one of its answers.` };
    if (correct.length === 0) return { error: `Tick the right answer to rules question ${n}.` };
    let id = typeof q.id === 'string' && /^[A-Za-z0-9-]{1,36}$/.test(q.id) ? q.id : randomUUID();
    if (ids.has(id)) id = randomUUID();
    ids.add(id);
    out.push({ Id: id, Prompt: prompt, Choices: choices, Correct: choices.filter((c) => correct.includes(c)) });
  }
  return out;
}

/** The questions as the API sends them; the answer key only when `withKey`. */
export function rulesView(questions: RulesQuestionDoc[] | undefined, withKey: boolean) {
  return (questions ?? []).map((q) => ({
    id: q.Id,
    prompt: q.Prompt,
    choices: q.Choices,
    ...(withKey ? { correct: q.Correct } : {}),
  }));
}

/** The ids of questions left unanswered or answered wrong, and the answers to keep. */
export function gradeRules(questions: RulesQuestionDoc[] | undefined, input: unknown) {
  const answers = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const wrong: string[] = [];
  const kept: Record<string, string> = {};
  for (const q of questions ?? []) {
    const a = answers[q.Id];
    if (typeof a !== 'string' || !q.Correct.includes(a)) wrong.push(q.Id);
    else kept[q.Id] = a;
  }
  return { wrong, answers: kept };
}

