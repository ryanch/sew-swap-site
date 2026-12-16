import type { RulesQuestion } from './swaps';

/** A question while it's being edited: each choice carries its own "correct" tick, so retyping a choice keeps it. */
export type EditQuestion = { key: string; id?: string; prompt: string; choices: { text: string; correct: boolean }[] };

let nextKey = 0;
const newKey = () => `q${++nextKey}`;

export function toEdit(questions: RulesQuestion[]): EditQuestion[] {
  return questions.map((q) => ({
    key: newKey(),
    id: q.id,
    prompt: q.prompt,
    choices: q.choices.map((text) => ({ text, correct: !!q.correct?.includes(text) })),
  }));
}

export function fromEdit(questions: EditQuestion[]): RulesQuestion[] {
  return questions.map((q) => ({
    id: q.id,
    prompt: q.prompt,
    choices: q.choices.map((c) => c.text),
    correct: q.choices.filter((c) => c.correct).map((c) => c.text),
  }));
}

/**
 * The manager's rules check: questions people must answer right to join, each with the answers to
 * pick from. Ticking every answer means any answer is fine.
 */
export function RulesEditor({ questions, onChange }: { questions: EditQuestion[]; onChange: (q: EditQuestion[]) => void }) {
  const update = (i: number, change: Partial<EditQuestion>) => onChange(questions.map((q, j) => (j === i ? { ...q, ...change } : q)));
  const move = (i: number) => {
    const next = [...questions];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    onChange(next);
  };
  return (
    <div className="stack">
      {questions.length === 0 && <p className="muted">No rules questions. People can join without a rules check.</p>}
      {questions.map((q, i) => {
        const n = i + 1;
        const setChoice = (c: number, change: Partial<{ text: string; correct: boolean }>) =>
          update(i, { choices: q.choices.map((x, k) => (k === c ? { ...x, ...change } : x)) });
        return (
          <fieldset key={q.key} className="stack" aria-label={`Rules question ${n}`}>
            <legend>Question {n}</legend>
            <div>
              <label htmlFor={`${q.key}-prompt`}>Question</label>
              <input
                id={`${q.key}-prompt`}
                required
                maxLength={200}
                value={q.prompt}
                onChange={(e) => update(i, { prompt: e.target.value })}
              />
            </div>
            <div className="stack">
              <strong>Answers to pick from (tick the right ones)</strong>
              {q.choices.map((c, k) => (
                <div key={k} className="row">
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      aria-label={`Answer ${k + 1} is right`}
                      checked={c.correct}
                      onChange={(e) => setChoice(k, { correct: e.target.checked })}
                    />
                    Right
                  </label>
                  <input
                    aria-label={`Question ${n} answer ${k + 1}`}
                    required
                    maxLength={200}
                    value={c.text}
                    onChange={(e) => setChoice(k, { text: e.target.value })}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={q.choices.length <= 2}
                    aria-label={`Remove answer ${k + 1} from question ${n}`}
                    onClick={() => update(i, { choices: q.choices.filter((_, j) => j !== k) })}
                  >
                    Remove
                  </button>
                </div>
              ))}
              {!q.choices.some((c) => c.correct) && <p className="error small">Tick at least one right answer.</p>}
              {q.choices.length > 1 && q.choices.every((c) => c.correct) && (
                <p className="muted small">Every answer is ticked, so any answer is fine.</p>
              )}
            </div>
            <div className="toolbar">
              <button
                type="button"
                className="secondary"
                disabled={q.choices.length >= 10}
                onClick={() => update(i, { choices: [...q.choices, { text: '', correct: false }] })}
              >
                Add an answer
              </button>
              {i > 0 && (
                <button type="button" className="secondary" onClick={() => move(i)}>
                  Move up
                </button>
              )}
              <button type="button" className="danger" onClick={() => onChange(questions.filter((_, j) => j !== i))}>
                Remove question {n}
              </button>
            </div>
          </fieldset>
        );
      })}
      {questions.length < 10 && (
        <button
          type="button"
          className="secondary"
          onClick={() =>
            onChange([
              ...questions,
              { key: newKey(), prompt: '', choices: [{ text: '', correct: true }, { text: '', correct: false }] },
            ])
          }
        >
          Add a rules question
        </button>
      )}
    </div>
  );
}
