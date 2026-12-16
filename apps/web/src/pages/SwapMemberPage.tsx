import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import type { Address } from '../swaps/address';
import { MailingAddress } from '../swaps/MailingAddress';
import { InstagramLink, memberPath, PersonPicker, podPath, SkillSelect, TrackingLink } from '../swaps/manage';
import { formatTimestamp, MAX_RECIPIENTS, type Access, type Paired, type Person, type Pod, type SwapMember } from '../swaps/swaps';

type Detail = SwapMember & { address: Address | null };

/**
 * Everything the manager knows about one participant, and where they fix who makes for whom.
 * Helpers see the same page for people in their pods, read-only and without skill.
 */
export default function SwapMemberPage() {
  const { swapId = '', userId = '' } = useParams();
  const [member, setMember] = useState<Detail | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const helper = access?.role === 'helper';
  const [pods, setPods] = useState<Pod[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<{ member: Detail; access?: Access }>(`/api/swaps/${swapId}/members/${userId}`)
      .then((r) => {
        setMember(r.member);
        if (r.access) setAccess(r.access);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    setError('');
    load();
    api<{ pods: Pod[] }>(`/api/swaps/${swapId}/pods`)
      .then((r) => setPods(r.pods))
      .catch(() => {});
  }, [swapId, userId]);

  async function change(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const assign = (makerId: string, recipientId: string, on: boolean) =>
    change(() => api(`/api/swaps/${swapId}/assignments/${makerId}/${recipientId}`, { method: on ? 'PUT' : 'DELETE', body: {} }));
  const movePod = (podId: string) =>
    change(() => api(`/api/swaps/${swapId}/pods/${podId}/members`, { method: 'PUT', body: { userIds: [userId] } }));


  return (
    <main className="stack wide">
      <p>
        <Link to={`/manage/swaps/${swapId}/members`}>← {helper ? 'People in your pods' : 'Who has joined'}</Link>
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {member && (
        <>
          <h1>{member.name}</h1>
          <p className="muted">{member.email}</p>
          <div className="member-tools">
            <InstagramLink handle={member.instagramHandle} confirmed={member.instagramConfirmed} />
            {!helper && <SkillSelect swapId={swapId} member={member} onSaved={(skillLevel) => setMember({ ...member, skillLevel })} />}
          </div>
          {helper ? (
            <p>
              Pod: <Link to={podPath(swapId, member.pod.podId)}>{member.pod.name}</Link>
            </p>
          ) : (
            <div>
              <label htmlFor="pod">Pod</label>
              <select id="pod" value={member.pod.podId} disabled={busy} onChange={(e) => movePod(e.target.value)}>
                {pods.map((p) => (
                  <option key={p.podId} value={p.podId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {member.address && (
            <section>
              <h2>Mailing address</h2>
              <MailingAddress address={member.address} />
            </section>
          )}
          <section>
            <h2>Contact and preferences</h2>
            <dl className="details">
              <dt>Phone</dt>
              <dd>{member.phone ? <a href={`tel:${member.phone.replace(/\s+/g, '')}`}>{member.phone}</a> : 'Not given'}</dd>
              <dt>Favorite sweet treat</dt>
              <dd>{member.favoriteTreat ?? 'Not given'}</dd>
              <dt>Willing to ship internationally</dt>
              <dd>{member.shipsInternationally === null ? 'Not answered' : member.shipsInternationally ? 'Yes' : 'No'}</dd>
            </dl>
          </section>

          <section className="stack">
            <h2>Making for</h2>
            {member.makingFor.length === 0 && <p className="badge">Not making for anyone yet</p>}
            <PairList
              swapId={swapId}
              people={member.makingFor}
              busy={busy}
              removeLabel={(p) => `Stop making for ${p.name}`}
              onRemove={helper ? undefined : (p) => assign(userId, p.userId, false)}
            />
            {helper ? null : member.makingFor.length < MAX_RECIPIENTS ? (
              <PersonPicker
                swapId={swapId}
                label={`Find someone for ${member.name} to make for`}
                action={(m) =>
                  m.userId === userId ? (
                    <span className="muted">This is {member.name}</span>
                  ) : member.makingFor.some((p) => p.userId === m.userId) ? (
                    <span className="muted">Already making for them</span>
                  ) : (
                    <button disabled={busy} onClick={() => assign(userId, m.userId, true)}>
                      Make for {m.name}
                    </button>
                  )
                }
              />
            ) : (
              <p className="muted">
                {member.name} is making for {MAX_RECIPIENTS} people, which is the most one person can.
              </p>
            )}
          </section>

          <section className="stack">
            <h2>Made by</h2>
            {member.madeBy.length === 0 && <p className="badge">Nobody is making for {member.name} yet</p>}
            <PairList
              swapId={swapId}
              people={member.madeBy}
              busy={busy}
              removeLabel={(p) => `${p.name} stops making for them`}
              onRemove={helper ? undefined : (p) => assign(p.userId, userId, false)}
            />
          </section>
        </>
      )}
    </main>
  );
}

function PairList({
  swapId,
  people,
  busy,
  removeLabel,
  onRemove,
}: {
  swapId: string;
  people: Paired[];
  busy: boolean;
  removeLabel: (p: Person) => string;
  /** Left out for helpers, who can't change pairings. */
  onRemove?: (p: Person) => void;
}) {
  // Removing a shipped pairing deletes its tracking number, so it asks twice: here, then confirm().
  const [warning, setWarning] = useState<string | null>(null);
  if (people.length === 0) return null;

  function remove(p: Paired) {
    if (!onRemove) return;
    if (!p.shipped) return onRemove(p);
    if (!window.confirm(`Remove a pairing that has already shipped? Its tracking number will be deleted, and this can't be undone.`)) return;
    setWarning(null);
    onRemove(p);
  }

  return (
    <ul className="user-list">
      {people.map((p) => (
        <li key={p.userId} className="user-row stack" aria-label={p.name}>
          <div className="picker-result">
            <div>
              <Link to={memberPath(swapId, p.userId)}>{p.name}</Link> <InstagramLink handle={p.instagramHandle} />
              {p.shipped && (
                <div className="small confirmed">
                  📦 Shipped {formatTimestamp(p.shipped.shippedAt)}: <TrackingLink shipment={p.shipped} />
                </div>
              )}
            </div>
            {onRemove && (
              <button
                className="secondary"
                disabled={busy || warning === p.userId}
                onClick={() => (p.shipped ? setWarning(p.userId) : onRemove(p))}
              >
                {removeLabel(p)}
              </button>
            )}
          </div>
          {p.shipped && warning === p.userId && (
            <div className="warning big-warning stack" role="alert">
              <p className="tight">
                <strong>Stop! This package has already been shipped.</strong>
              </p>
              <p className="tight">
                Removing this pairing permanently deletes its tracking number (<TrackingLink shipment={p.shipped} />). The person
                receiving it will no longer see it on the swap page, and nobody is told. Only do this if the pairing was a mistake
                and you have saved the tracking number somewhere else.
              </p>
              <p className="toolbar">
                <button className="secondary" onClick={() => setWarning(null)}>
                  Keep the pairing
                </button>
                <button disabled={busy} onClick={() => remove(p)}>
                  Yes, remove it and delete the tracking
                </button>
              </p>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
