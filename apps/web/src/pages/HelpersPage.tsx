import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { InstagramLink } from '../swaps/manage';
import { formatTimestamp } from '../swaps/swaps';

type NamedPod = { podId: string; name: string };
type Helper = { userId: string; name: string; email: string; super: boolean; pods: NamedPod[]; addedAt: string };
type Invite = { inviteId: string; email: string; super: boolean; pods: NamedPod[]; createdAt: string; expiresAt: string; status: 'pending' | 'expired' };
type Data = { helpers: Helper[]; invites: Invite[]; pods: NamedPod[] };
type Candidate = { userId: string; name: string; email: string; instagramHandle: string | null };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const podNames = (pods: NamedPod[]) => (pods.length ? pods.map((p) => p.name).join(', ') : 'No pods');
const SUPER_TEXT = 'Super helpers can do everything you can, except delete the swap.';

/** The swap's helpers: who they are, their pods, invitations waiting, and "Add helper". Managers and super helpers. */
export default function HelpersPage() {
  const { swapId = '' } = useParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<Data>(`/api/swaps/${swapId}/helpers`)
      .then(setData)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, [swapId]);

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await work());
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const remove = (h: Helper) =>
    window.confirm(`Remove ${h.name} as a helper? They will no longer see anyone in this swap's pods.`) &&
    run(async () => {
      await api(`/api/swaps/${swapId}/helpers/${h.userId}`, { method: 'DELETE' });
      return `${h.name} is no longer a helper.`;
    });

  const promote = (h: Helper) =>
    window.confirm(`Make ${h.name} a super helper? ${SUPER_TEXT}`) &&
    run(async () => {
      await api(`/api/swaps/${swapId}/helpers/${h.userId}`, { method: 'PUT', body: { super: true } });
      return `${h.name} is now a super helper.`;
    });

  const revoke = (i: Invite) =>
    run(async () => {
      await api(`/api/swaps/${swapId}/helper-invites/${i.inviteId}`, { method: 'DELETE' });
      return `Cancelled the invitation to ${i.email}.`;
    });

  return (
    <main className="stack wide">
      <p>
        <Link to={`/manage/swaps/${swapId}/members`}>← Who has joined</Link>
      </p>
      <h1>Helpers</h1>
      <p className="muted">
        Helpers look after one or more pods. They can see everyone in their pods (but not skill levels), see their pairings and
        shipping, and send them reminders. They can't pair people, change pairings or change pods.
      </p>
      <p className="muted">
        {SUPER_TEXT} They see everyone and every skill level, pair people, send the partner emails and add other helpers.
      </p>
      {notice && <p className="notice">{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          {adding ? (
            <AddHelper
              swapId={swapId}
              pods={data.pods}
              onCancel={() => setAdding(false)}
              onSent={(text) => {
                setAdding(false);
                setNotice(text);
                load();
              }}
            />
          ) : (
            <p>
              <button onClick={() => setAdding(true)}>Add helper</button>
            </p>
          )}

          <section className="stack" aria-label="Helpers">
            <h2>Helpers</h2>
            {data.helpers.length === 0 && <p>No helpers yet.</p>}
            <ul className="user-list">
              {data.helpers.map((h) => (
                <li key={h.userId} className="user-row stack" aria-label={h.email}>
                  <div>
                    <strong>{h.name}</strong>
                    <div className="muted small">
                      {h.email} · helper since {formatTimestamp(h.addedAt)}
                    </div>
                  </div>
                  {editing === h.userId ? (
                    <PodPicker
                      pods={data.pods}
                      initial={h.pods.map((p) => p.podId)}
                      label={h.super ? 'Make regular helper' : 'Save pods'}
                      busy={busy}
                      onCancel={() => setEditing(null)}
                      onSave={(podIds) =>
                        run(async () => {
                          await api(`/api/swaps/${swapId}/helpers/${h.userId}`, {
                            method: 'PUT',
                            body: h.super ? { super: false, podIds } : { podIds },
                          });
                          setEditing(null);
                          return h.super ? `${h.name} is now a regular helper.` : `Updated ${h.name}'s pods.`;
                        })
                      }
                    />
                  ) : (
                    <>
                      {h.super ? (
                        <div>
                          <span className="badge">Super helper</span> Helps run the whole swap
                        </div>
                      ) : (
                        <div>Pods: {podNames(h.pods)}</div>
                      )}
                      <p className="toolbar">
                        {h.super ? (
                          <button className="secondary" disabled={busy} onClick={() => setEditing(h.userId)}>
                            Make regular helper
                          </button>
                        ) : (
                          <>
                            <button className="secondary" disabled={busy} onClick={() => setEditing(h.userId)}>
                              Change pods
                            </button>
                            <button className="secondary" disabled={busy} onClick={() => promote(h)}>
                              Make super helper
                            </button>
                          </>
                        )}
                        <button className="secondary danger" disabled={busy} onClick={() => remove(h)}>
                          Remove helper
                        </button>
                      </p>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {data.invites.length > 0 && (
            <section className="stack" aria-label="Invitations">
              <h2>Invitations waiting</h2>
              <p className="muted small">People become helpers only once they accept.</p>
              <ul className="user-list">
                {data.invites.map((i) => (
                  <li key={i.inviteId} className="user-row" aria-label={i.email}>
                    <div className="picker-result">
                      <div>
                        <strong>{i.email}</strong>
                        <div className="small">{i.super ? 'Super helper' : `Pods: ${podNames(i.pods)}`}</div>
                        <div className="muted small">
                          {i.status === 'expired' ? (
                            <span className="badge">Expired</span>
                          ) : (
                            `Sent ${formatTimestamp(i.createdAt)}, works until ${formatTimestamp(i.expiresAt)}`
                          )}
                        </div>
                      </div>
                      {i.status === 'pending' && (
                        <button className="secondary" disabled={busy} onClick={() => revoke(i)}>
                          Cancel invitation
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}

/** Checkboxes for the swap's pods. */
function PodPicker({
  pods,
  initial,
  label,
  busy,
  onSave,
  onCancel,
}: {
  pods: NamedPod[];
  initial: string[];
  label: string;
  busy: boolean;
  onSave: (podIds: string[]) => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState(new Set(initial));
  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <fieldset className="stack">
      <legend>Which pods?</legend>
      {pods.map((p) => (
        <label key={p.podId} className="checkbox">
          <input type="checkbox" checked={chosen.has(p.podId)} onChange={() => toggle(p.podId)} />
          {p.name}
        </label>
      ))}
      <p className="toolbar">
        <button type="button" disabled={busy || chosen.size === 0} onClick={() => onSave(pods.map((p) => p.podId).filter((id) => chosen.has(id)))}>
          {label}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </p>
    </fieldset>
  );
}

/**
 * Pick one of the swap's participants by name, or type anyone's email. Either way they get an
 * email and become a helper only when they accept.
 */
function AddHelper({
  swapId,
  pods,
  onSent,
  onCancel,
}: {
  swapId: string;
  pods: NamedPod[];
  onSent: (notice: string) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Candidate[]>([]);
  const [person, setPerson] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [asSuper, setAsSuper] = useState(false);
  const typed = query.trim();
  const isEmail = EMAIL_RE.test(typed);

  // Search as they type; a newer search replaces an older one.
  useEffect(() => {
    if (person || typed.length < 2) {
      setResults([]);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      api<{ people: Candidate[] }>(`/api/swaps/${swapId}/helper-candidates?q=${encodeURIComponent(typed)}`)
        .then((r) => !stale && setResults(r.people))
        .catch(() => {});
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [typed, person, swapId]);

  async function send(podIds: string[]) {
    setBusy(true);
    setError('');
    try {
      const role = asSuper ? { super: true } : { podIds };
      const body = person ? { userId: person.userId, ...role } : { email: typed, ...role };
      const r = await api<{ invite: { email: string }; emailed: boolean }>(`/api/swaps/${swapId}/helper-invites`, {
        method: 'POST',
        body,
      });
      const who = person ? person.name : r.invite.email;
      onSent(
        r.emailed
          ? `Sent an invitation to ${who}. They'll become a ${asSuper ? 'super helper' : 'helper'} when they accept.`
          : `Saved the invitation for ${who}, but the email could not be sent. Please try again.`,
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const ready = person || isEmail;

  return (
    <section className="panel stack" aria-label="Add helper">
      <h2>Add helper</h2>
      {person ? (
        <p>
          Inviting <strong>{person.name}</strong> ({person.email}){' '}
          <button
            className="secondary"
            onClick={() => {
              setPerson(null);
              setQuery('');
            }}
          >
            Pick someone else
          </button>
        </p>
      ) : (
        <form onSubmit={(e: FormEvent) => e.preventDefault()} className="stack">
          <label htmlFor="helper-search">Type a name from this swap, or anyone's email address</label>
          <input
            id="helper-search"
            type="search"
            autoComplete="off"
            placeholder="Name or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {results.length > 0 && (
            <ul className="user-list">
              {results.map((c) => (
                <li key={c.userId} className="user-row" aria-label={c.email}>
                  <div className="picker-result">
                    <div>
                      <strong>{c.name}</strong> <InstagramLink handle={c.instagramHandle} />
                      <div className="muted small">{c.email}</div>
                    </div>
                    <button type="button" onClick={() => setPerson(c)}>
                      Choose
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {typed.length >= 2 && results.length === 0 && !isEmail && (
            <p className="muted small">Nobody in this swap matches. To invite someone else, type their full email address.</p>
          )}
          {isEmail && results.length === 0 && (
            <p className="small">
              We'll email an invitation to <strong>{typed}</strong>. They don't need an account yet.
            </p>
          )}
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {ready && (
        <div className="stack">
          <label className="checkbox">
            <input type="checkbox" checked={asSuper} onChange={(e) => setAsSuper(e.target.checked)} />
            Super helper: help run the whole swap
          </label>
          {asSuper && (
            <p className="small muted">
              {SUPER_TEXT} If they've also joined the swap, they'll be able to see who is making for them.
            </p>
          )}
        </div>
      )}
      {ready && asSuper ? (
        <p className="toolbar">
          <button type="button" disabled={busy} onClick={() => send([])}>
            Send invitation
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        </p>
      ) : ready ? (
        <PodPicker pods={pods} initial={[]} label="Send invitation" busy={busy} onSave={send} onCancel={onCancel} />
      ) : (
        <p>
          <button className="secondary" onClick={onCancel}>
            Cancel
          </button>
        </p>
      )}
    </section>
  );
}
