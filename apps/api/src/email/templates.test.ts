import assert from 'node:assert/strict';
import { test } from 'node:test';
import { helperInviteEmail, longDate, makersPublishedEmail, newPairingEmail, packageShippedEmail, progressPostEmail, reminderEmail, shipReminderEmail, signupReceivedEmail } from './templates';

const swap = { title: 'Pincushions <&>', shipBy: '2026-11-05' };

test('longDate keeps the day whatever the timezone', () => {
  assert.equal(longDate('2026-11-05'), 'November 5, 2026');
  assert.equal(longDate('2027-01-01'), 'January 1, 2027');
});

test('confirm emails link to /makes and give the ship date', () => {
  for (const make of [makersPublishedEmail, newPairingEmail, reminderEmail]) {
    const email = make(swap, 'https://sew.example');
    assert.match(email.text, /https:\/\/sew\.example\/makes/);
    assert.match(email.html, /href="https:\/\/sew\.example\/makes"/);
    assert.match(email.text, /ship by November 5, 2026/);
    assert.match(email.subject, /Pincushions <&>/);
    // The title is escaped in HTML.
    assert.doesNotMatch(email.html, /<&>/);
    assert.match(email.html, /Pincushions &lt;&amp;&gt;/);
  }
});

test('the ship reminder gives the ship date and links to /makes', () => {
  const email = shipReminderEmail(swap, 'https://sew.example', '2026-10-01');
  assert.match(email.text, /Please ship by November 5, 2026/);
  assert.match(email.text, /https:\/\/sew\.example\/makes/);
  assert.match(email.html, /href="https:\/\/sew\.example\/makes"/);
  assert.doesNotMatch(email.html, /<&>/);
  // After the date it says it was due.
  assert.match(shipReminderEmail(swap, 'https://sew.example', '2026-11-06').text, /The ship-by date was November 5, 2026/);
});

test('the shipped email has the tracking number and link', () => {
  const s = { swapId: 's1', title: swap.title };
  const email = packageShippedEmail(s, { carrier: 'UPS', trackingNumber: '1Z999', trackingUrl: 'https://www.ups.com/track?tracknum=1Z999' }, 'https://sew.example');
  assert.match(email.text, /UPS tracking number: 1Z999/);
  assert.match(email.text, /https:\/\/www\.ups\.com\/track\?tracknum=1Z999/);
  assert.match(email.html, /Track my package/);
  assert.match(email.text, /https:\/\/sew\.example\/swaps\/s1/);
  // With no link (carrier "Other") there's no button.
  const other = packageShippedEmail(s, { carrier: null, trackingNumber: 'AB123456', trackingUrl: null }, 'https://sew.example');
  assert.match(other.text, /Tracking number: AB123456/);
  assert.doesNotMatch(other.html, /Track my package/);
});

test('the helper invite links to the invitation, names the pods and escapes HTML', () => {
  const email = helperInviteEmail(
    swap,
    { inviterName: 'Pat <b>', podNames: ['Pod 1', 'Pod 2'], token: 'tok-123', expiresOn: '2026-12-18' },
    'https://sew.example',
  );
  assert.match(email.text, /https:\/\/sew\.example\/helper-invite\/tok-123/);
  assert.match(email.text, /Pod 1, Pod 2 pods/);
  assert.match(email.text, /December 18, 2026/);
  assert.ok(!email.html.includes('<b>'));
  assert.ok(email.html.includes('Pat &lt;b&gt;'));
});

test('super helper invites say they help run the whole swap, without naming pods', () => {
  const email = helperInviteEmail(
    swap,
    { inviterName: 'Pat', podNames: [], super: true, token: 'tok-456', expiresOn: '2026-12-18' },
    'https://sew.example',
  );
  assert.match(email.subject, /help run this swap/);
  assert.match(email.text, /super helper/);
  assert.match(email.text, /Only the organizer can delete the swap/);
  assert.ok(!/ pods?\./.test(email.text.split('\n')[2]));
  assert.match(email.text, /https:\/\/sew\.example\/helper-invite\/tok-456/);
});

test('the sign-up email thanks them without saying they are in', () => {
  const email = signupReceivedEmail(
    { swapId: 's1', title: swap.title, signUpCloses: '2027-01-15', partnersAnnounced: '2027-01-22' },
    'https://sew.example',
  );
  assert.equal(email.subject, 'Pincushions <&>: we received your sign-up');
  assert.match(email.text, /sign-up closes on January 15, 2027/);
  assert.match(email.text, /around January 22, 2027/);
  assert.match(email.text, /doesn't mean you're in the swap yet/);
  assert.doesNotMatch(email.text, /you're in the swap!|you have joined|welcome to/i);
  assert.match(email.text, /https:\/\/sew\.example\/swaps\/s1/);
  assert.match(email.html, /href="https:\/\/sew\.example\/swaps\/s1"/);
  assert.doesNotMatch(email.html, /<&>/);
  assert.match(email.html, /Pincushions &lt;&amp;&gt;/);
});

test('the progress post email gives the directions and the swap post', () => {
  const s = { swapId: 's1', title: swap.title, progressPostDirections: 'Show your fabric pull.\nTag #pincushions <3', rulesPostUrl: 'https://blog.example/swap?a=1&b=2' };
  const email = progressPostEmail(s, 'https://sew.example');
  assert.equal(email.subject, 'Pincushions <&>: your progress post is due today');
  assert.match(email.text, /your progress post for the Pincushions <&> swap is due today\. If you have already posted it, thank you!/);
  assert.match(email.text, /Directions for your post:\nShow your fabric pull\.\nTag #pincushions <3/);
  assert.match(email.text, /view the swap post:\nhttps:\/\/blog\.example\/swap\?a=1&b=2/);
  assert.match(email.html, /Tag #pincushions &lt;3/);
  assert.match(email.html, /href="https:\/\/blog\.example\/swap\?a=1&amp;b=2"/);
  assert.doesNotMatch(email.html, /<&>|<3/);

  // Without directions or a post, it still reminds them and links the swap page.
  const plain = progressPostEmail({ ...s, progressPostDirections: '  ', rulesPostUrl: null }, 'https://sew.example');
  assert.doesNotMatch(plain.text, /Directions/);
  assert.match(plain.text, /see the swap page:\nhttps:\/\/sew\.example\/swaps\/s1/);
});
