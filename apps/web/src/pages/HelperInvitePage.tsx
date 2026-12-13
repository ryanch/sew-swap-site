import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';

type Invite = {
  swap: { swapId: string; title: string };
  super: boolean;
  pods: { podId: string; name: string }[];
  inviterName: string | null;
  status: 'pending' | 'expired' | 'revoked' | 'accepted';
  acceptedByYou: boolean;
  alreadyHelper: boolean;
};

/** Where the helper invite email leads. The person signs in first (RequireAuth brings them back). */
export default function HelperInvitePage() {
  const { token = '' } = useParams();
  const { user } = useAuth();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    api<Invite>(`/api/helper-invites/${encodeURIComponent(token)}`)
      .then(setInvite)
      .catch((e) => setError(e.message));
  }, [token]);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/helper-invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body: {} });
      setAccepted(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const done = accepted || invite?.acceptedByYou;
  const pods = invite?.pods.map((p) => p.name).join(', ');

  return (
    <main className="stack">
      <h1>{invite?.super ? 'Be a super helper' : 'Be a helper'}</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {invite && done && (
        <div className="notice stack">
          <p className="tight">
            <strong>
              You're a {invite.super ? 'super helper' : 'helper'} for {invite.swap.title}.
            </strong>{' '}
            Thank you!
          </p>
          {invite.super ? (
            <Link className="button full" to={`/swaps/${invite.swap.swapId}`}>
              Go to the swap
            </Link>
          ) : (
            <Link className="button full" to={`/my-pods/${invite.swap.swapId}`}>
              Manage my pods
            </Link>
          )}
        </div>
      )}
      {invite && !done && invite.status === 'pending' && invite.super && (
        <>
          <p>
            {invite.inviterName ?? 'The organizer'} has asked you to be a super helper for <strong>{invite.swap.title}</strong>,
            helping to run the whole swap.
          </p>
          <p>As a super helper you can do everything the organizer can:</p>
          <ul>
            <li>see everyone who signed up, their addresses and skill levels</li>
            <li>sort people into pods and decide who makes for whom</li>
            <li>send the partner emails and reminders</li>
            <li>edit the swap and add other helpers</li>
          </ul>
          <p className="muted">Only the organizer can delete the swap.</p>
          <p className="muted small">You're signed in as {user?.email}.</p>
          <button className="full" disabled={busy} onClick={accept}>
            Yes, I'll help
          </button>
        </>
      )}
      {invite && !done && invite.status === 'pending' && !invite.super && (
        <>
          <p>
            {invite.inviterName ?? 'The organizer'} has asked you to help with <strong>{invite.swap.title}</strong>, looking after{' '}
            {invite.pods.length === 1 ? 'the pod' : 'the pods'} <strong>{pods}</strong>.
          </p>
          <p>As a helper you can:</p>
          <ul>
            <li>see the people in your pods, their addresses and who they're making for</li>
            <li>see whether their packages have shipped</li>
            <li>send them reminders to confirm and to ship</li>
          </ul>
          <p className="muted">Only the organizer rates skill and decides who makes for whom.</p>
          <p className="muted small">You're signed in as {user?.email}.</p>
          <button className="full" disabled={busy} onClick={accept}>
            Yes, I'll help
          </button>
        </>
      )}
      {invite && !done && invite.status !== 'pending' && (
        <p>
          {invite.status === 'expired'
            ? 'This invitation has expired. Please ask the organizer to send a new one.'
            : invite.status === 'revoked'
              ? 'This invitation was cancelled by the organizer.'
              : 'This invitation has already been used.'}
        </p>
      )}
      <p>
        <Link to="/">← Home</Link>
      </p>
    </main>
  );
}
