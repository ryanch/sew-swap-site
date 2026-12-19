import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { MemberRow, PublishPanel, usePublishSummary } from '../swaps/manage';
import {
  formatTimestamp,
  MAX_REMINDERS_PER_BATCH,
  membersUrl,
  people,
  type Access,
  type MembersPage,
  type Swap,
  type SwapMember,
} from '../swaps/swaps';

type Needs = '' | 'maker' | 'recipient' | 'confirmation' | 'shipping';
const NEEDS: Needs[] = ['', 'maker', 'recipient', 'confirmation', 'shipping'];
type Ships = '' | 'yes' | 'no' | 'unknown';
const SHIPS: Ships[] = ['', 'yes', 'no', 'unknown'];
type Volunteer = '' | 'guardian' | 'angel';
const VOLUNTEERS: Volunteer[] = ['', 'guardian', 'angel'];

type ReminderResult = {
  /** Queued to go out in the next minute or so (locally, already sent). */
  queued: number;
  failed: number;
  skippedRecent: number;
  skippedConfirmed?: number;
  skippedShipped?: number;
  skippedNotYours?: number;
};

/**
 * Who has joined a swap. The API answers for that swap's managers and admins, and for its helpers,
 * who see only the people in their pods (without skill) and can send them reminders.
 */
export default function SwapMembersPage() {
  const { swapId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const needs: Needs = NEEDS.find((n) => n && n === params.get('needs')) ?? '';
  const ships: Ships = SHIPS.find((s) => s && s === params.get('ships')) ?? '';
  const volunteer: Volunteer = VOLUNTEERS.find((v) => v && v === params.get('volunteer')) ?? '';
  const setFilter = (key: 'needs' | 'ships' | 'volunteer', value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const setNeeds = (n: Needs) => setFilter('needs', n);
  const [members, setMembers] = useState<SwapMember[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const publish = usePublishSummary(swapId);
  const [access, setAccess] = useState<Access | null>(null);
  const [swap, setSwap] = useState<Swap | null>(null);
  const helper = access?.role === 'helper';
  // Helpers can't read the publish summary, so they go by the swap itself.
  const published = Boolean(publish.summary?.publishedAt ?? swap?.makersPublishedAt);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reminderNotice, setReminderNotice] = useState('');
  const [sending, setSending] = useState(false);
  // The filters that remind people. Reminders go out a batch at a time, so these lists load a batch at a time.
  const reminderKind = needs === 'confirmation' ? 'confirm' : needs === 'shipping' ? 'ship' : null;
  const pageSize = reminderKind ? MAX_REMINDERS_PER_BATCH : undefined;

  // Changing the filter while a page is loading must not let the older answer win.
  const latest = useRef(0);
  const load = (after?: string) => {
    const request = ++latest.current;
    return api<MembersPage>(membersUrl(swapId, { needs: needs || undefined, ships: ships || undefined, volunteer: volunteer || undefined, after, limit: pageSize }))
      .then((r) => {
        if (request !== latest.current) return;
        setMembers((prev) => (after ? [...prev, ...r.members] : r.members));
        setTotal(r.total);
        setCursor(r.nextCursor);
        if (r.access) setAccess(r.access);
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    setSelected(new Set());
    load();
  }, [swapId, needs, ships, volunteer]);

  useEffect(() => {
    api<{ swap: Swap }>(`/api/swaps/${swapId}`)
      .then((r) => setSwap(r.swap))
      .catch(() => {});
  }, [swapId]);

  const replace = (m: SwapMember) => setMembers((list) => list.map((x) => (x.userId === m.userId ? m : x)));

  const toggle = (userId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else if (next.size < MAX_REMINDERS_PER_BATCH) next.add(userId);
      return next;
    });

  async function sendReminders() {
    const what = reminderKind === 'ship' ? 'a shipping reminder' : 'a reminder';
    if (!window.confirm(`Email ${what} to ${people(selected.size)}?`)) return;
    setSending(true);
    setError('');
    setReminderNotice('');
    try {
      const r = await api<ReminderResult>(`/api/swaps/${swapId}/reminders`, {
        method: 'POST',
        body: { userIds: [...selected], kind: reminderKind },
      });
      const parts = [`Sending ${r.queued} ${reminderKind === 'ship' ? 'shipping ' : ''}${r.queued === 1 ? 'reminder' : 'reminders'}.`];
      if (r.skippedRecent) parts.push(`Skipped ${people(r.skippedRecent)} reminded in the last day.`);
      if (r.skippedConfirmed) parts.push(`Skipped ${people(r.skippedConfirmed)} who already confirmed.`);
      if (r.skippedShipped) parts.push(`Skipped ${people(r.skippedShipped)} who already shipped everything.`);
      if (r.skippedNotYours) parts.push(`Skipped ${people(r.skippedNotYours)} who aren't in your pods.`);
      if (r.failed) parts.push(`${r.failed} could not be sent.`);
      setReminderNotice(parts.join(' '));
      setSelected(new Set());
      await Promise.all([load(), helper ? null : publish.reload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const reminding = published && reminderKind !== null;

  return (
    <main className="stack wide">
      <p>
        <Link to={`/swaps/${swapId}`}>← Back to the swap</Link>
      </p>
      <h1>{helper ? 'People in your pods' : 'Who has joined'}</h1>
      {swap && <p className="muted">{swap.title}</p>}
      {helper && !published && (
        <p className="notice">Makers haven't been announced yet. Once they are, you can send reminders from here.</p>
      )}
      {publish.summary && (
        <PublishPanel
          swapId={swapId}
          summary={publish.summary}
          onPublished={() => {
            publish.reload();
            load();
          }}
          pendingAction={
            needs !== 'confirmation' && (
              <p>
                <button className="secondary" onClick={() => setNeeds('confirmation')}>
                  Show who hasn't confirmed
                </button>
              </p>
            )
          }
          shipAction={
            needs !== 'shipping' && (
              <p>
                <button className="secondary" onClick={() => setNeeds('shipping')}>
                  Show who hasn't shipped
                </button>
              </p>
            )
          }
        />
      )}
      <p className="toolbar">
        {helper ? (
          <Link className="button secondary" to={`/my-pods/${swapId}`}>
            My pods
          </Link>
        ) : (
          <>
            <Link className="button secondary" to={`/manage/swaps/${swapId}/pods`}>
              Pods and pairings
            </Link>
            <Link className="button secondary" to={`/manage/swaps/${swapId}/helpers`}>
              Helpers
            </Link>
          </>
        )}
        <a className="button secondary" href={`/api/swaps/${swapId}/export.csv`} download>
          Download CSV
        </a>
      </p>
      <div>
        <label htmlFor="needs">Show</label>
        <select id="needs" value={needs} onChange={(e) => setNeeds(e.target.value as Needs)}>
          <option value="">Everyone</option>
          <option value="maker">Needs attention: nobody is making for them</option>
          <option value="recipient">Needs attention: not making for anyone</option>
          <option value="confirmation">Hasn't confirmed who they're making for</option>
          <option value="shipping">Hasn't shipped everything</option>
        </select>
      </div>
      <div>
        <label htmlFor="ships">Willing to ship internationally</label>
        <select id="ships" value={ships} onChange={(e) => setFilter('ships', e.target.value)}>
          <option value="">Anyone</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
          <option value="unknown">Not answered</option>
        </select>
      </div>
      <div>
        <label htmlFor="volunteer">Volunteers</label>
        <select id="volunteer" value={volunteer} onChange={(e) => setFilter('volunteer', e.target.value)}>
          <option value="">Anyone</option>
          <option value="guardian">Wants to be a Swap Guardian</option>
          <option value="angel">Wants to be a Swap Angel</option>
        </select>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {reminderNotice && <p className="notice">{reminderNotice}</p>}
      {total !== null &&
        (needs || ships || volunteer ? (
          <p>{total === 1 ? '1 person.' : `${total} people.`}</p>
        ) : (
          <p>{total === 1 ? '1 person has joined.' : `${total} people have joined.`}</p>
        ))}
      {reminding && members.length > 0 && (
        <div className="toolbar" role="group" aria-label="Reminders">
          <button
            className="secondary"
            onClick={() => setSelected(new Set(members.slice(0, MAX_REMINDERS_PER_BATCH).map((m) => m.userId)))}
          >
            {members.length > MAX_REMINDERS_PER_BATCH ? `Select the first ${MAX_REMINDERS_PER_BATCH}` : 'Select all shown'}
          </button>
          {selected.size > 0 && (
            <button className="secondary" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          )}
          <button disabled={sending || selected.size === 0} onClick={sendReminders}>
            Send {reminderKind === 'ship' ? 'shipping reminder' : 'reminder'} to {people(selected.size)}
          </button>
          <span className="muted small">Up to {MAX_REMINDERS_PER_BATCH} at a time.</span>
        </div>
      )}
      <ul className="user-list">
        {members.map((m) => (
          <MemberRow key={m.userId} swapId={swapId} member={m} onChange={replace} published={published} helper={helper}>
            {reminding && (
              <div className="toolbar">
                <label className="checkbox">
                  <input type="checkbox" checked={selected.has(m.userId)} onChange={() => toggle(m.userId)} />
                  Remind {m.name}
                </label>
                <span className="muted small">
                  {(() => {
                    const last = reminderKind === 'ship' ? m.lastShipRemindedAt : m.lastRemindedAt;
                    return last ? `Last reminded ${formatTimestamp(last)}` : 'Never reminded';
                  })()}
                </span>
              </div>
            )}
          </MemberRow>
        ))}
      </ul>
      {cursor && (
        <p>
          <button className="secondary" onClick={() => load(cursor)}>
            Show more
          </button>
        </p>
      )}
    </main>
  );
}
