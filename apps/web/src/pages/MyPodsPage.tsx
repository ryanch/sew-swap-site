import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { podPath } from '../swaps/manage';
import type { HelpingSwap, Pod, Swap } from '../swaps/swaps';

/**
 * "Manage my pods" for helpers. At /my-pods: the swaps they help with (one swap goes straight to it).
 * At /my-pods/:swapId: their pods in that swap.
 */
export default function MyPodsPage() {
  const { swapId } = useParams();
  return swapId ? <SwapPods swapId={swapId} /> : <HelpingList />;
}

function HelpingList() {
  const [swaps, setSwaps] = useState<HelpingSwap[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ helping: HelpingSwap[] }>('/api/me/swaps')
      .then((r) => setSwaps(r.helping))
      .catch((e) => setError(e.message));
  }, []);

  if (swaps?.length === 1) return <Navigate to={`/my-pods/${swaps[0].swapId}`} replace />;
  return (
    <main className="stack">
      <p>
        <Link to="/">← Home</Link>
      </p>
      <h1>Manage my pods</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {swaps && swaps.length === 0 && <p>You aren't helping with any swaps.</p>}
      {swaps && swaps.length > 1 && (
        <>
          <p>Pick a swap:</p>
          <ul className="user-list">
            {swaps.map((s) => (
              <li key={s.swapId} className="user-row pod-card" aria-label={s.title}>
                <Link to={`/my-pods/${s.swapId}`}>
                  <strong>{s.title}</strong>
                </Link>
                <span className="muted">{s.podCount === 1 ? '1 pod' : `${s.podCount} pods`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

function SwapPods({ swapId }: { swapId: string }) {
  const [data, setData] = useState<{ swap: Swap; pods: Pod[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ swap: Swap; pods: Pod[] }>(`/api/me/helping/${swapId}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [swapId]);

  return (
    <main className="stack">
      <p>
        <Link to="/my-pods">← Manage my pods</Link>
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <h1>Your pods</h1>
          <p className="muted">
            <Link to={`/swaps/${swapId}`}>{data.swap.title}</Link>
          </p>
          {data.pods.length === 0 ? (
            <p>You don't have any pods in this swap right now. The organizer can give you some.</p>
          ) : (
            <ul className="user-list">
              {data.pods.map((p) => (
                <li key={p.podId} className="user-row pod-card" aria-label={p.name}>
                  <Link to={podPath(swapId, p.podId)}>
                    <strong>{p.name}</strong>
                  </Link>
                  <span className="muted">{p.count === 1 ? '1 person' : `${p.count} people`}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="toolbar">
            <Link className="button secondary" to={`/manage/swaps/${swapId}/members`}>
              Everyone in my pods
            </Link>
            {data.swap.makersPublishedAt && (
              <>
                <Link className="button secondary" to={`/manage/swaps/${swapId}/members?needs=confirmation`}>
                  Who hasn't confirmed
                </Link>
                <Link className="button secondary" to={`/manage/swaps/${swapId}/members?needs=shipping`}>
                  Who hasn't shipped
                </Link>
              </>
            )}
          </p>
          <p className="muted small">
            You can see the people in your pods and send them reminders. Only the organizer can rate skill or pair people.
          </p>
        </>
      )}
    </main>
  );
}
