import { Link } from 'react-router-dom';

// Where people send privacy and account questions. Change it here if you use another address.
const CONTACT_EMAIL = 'hello@mail.sew-swap.com';
const UPDATED = 'December 1, 2026';

function Contact() {
  return <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
}

export function PrivacyPage() {
  return (
    <main className="stack wide">
      <p>
        <Link to="/">← Home</Link>
      </p>
      <h1>Privacy Policy</h1>
      <p className="muted">Last updated {UPDATED}</p>
      <p>
        Sew Swap (sew-swap.com) runs sewing swaps where makers are paired to make something for each other. This page
        explains what we collect, why, and who can see it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Your account:</strong> your email address. If you sign in with Google, we also receive your name and
          Google account ID. We never receive your Google password.
        </li>
        <li>
          <strong>When you join a swap:</strong> your name, mailing address, and a link to one of your Instagram posts.
        </li>
        <li>
          <strong>Swap activity:</strong> which swaps you joined, your skill level and group as set by the swap
          managers, who you are paired with, your confirmations, and shipping carrier and tracking numbers.
        </li>
        <li>
          <strong>Email records:</strong> a copy of the notification emails we send you, shown on your Emails page.
        </li>
        <li>
          <strong>Sign-in cookie:</strong> one cookie that keeps you signed in. We do not use advertising or analytics
          trackers.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To sign you in and run the swaps you join.</li>
        <li>To pair people and let makers mail packages to their partners.</li>
        <li>
          To check that your Instagram post is public. We load the post link you give us, and we do not post to or
          change your Instagram account.
        </li>
        <li>To email you about your swap: pairings, reminders and shipping updates.</li>
      </ul>

      <h2>Who can see it</h2>
      <ul>
        <li>
          <strong>Your maker partner</strong> sees your name and mailing address, so they can send you a package.
          Recipients see the tracking details of a package, but never the name of who is making for them.
        </li>
        <li>
          <strong>Swap managers, helpers and site admins</strong> see your name, email, address, Instagram link, skill
          level and pairings so they can run the swap.
        </li>
        <li>Other participants cannot see your details.</li>
        <li>We do not sell your information or share it for advertising.</li>
      </ul>

      <h2>Service providers</h2>
      <p>
        We use Google Cloud (hosting and database), Google sign-in (if you choose it), and Amazon SES (sending email).
        They process data on our behalf to provide these services. Information from Google sign-in is used only to sign
        you in and create your account.
      </p>

      <h2>Keeping and deleting your data</h2>
      <p>
        You can leave a swap at any time, which removes your pairings in it. To see, correct or delete your account and
        the information we hold about you, email <Contact />. We will act on it within a reasonable time.
      </p>

      <h2>Changes</h2>
      <p>If we change this policy we will update the date above.</p>

      <h2>Contact</h2>
      <p>
        <Contact />
      </p>
      <p>
        <Link to="/terms">Terms of Service</Link>
      </p>
    </main>
  );
}

export function TermsPage() {
  return (
    <main className="stack wide">
      <p>
        <Link to="/">← Home</Link>
      </p>
      <h1>Terms of Service</h1>
      <p className="muted">Last updated {UPDATED}</p>
      <p>
        These terms cover your use of Sew Swap (sew-swap.com). By signing in or joining a swap you agree to them.
      </p>

      <h2>What Sew Swap is</h2>
      <p>
        Sew Swap helps organizers run sewing swaps. People sign up, organizers pair them, and each maker makes
        something for their partner and mails it. Sew Swap is a coordination tool. We do not make, handle or ship the
        items, and we are not a party to any swap between participants.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>Sign in with your email or Google. Keep access to that account to yourself.</li>
        <li>Give accurate information, especially your mailing address and Instagram post link.</li>
        <li>You must be old enough to enter a swap and receive mail at your address, and at least 13 years old.</li>
      </ul>

      <h2>Taking part in a swap</h2>
      <ul>
        <li>If you are paired as a maker, make your partner something with care and ship it by the swap's deadline.</li>
        <li>Confirm your pairing and add your tracking number when asked, so your partner knows it is on the way.</li>
        <li>Treat your partner's address as private. Use it only to mail their package.</li>
        <li>Be kind. Swap managers may remove anyone who is abusive or who repeatedly skips their part.</li>
      </ul>

      <h2>Things you must not do</h2>
      <ul>
        <li>Use the site to harass others, or to collect people's information for any other purpose.</li>
        <li>Give false information or pose as someone else.</li>
        <li>Try to break, overload or get around the security of the site.</li>
      </ul>

      <h2>Packages and disputes</h2>
      <p>
        Swaps run on goodwill between participants. We cannot guarantee that every participant will make or ship on
        time, or that an item will arrive or suit your taste. Swap managers may help, but they are volunteers. Packages
        are sent at the maker's and recipient's own risk.
      </p>

      <h2>Our service</h2>
      <p>
        We work to keep Sew Swap running but offer it as is, without promises of uninterrupted service. To the extent
        the law allows, we are not liable for losses from using the site or from dealings between participants. We may
        change or stop the site, and may close accounts that break these terms.
      </p>

      <h2>Your content</h2>
      <p>
        You keep ownership of what you submit. You allow us to use it only to run the swaps as described in our{' '}
        <Link to="/privacy">Privacy Policy</Link>.
      </p>

      <h2>Changes and contact</h2>
      <p>
        If we change these terms we will update the date above. Continuing to use the site means you accept the changes.
        Questions: <Contact />.
      </p>
    </main>
  );
}
