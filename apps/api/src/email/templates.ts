import type { Email } from './mailer';

// Notification emails. Kept short with one big button, like the sign-in email: many swappers
// aren't comfortable with technology.

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 'YYYY-MM-DD' to 'March 5, 2026'. */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

type SwapInfo = { title: string; shipBy: string };

function confirmEmail(subject: string, lead: string, swap: SwapInfo, appBaseUrl: string): Email {
  const link = `${appBaseUrl}/makes`;
  const ship = longDate(swap.shipBy);
  const text = [
    'Hello!',
    '',
    lead,
    '',
    'Please sign in to Sew Swap to see who you are making for and confirm you can still make for them:',
    link,
    '',
    `Please ship by ${ship}.`,
  ].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>${escapeHtml(lead)}</p>
      <p>Please sign in to see who you are making for and confirm you can still make for them:</p>
      <p><a href="${link}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">See who I'm making for</a></p>
      <p>Please ship by <strong>${ship}</strong>.</p>
    </div>`;
  return { subject, text, html };
}

export const makersPublishedEmail = (swap: SwapInfo, appBaseUrl: string) =>
  confirmEmail(
    `${swap.title}: see who you're making for`,
    `Makers for ${swap.title} have been announced!`,
    swap,
    appBaseUrl,
  );

export const newPairingEmail = (swap: SwapInfo, appBaseUrl: string) =>
  confirmEmail(
    `${swap.title}: you have someone new to make for`,
    `The organizer of ${swap.title} has given you someone new to make for.`,
    swap,
    appBaseUrl,
  );

export const reminderEmail = (swap: SwapInfo, appBaseUrl: string) =>
  confirmEmail(
    `Reminder: please confirm who you're making for in ${swap.title}`,
    `This is a reminder from the organizer of ${swap.title}: you haven't confirmed who you're making for yet.`,
    swap,
    appBaseUrl,
  );

/** Asks a maker to ship, and to add the tracking number once they have. */
export function shipReminderEmail(swap: SwapInfo, appBaseUrl: string, today = new Date().toISOString().slice(0, 10)): Email {
  const link = `${appBaseUrl}/makes`;
  const ship = longDate(swap.shipBy);
  const when = swap.shipBy < today ? `The ship-by date was ${ship}.` : `Please ship by ${ship}.`;
  const subject = `Reminder: please ship your package for ${swap.title}`;
  const lead = `This is a reminder from the organizer of ${swap.title}. ${when}`;
  const text = [
    'Hello!',
    '',
    lead,
    '',
    "Once you've sent your package, please sign in to Sew Swap and add the tracking number:",
    link,
    '',
    "If you haven't confirmed who you're making for yet, you can do that there too.",
  ].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>${escapeHtml(lead)}</p>
      <p>Once you've sent your package, please sign in and add the tracking number:</p>
      <p><a href="${link}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">Add my tracking number</a></p>
      <p>If you haven't confirmed who you're making for yet, you can do that there too.</p>
    </div>`;
  return { subject, text, html };
}

/** Tells the recipient their package is on its way. It never names the maker. */
export function packageShippedEmail(
  swap: { swapId: string; title: string },
  /** `carrier` is the carrier's name, or null when the maker picked "Other". */
  shipment: { carrier: string | null; trackingNumber: string; trackingUrl: string | null },
  appBaseUrl: string,
): Email {
  const swapLink = `${appBaseUrl}/swaps/${swap.swapId}`;
  const subject = `${swap.title}: your package is on its way!`;
  const tracking = `${shipment.carrier ? `${shipment.carrier} tracking number` : 'Tracking number'}: ${shipment.trackingNumber}`;
  const text = [
    'Hello!',
    '',
    `Good news: your package from ${swap.title} has been shipped.`,
    '',
    tracking,
    ...(shipment.trackingUrl ? ['Track your package here:', shipment.trackingUrl] : []),
    '',
    'You can see this again on the swap page:',
    swapLink,
  ].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>Good news: your package from ${escapeHtml(swap.title)} has been shipped.</p>
      <p><strong>${escapeHtml(tracking)}</strong></p>
      ${
        shipment.trackingUrl
          ? `<p><a href="${escapeHtml(shipment.trackingUrl)}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">Track my package</a></p>`
          : ''
      }
      <p>You can see this again on <a href="${swapLink}">the swap page</a>.</p>
    </div>`;
  return { subject, text, html };
}

/** Asks someone to help with some of a swap's pods. They become a helper only once they accept. */
export function helperInviteEmail(
  swap: { title: string },
  invite: { inviterName: string; podNames: string[]; super?: boolean; token: string; expiresOn: string },
  appBaseUrl: string,
): Email {
  const link = `${appBaseUrl}/helper-invite/${invite.token}`;
  const pods = invite.podNames.join(', ');
  const podWord = invite.podNames.length === 1 ? 'pod' : 'pods';
  const subject = invite.super ? `${swap.title}: would you help run this swap?` : `${swap.title}: would you help with a pod?`;
  const lead = invite.super
    ? `${invite.inviterName} has asked you to be a super helper for ${swap.title}, helping to run the whole swap.`
    : `${invite.inviterName} has asked you to be a helper for ${swap.title}, looking after the ${pods} ${podWord}.`;
  const what = invite.super
    ? 'Super helpers can do everything the organizer can: see everyone who signed up, pair people, send the partner emails and add other helpers. Only the organizer can delete the swap.'
    : "Helpers can see the people in their pods, their addresses and who they're making for, and can send them reminders. Only the organizer pairs people.";
  const expires = `This invitation works until ${longDate(invite.expiresOn)}.`;
  const text = ['Hello!', '', lead, '', what, '', 'To accept, sign in to Sew Swap here:', link, '', expires].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>${escapeHtml(lead)}</p>
      <p>${escapeHtml(what)}</p>
      <p><a href="${link}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">See the invitation</a></p>
      <p>${escapeHtml(expires)}</p>
    </div>`;
  return { subject, text, html };
}

/**
 * Thanks someone for signing up. It doesn't say they're in the swap: the organizer reviews
 * every sign-up first.
 */
export function signupReceivedEmail(
  swap: { swapId: string; title: string; signUpCloses: string; partnersAnnounced: string },
  appBaseUrl: string,
): Email {
  const link = `${appBaseUrl}/swaps/${swap.swapId}`;
  const closes = longDate(swap.signUpCloses);
  const announced = longDate(swap.partnersAnnounced);
  const subject = `${swap.title}: we received your sign-up`;
  const thanks = `Thank you for signing up for ${swap.title}. We've received your form.`;
  const review = `The organizer will look over every sign-up after sign-up closes on ${closes}. This email doesn't mean you're in the swap yet. We'll email you again when partners are announced, around ${announced}.`;
  const change = 'Need to change something? You can update your answers on the swap page until sign-up closes:';
  const text = ['Hello!', '', thanks, '', review, '', change, link, '', 'Happy sewing!'].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>Thank you for signing up for <strong>${escapeHtml(swap.title)}</strong>. We've received your form.</p>
      <p>The organizer will look over every sign-up after sign-up closes on <strong>${closes}</strong>. This email doesn't mean you're in the swap yet. We'll email you again when partners are announced, around <strong>${announced}</strong>.</p>
      <p>${escapeHtml(change)}</p>
      <p><a href="${link}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">See my sign-up</a></p>
      <p>Happy sewing!</p>
    </div>`;
  return { subject, text, html };
}

/**
 * Sent on the progress post day to everyone making for someone. The directions are the
 * organizer's own text; they and the post link are optional.
 */
export function progressPostEmail(
  swap: { swapId: string; title: string; progressPostDirections: string; rulesPostUrl: string | null },
  appBaseUrl: string,
): Email {
  const swapLink = `${appBaseUrl}/swaps/${swap.swapId}`;
  const directions = swap.progressPostDirections.trim();
  const moreLink = swap.rulesPostUrl ?? swapLink;
  const more = swap.rulesPostUrl ? 'For more information, view the swap post:' : 'For more information, see the swap page:';
  const subject = `${swap.title}: your progress post is due today`;
  const lead = `As a reminder, your progress post for the ${swap.title} swap is due today. If you have already posted it, thank you!`;
  const text = [
    'Hello!',
    '',
    lead,
    ...(directions ? ['', 'Directions for your post:', directions] : []),
    '',
    more,
    moreLink,
    '',
    'Happy sewing!',
  ].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>As a reminder, your progress post for the <strong>${escapeHtml(swap.title)}</strong> swap is due today. If you have already posted it, thank you!</p>
      ${
        directions
          ? `<p><strong>Directions for your post:</strong></p>
      <p style="white-space: pre-wrap; background: #f6f8fa; padding: 12px 16px; border-radius: 8px">${escapeHtml(directions)}</p>`
          : ''
      }
      <p>${escapeHtml(more)}</p>
      <p><a href="${escapeHtml(moreLink)}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">${swap.rulesPostUrl ? 'View the swap post' : 'See the swap page'}</a></p>
      <p>Happy sewing!</p>
    </div>`;
  return { subject, text, html };
}

/**
 * Sent on the ship-by day to makers who haven't marked every package shipped. Some ship without
 * adding the tracking number, so it thanks those who already have.
 */
export function shipDayEmail(swap: { title: string }, appBaseUrl: string): Email {
  const link = `${appBaseUrl}/makes`;
  const subject = `${swap.title}: please mail your swap package today`;
  const lead = `As a reminder, today is the day to mail your package for the ${swap.title} swap. If you have already sent it, thank you!`;
  const text = [
    'Hello!',
    '',
    lead,
    '',
    "For shipping details (who you're making for and their address), and to add your tracking number, view your swap here:",
    link,
    '',
    'Happy sewing!',
  ].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 18px; line-height: 1.5; max-width: 520px">
      <p>Hello!</p>
      <p>As a reminder, today is the day to mail your package for the <strong>${escapeHtml(swap.title)}</strong> swap. If you have already sent it, thank you!</p>
      <p>For shipping details (who you're making for and their address), and to add your tracking number, view your swap here:</p>
      <p><a href="${link}" style="display:inline-block;background:#1a7f37;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:20px">View my swap</a></p>
      <p>Happy sewing!</p>
    </div>`;
  return { subject, text, html };
}
