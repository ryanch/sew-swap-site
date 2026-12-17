import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { fromEdit, RulesEditor, toEdit, type EditQuestion } from '../swaps/RulesEditor';
import { DATE_FIELDS, DEFAULT_RULES_QUESTIONS, type Swap } from '../swaps/swaps';

// Only the fields the form edits: the API refuses any others. The rules questions are kept apart while editing.
type Form = Omit<Swap, 'swapId' | 'makersPublishedAt' | 'swapperCount' | 'rulesQuestions' | 'progressPostEmailedAt' | 'shipReminderEmailedAt'>;
const EMPTY: Form = {
  title: '',
  description: '',
  makingDeadline: '',
  partnersAnnounced: '',
  shipBy: '',
  signUpOpens: '',
  signUpCloses: '',
  rulesPostUrl: '',
  progressPostDirections: '',
};

/** One form for creating (/manage/swaps/new) and editing (/manage/swaps/:swapId/edit). */
export default function SwapFormPage() {
  const { swapId } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState<Form>(EMPTY);
  // New swaps start with the sample questions to edit.
  const [questions, setQuestions] = useState<EditQuestion[]>(() => (swapId ? [] : toEdit(DEFAULT_RULES_QUESTIONS)));
  const [loading, setLoading] = useState(!!swapId);
  const [canEdit, setCanEdit] = useState(true);
  // Super helpers can edit a swap but not delete it.
  const [canDelete, setCanDelete] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedTitle, setSavedTitle] = useState('');
  const [published, setPublished] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (!swapId) return;
    // A load that finishes after cleanup (StrictMode runs effects twice) must not overwrite what was typed.
    let stale = false;
    api<{ swap: Swap; canEdit: boolean; canDelete: boolean }>(`/api/swaps/${swapId}`)
      .then(({ swap: { swapId: _id, makersPublishedAt: publishedAt, swapperCount: _count, rulesQuestions, progressPostEmailedAt: _emailed, shipReminderEmailedAt: _shipEmailed, ...rest }, canEdit, canDelete }) => {
        if (stale) return;
        setForm({ ...rest, rulesPostUrl: rest.rulesPostUrl ?? '' });
        setQuestions(toEdit(rulesQuestions ?? []));
        setSavedTitle(rest.title);
        setPublished(!!publishedAt);
        setCanEdit(canEdit);
        setCanDelete(canDelete);
      })
      .catch((e) => !stale && setError(e.message))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [swapId]);

  const set = (key: keyof Form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ swap: Swap }>(swapId ? `/api/swaps/${swapId}` : '/api/swaps', {
        method: swapId ? 'PUT' : 'POST',
        body: { ...form, rulesQuestions: fromEdit(questions) },
      });
      navigate(`/swaps/${res.swap.swapId}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/swaps/${swapId}`, { method: 'DELETE', body: { confirmTitle: typed } });
      navigate('/manage/swaps');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (loading) return <main>Loading…</main>;
  if (!canEdit) {
    return (
      <main className="stack">
        <h1>No access</h1>
        <p>You don't have access to change this swap.</p>
      </main>
    );
  }

  return (
    <main className="stack wide">
      <p>
        <Link to="/manage/swaps">← My swaps</Link>
      </p>
      <h1>{swapId ? 'Edit swap' : 'Create a swap'}</h1>
      <form className="stack" onSubmit={submit}>
        <div>
          <label htmlFor="title">Title</label>
          <input id="title" required maxLength={200} value={form.title} onChange={(e) => set('title')(e.target.value)} />
        </div>
        <div>
          <label htmlFor="description">Description</label>
          <textarea
            id="description"
            rows={6}
            maxLength={5000}
            value={form.description}
            onChange={(e) => set('description')(e.target.value)}
          />
        </div>
        {DATE_FIELDS.map(([key, label]) => (
          <div key={key}>
            <label htmlFor={key}>{label}</label>
            <input id={key} type="date" required value={form[key]} onChange={(e) => set(key)(e.target.value)} />
          </div>
        ))}
        <div>
          <label htmlFor="progressPostDirections">Progress post directions</label>
          <p className="muted small" id="progress-post-hint">
            Shown on the swap page. On the progress post day, we email these to everyone who is making for someone.
          </p>
          <textarea
            id="progressPostDirections"
            rows={4}
            maxLength={5000}
            aria-describedby="progress-post-hint"
            placeholder="For example: Post a photo of your fabric pull on Instagram and tag it #ourswap."
            value={form.progressPostDirections}
            onChange={(e) => set('progressPostDirections')(e.target.value)}
          />
        </div>
        <fieldset className="stack">
          <legend>Rules check</legend>
          <p className="muted small">
            People must answer these right to join. If they pick a wrong answer, we'll ask them to check the swap post and
            change it.
          </p>
          <div>
            <label htmlFor="rulesPostUrl">Link to the swap post with the rules</label>
            <p className="muted small" id="rules-post-hint">
              If you add one, people must tick "I've read the swap post and agree to all the rules" to join.
            </p>
            <input
              id="rulesPostUrl"
              type="url"
              maxLength={500}
              aria-describedby="rules-post-hint"
              placeholder="https://"
              value={form.rulesPostUrl ?? ''}
              onChange={(e) => set('rulesPostUrl')(e.target.value)}
            />
          </div>
          <RulesEditor questions={questions} onChange={setQuestions} />
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {swapId ? 'Save changes' : 'Create swap'}
        </button>
      </form>
      {swapId && canDelete && !deleting && (
        <button type="button" className="danger" onClick={() => setDeleting(true)}>
          Delete swap…
        </button>
      )}
      {swapId && canDelete && deleting && (
        <div className="stack" role="group" aria-label="Delete swap">
          <p>
            <strong>This can't be undone.</strong> Everyone who signed up, every pairing and all tracking for this swap will be
            removed{published ? ', even though makers have already been told their partners' : ''}. Emails already sent stay in
            people's email logs.
          </p>
          <label htmlFor="confirmTitle">
            Type <strong>{savedTitle}</strong> to confirm
          </label>
          <input id="confirmTitle" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <button type="button" className="danger" disabled={busy || typed.trim() !== savedTitle} onClick={remove}>
            Delete this swap for good
          </button>
          <button type="button" disabled={busy} onClick={() => { setDeleting(false); setTyped(''); }}>
            Cancel
          </button>
        </div>
      )}
    </main>
  );
}
