import { Link } from 'react-router-dom';

/** The public home page, shown to visitors who aren't signed in. */
export default function LandingPage() {
  return (
    <main className="stack">
      <h1>Welcome to Sew Swap</h1>
      <p>
        Sew Swap helps sewing groups run gift swaps. A swap organizer opens a swap, you sign up, you are paired with a
        partner, you make something for them, and you mail it. Your partner can follow the tracking until it arrives.
      </p>
      <p>
        <Link className="button full" to="/login" style={{ boxSizing: 'border-box' }}>
          Sign in or sign up
        </Link>
      </p>

      <h2>How it works</h2>
      <ol>
        <li>Sign in with your email (no password) or with Google.</li>
        <li>Join a swap by adding your mailing address, phone number, favorite sweet treat and a link to one of your Instagram posts.</li>
        <li>The organizer pairs everyone. You get an email telling you who you are making for.</li>
        <li>Make something lovely, mail it, and add the tracking number.</li>
      </ol>

      <h2>What we do with your information</h2>
      <p>
        We use your email address to sign you in and to send you swap updates. Your name and mailing address are shown
        only to the swap organizers and to the partner who is making something for you. If you sign in with Google, we
        use your Google name and email only to sign you in. We never sell your information. Read the full{' '}
        <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a>.
      </p>
    </main>
  );
}
