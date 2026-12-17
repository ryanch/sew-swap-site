import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { PublishPanel, usePublishSummary } from '../swaps/manage';
import { carrierLabel, DATE_FIELDS, formatDate, formatTimestamp, type Shipment, type SignUpStatus, type Swap } from '../swaps/swaps';

type SwapData = {
  swap: Swap;
  canEdit: boolean;
  /** The pods the caller helps with in this swap, or null when they aren't a helper. */
  helperPods: string[] | null;
  signUpStatus: SignUpStatus;
  /** `packages` are on their way to the caller. Only the tracking: who made them stays a surprise. */
  membership: { joinedAt: string; packages: Shipment[] } | null;
};

/** The participant's incoming packages, once makers are published. */
function YourPackages({ packages }: { packages: Shipment[] }) {
  return (
    <section className="panel stack" aria-label="Your package">
      <h2>Your package</h2>
      {packages.length === 0 && <p className="tight">Not shipped yet. We'll email you the tracking number when it is.</p>}
      {packages.map((p) => (
        <div key={`${p.carrier}-${p.trackingNumber}`} className="stack">
          <p className="tight">
            📦 A package is on its way to you! Shipped {formatTimestamp(p.shippedAt)}
            {p.carrier !== 'other' && ` with ${carrierLabel(p.carrier)}`}.
          </p>
          <p className="tight">
            Tracking number: <strong>{p.trackingNumber}</strong>
          </p>
          {p.trackingUrl && (
            <p className="tight">
              <a className="button" href={p.trackingUrl} target="_blank" rel="noreferrer">
                Track my package
              </a>
            </p>
          )}
        </div>
      ))}
    </section>
  );
}

export default function SwapDetailPage() {
  const { swapId } = useParams();
  const [data, setData] = useState<SwapData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<SwapData>(`/api/swaps/${swapId}`)
      .then(setData)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, [swapId]);

  async function leave() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/swaps/${swapId}/membership`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="stack wide">
      <p>
        <Link to="/swaps">← All swaps</Link>
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <section className="panel stack">
            <h1>{data.swap.title}</h1>
            {data.swap.description && <p style={{ whiteSpace: 'pre-wrap' }}>{data.swap.description}</p>}
            {data.swap.rulesPostUrl && (
              <p>
                For more information,{' '}
                <a href={data.swap.rulesPostUrl} target="_blank" rel="noopener">
                  view the post here
                </a>
                .
              </p>
            )}
            <dl className="dates">
              {DATE_FIELDS.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{formatDate(data.swap[key])}</dd>
                </div>
              ))}
            </dl>
            {data.swap.progressPostDirections && (
              <section className="stack" aria-label="Progress post">
                <h2>Progress post</h2>
                <p className="tight">
                  Due <strong>{formatDate(data.swap.makingDeadline)}</strong>. We'll email you a reminder that day.
                </p>
                <p className="tight" style={{ whiteSpace: 'pre-wrap' }}>
                  {data.swap.progressPostDirections}
                </p>
              </section>
            )}
            {data.canEdit && (
              <p className="muted small">
                {data.swap.progressPostEmailedAt
                  ? `Progress post reminders were emailed to makers on ${formatTimestamp(data.swap.progressPostEmailedAt)}.`
                  : `Progress post reminders will be emailed to everyone making for someone on ${formatDate(data.swap.makingDeadline)}.`}
              </p>
            )}
            {data.canEdit && (
              <p className="muted small">
                {data.swap.shipReminderEmailedAt
                  ? `Ship-by reminders were emailed to makers on ${formatTimestamp(data.swap.shipReminderEmailedAt)}.`
                  : `Ship-by reminders will be emailed on ${formatDate(data.swap.shipBy)} to makers who haven't added tracking yet (once makers are published).`}
              </p>
            )}
            {data.membership ? (
              <>
                <p>We've received your sign-up. The organizer will review it.</p>
                {data.swap.makersPublishedAt && (
                  <p>
                    <Link className="button" to="/makes">
                      See who you're making for
                    </Link>
                  </p>
                )}
                {data.swap.makersPublishedAt && <YourPackages packages={data.membership.packages} />}
                <p>
                  {data.signUpStatus === 'open' && (
                    <>
                      <Link className="button secondary" to={`/swaps/${data.swap.swapId}/join`}>
                        Change my details
                      </Link>{' '}
                    </>
                  )}
                  <button className="secondary" disabled={busy} onClick={leave}>
                    Leave this swap
                  </button>
                </p>
              </>
            ) : data.signUpStatus === 'open' ? (
              <p>
                <Link className="button" to={`/swaps/${data.swap.swapId}/join`}>
                  Join this swap
                </Link>
              </p>
            ) : (
              <p className="muted">
                {data.signUpStatus === 'upcoming'
                  ? `Sign-up opens on ${formatDate(data.swap.signUpOpens)}.`
                  : 'Sign-up for this swap has closed.'}
              </p>
            )}
          </section>
          {data.canEdit && <ManagerPublish swapId={data.swap.swapId} />}
          {data.canEdit && (
            <p>
              <Link className="button secondary" to={`/manage/swaps/${data.swap.swapId}/edit`}>
                Edit this swap
              </Link>{' '}
              <Link className="button secondary" to={`/manage/swaps/${data.swap.swapId}/members`}>
                See who's signed up
              </Link>{' '}
              <Link className="button secondary" to={`/manage/swaps/${data.swap.swapId}/pods`}>
                Pods and pairings
              </Link>{' '}
              <Link className="button secondary" to={`/manage/swaps/${data.swap.swapId}/helpers`}>
                Helpers
              </Link>
            </p>
          )}
          {!data.canEdit && data.helperPods && (
            <p>
              <Link className="button" to={`/my-pods/${data.swap.swapId}`}>
                Manage my pods
              </Link>
            </p>
          )}
        </>
      )}
    </main>
  );
}

/** The publish panel for the swap's managers, linking to the members page to follow up. */
function ManagerPublish({ swapId }: { swapId: string }) {
  const { summary, reload } = usePublishSummary(swapId);
  if (!summary) return null;
  return (
    <PublishPanel
      swapId={swapId}
      summary={summary}
      onPublished={reload}
      pendingAction={
        <p>
          <Link className="button secondary" to={`/manage/swaps/${swapId}/members?needs=confirmation`}>
            Show who hasn't confirmed
          </Link>
        </p>
      }
      shipAction={
        <p>
          <Link className="button secondary" to={`/manage/swaps/${swapId}/members?needs=shipping`}>
            Show who hasn't shipped
          </Link>
        </p>
      }
    />
  );
}
