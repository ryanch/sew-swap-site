# Sew Swap

Swap site: managers create swaps with a registration form, users sign up, the manager pairs them, and partners see each other's shared info. Helpers manage "pods" in large swaps. Users aren't comfortable with technology, so notifications go by email, with an in-app log of those emails (`EmailLog`, shown at `/emails`). Will deploy to **GCP Cloud Run + Firestore** (Native mode, chosen over Spanner for cost).

## Stack
- `apps/api`: Node 22, Fastify, TypeScript (CommonJS), `@google-cloud/firestore`, nodemailer
- `apps/web`: React 19, Vite, react-router. Production is nginx, which proxies `/api` to `$API_UPSTREAM`.
- `apps/api/src/db/firestore.ts`: the client, every collection (with its fields) and transaction helpers. No schema or migrations. `db/people.ts` reads users and profiles together.
- `e2e/`: Playwright tests that read the sign-in emails from the Mailpit API
- Local services: Firestore emulator on :8081, Mailpit on :8025 (UI) and :1025 (SMTP)

## Commands
```sh
docker compose up -d --build                         # web :5173, api :8080
docker compose --profile test run --rm --build e2e   # e2e tests
docker compose restart firestore                     # empty the database
docker build --target prod apps/api                  # prod image (same for apps/web)
docker compose exec api npm run seed:demo            # emulator only: new open swap owned by the admin, 50 makers
```
The demo seed (`src/scripts/seedDemoSwap.ts`) reuses `demo01…demo50@example.test`: 5 in Hawaii, 8 in Canada, 37 elsewhere in the US, 10 at each skill level, all in Default with no pairings. Each run adds another swap. Run it again after restarting `firestore`.

Node isn't installed on the host, so run npm inside containers. If docker can't find `docker-credential-desktop`, add `/Applications/Docker.app/Contents/Resources/bin` to PATH.

## Auth (done)
- Passwordless email login: a link and a 6-digit code (`LoginTokens`), plus optional Google OAuth, enabled when `GOOGLE_CLIENT_*` is set.
- Database-backed sessions in an httpOnly `sid` cookie. The first login creates the user.
- `request.user` is set by `src/auth/plugin.ts`. Protect routes with `{ preHandler: requireAuth }`.
- The API accepts only JSON request bodies (CSRF defense).

## Gotchas
- **Index rule.** Queries may only use equality filters (any number, including `in`), or a single range/orderBy on one field with no other filters. Do anything else (sorting, time windows, counts, substring search) in memory. Production Firestore rejects queries that need a composite index, but the emulator never does, so tests won't catch a mistake. No collection-group queries either.
- Collections are top-level. Fields use the old PascalCase column names. Ids that stood in for composite keys come from `memberId`/`assignmentId`.
- Store times as `Timestamp`s (`now()`), and send them with `toIso()` (UTC, whole seconds). Sort on the `Timestamp`, not the string. Swap dates are `YYYY-MM-DD` strings, compared to `todayUtc()`.
- Transactions do every read before any write (`inTransaction` and `Problem` are in `db/firestore.ts`).
- Emails and Google ids stay unique through `userEmails/{Email}` and `userGoogleSubs/{GoogleSub}` docs, created in the same transaction as the user.
- The emulator keeps data in memory until the `firestore` container restarts. e2e uses `workers: 1` because the tests share the admin's rate limits.
- e2e: the `data-*.spec.ts` files test the API directly, without the UI. `e2e/helpers` isn't mounted, so add `--build` after changing it.
- The Vite dev server allows host `web` (needed by the e2e container).
- Production mail goes through Amazon SES SMTP, sent as `hello@mail.sew-swap.com` (the SES identity is `mail.sew-swap.com`, so DKIM and MAIL FROM line up; `./setup-ses.sh` still assumes the `sew-swap.com` identity) (Gmail caps at ~500/day; a 300-person publish day can pass that). A sandboxed SES account only reaches verified addresses. Our SES account is in **us-east-2** with production access: 50,000 emails a day at 14 a second. The SMTP credentials (host `email-smtp.us-east-2.amazonaws.com`, port 465, TLS) come from the SES console; the password lives in Secret Manager (`smtp-pass`). `./setup-ses.sh` can do the AWS setup instead but changes the AWS account, so skip it when SES is already set up. The transport is pooled and capped at `SMTP_MAX_PER_SECOND` (10, under the 14 limit; saved in `deploy.env`), but only per instance, so bulk emails go through the email queue (see Email queue), whose rate holds across instances. Keep the SMTP IAM user send-only (`ses:SendRawEmail`, ideally on the mail.sew-swap.com identity); if the password leaks, deactivate its access key and add a new `smtp-pass` version.

## Roles (done)
- Two scopes. **Global roles** live in `users.Roles` (sorted, with `RoleGrants` saying who granted each one) and are granted by admins at `/admin/users`: `admin` (can do everything) and `swap_manager` (can create swaps). Every signed-in person is a regular user, which needs no role.
- **Swap roles** (`manager`, `helper`, `participant`) are typed in `src/auth/roles.ts` but are stored in `swapMembers`. Helpers are covered under Helpers.
- `request.user.roles` is loaded with the session. Protect routes with `{ preHandler: requireRole('admin') }`. Admin implies every role (`hasRole`).
- Emails in `ADMIN_EMAILS` get `admin` when they sign in. That role can't be removed in the app, and no admin can remove their own Admin role. Admins can't create users; accounts are made on first sign-in.
- Locally, `admin@example.test` is the admin (e2e signs in as it), and compose raises `LOGIN_REQUESTS_PER_HOUR` to 50.

## Swaps (done)
- `Swaps` (title, description, five `DATE` columns) and `SwapMembers(SwapId, UserId, Role)` (see Joining swaps). Dates are stored, sent and taken as `YYYY-MM-DD` strings.
- Any signed-in user can browse `/swaps` and open a detail page.
- Swap managers (and admins) create swaps at `/manage/swaps`. The creator gets a `manager` row in `SwapMembers`. Only that swap's managers and admins can edit it (`canManage` in `src/swaps/access.ts`).

## Joining swaps (done)
- `SwapMembers` is keyed `(SwapId, UserId, Role)`, so anyone can join as a `participant`, including a swap's own manager or an admin, without losing their other role.
- `PUT`/`DELETE /api/swaps/:swapId/membership` join and leave. Joining works only from `SignUpOpens` through `SignUpCloses` inclusive, compared to `todayUtc()`. Leaving is always allowed and removes only the participant row (and that person's assignments).
- `GET /api/swaps/:swapId/members` (managers and admins) lists participants with keyset pagination on `UserId` (`limit`, `after`, returns `nextCursor` and `total`). The UI is `/manage/swaps/:swapId/members`.
- e2e swaps that must stay "not open" use 2099 dates; tests that need an open swap compute dates from today.

## Swap sign-up (done)
- Joining is a form at `/swaps/:swapId/join`: the account email (read-only, already verified by sign-in), a mailing address (with First name and Last name fields; `RecipientName` keeps the combined label, and older profiles are split on the last space), and a link to one of the person's Instagram posts, with a "How do I copy a post link?" help panel (phone and computer steps) that also opens after a failed check. Saved per user in `userProfiles` (`InstagramPostUrl` too) and prefilled next time.
- `PUT …/membership` takes `{ address, phone: { country, number }, shipsInternationally, instagramPublicConfirmed?, experience, about, volunteer, rules, agreed? }` (the treat is `about.favoriteTreat`). It answers 404/403 for missing or closed swaps before looking at the body, then needs a valid address (`src/profile/address.ts`: US state + ZIP, Canadian province + postal code, free text elsewhere), a valid phone, a boolean shipping answer, the answers below (the treat ≤ 100), and a passing Instagram check from the last 30 days.
- Phone numbers are checked with `libphonenumber-js` (`src/profile/phone.ts`; the web uses it for the calling-code picker, which follows the address country until changed). A leading `+`/`00` overrides the picked country. Stored as E.164 in `userProfiles.Phone` (+ `PhoneCountry`), shown as `+1 201 555 0123`. `FavoriteTreat` and `ShipsInternationally` are on the profile too; people who joined before they existed have none (shown as "Not answered", `ships=unknown`).
- Managers and helpers see phone, treat and shipping answer (member page, list, CSV, `ships=yes|no|unknown` filter). Makers see the recipient's About-you answers on `/makes`, never the phone. Auto-assign ignores the shipping answer.
- `POST /api/me/instagram/check` takes `{ input, handle? }`. `input` is a post link, tidied by `parsePostLink` (`src/instagram/post.ts`: `/p/`, `/reel/`, `/<user>/p/`, `/share/`, tracking params dropped; a name or profile link gets a "we need a post" error). The strategies in `INSTAGRAM_POST_STRATEGIES` read the post: Instagram only shows a private account's posts to signed-in followers, so a readable post means `public`, and its `og:url` names the owner. Unreadable (missing, or private) is `not_found`.
- If no post strategy gets an answer, the reply is `needs_handle`; the page asks for the name and resends it as `handle`, which runs the old name strategies (`INSTAGRAM_CHECK_STRATEGIES`, `src/instagram/handle.ts` cleans it). `exists` and `unknown` let the person join if they tick "my account is public", and managers see "Instagram unconfirmed". A failed check clears the saved handle.
- Instagram breaks these often. In Oct 2026 `webProfileInfo` was refused (401), `crawlerPage` could tell real accounts from missing ones but not public from private, and `crawlerPost` worked (its control is `/p/C/`, Kevin Systrom's first post). `InstagramChecks.Strategy` records which strategy decided each check (`post:` prefix for post strategies). To add an approach, add a `PostStrategy` or `InstagramStrategy` and list it in the env var.
- Checks are rate limited per user (`INSTAGRAM_CHECK_MIN_SECONDS` apart, 15 per hour) and the button counts down. Compose uses the `fakePost` strategy (the shortcode is the owner; prefixes `nosuch`/`private` are unreadable, `unknown`/`exists` need the name) and `fake` for names (prefixes `private`, `nosuch`, `exists`, `unknown`; anything else is public), with a 2-second gap. e2e builds links with `postLink(handle)`, and every membership PUT spreads `SIGNUP_EXTRAS` (`e2e/helpers/signup.ts`).
- The page also asks **Experience** (other swaps, binding/FPP/EPP yes/no, styles from a fixed list + Other), **Volunteers** (Swap Guardian, Swap Angel), **About you, for your partner** (Pinterest and sewing machine optional; fabric and pattern designers, colors, `favoriteTreat`, allergies, pets, dislikes), and the swap's rules check and agreement. `PUT …/membership` takes them as `experience`, `about`, `volunteer: { guardian, angel }`, `rules: { [questionId]: choice }` and `agreed`. Experience and about are validated in `src/profile/about.ts` and saved on `userProfiles`, so they prefill next time. Volunteer answers, `RulesAnswers` and `AgreedToRulesAt` are saved on the participant row and asked again for each swap. People who joined before these existed show "Not answered".
- **Rules check.** Managers write the questions on the swap form (`Swaps.RulesQuestions[{Id, Prompt, Choices, Correct}]`, `src/swaps/rules.ts`, at most 10 questions). New swaps start from `DEFAULT_RULES_QUESTIONS` (web `swaps/swaps.ts`), and ticking every choice accepts any answer. `GET /api/swaps/:swapId` sends `correct` only to people who can edit the swap. Joining grades the answers and answers 400 with `wrongRules: [ids]` (`Problem` takes extra reply fields), and the page highlights those questions. When `Swaps.RulesPostUrl` is set, `agreed: true` is required. Answers are stored as the choice text, and question ids survive edits.
- Who sees what: makers get the recipient's `about` on `/makes`, never the phone, experience or volunteer answers. Managers and helpers see everything (member page, `volunteer=guardian|angel` filter). The CSV keeps its older columns in place and adds the new answers, one `Rules: <prompt>` column per question, and `Agreed to rules` after `Made by`.
- A first sign-up (a new participant row, so leaving and rejoining counts) emails `signup_received` (`signupReceivedEmail`): it thanks them and says the organizer reviews sign-ups, never that they're in. Changing answers sends nothing, and a failed send doesn't fail the join. The swap page says "We've received your sign-up."
- Unit tests: `docker compose exec api npx tsx --test src/**/*.test.ts`.

## Pods and pairing (done)
- `pods` (`SwapId`, `PodId`, `Name`), `SwapMembers.SkillLevel` (1–5) and `.PodId` on participant rows, and `Assignments(SwapId, MakerId, RecipientId)` (maker makes for recipient). All manager-only: routes in `routes/pods.ts` check `canManage` (`src/swaps/access.ts`) and nothing reaches participants.
- The Default pod is virtual: `PodId` NULL, `default` in URLs, always listed, can't be renamed or deleted. A person is in one pod, but can make for anyone in the swap, up to `MAX_RECIPIENTS` (5). Moving people between pods or deleting a pod never changes assignments.
- `GET …/members` takes filters (`pod`, `exceptPod`, `q`, `country`, `region`, `skill` incl. `none`, `needs=maker|recipient`) and returns skill, pod, `makingFor`, `madeBy`. Same keyset pagination.
- Split (`src/pods/split.ts`) sorts by skill, country, region, postal code into even pods named "<pod> N", then deletes the old pod. Auto-assign (`src/pods/loop.ts`) only adds rows: it chains existing pairings into one shuffled loop and reports who's left over.
- Leaving a swap deletes the person's assignments both ways; the members page's "Needs attention" filter shows the gaps.
- `GET …/export.csv`: one row per participant, with the Instagram link, address, pod, skill, `Making For` … `Making For 5`, `Made by`. Cells are formula-guarded (`src/pods/csv.ts`).
- Managers rate skill by looking at Instagram, so manager views always show `@handle` as a link next to the skill picker (`src/swaps/manage.tsx` in web).

## Publishing makers (done)
- `Swaps.MakersPublishedAt`/`By`, `Assignments.ConfirmedAt`, and `EmailLog(UserId, EmailId, Kind, SwapId, Subject, Body)`. Routes are in `routes/makes.ts`.
- Managers publish by hand. "Partners announced" is only a guide. The panel on the members page and swap page (`PublishPanel` in `swaps/manage.tsx`) warns if anyone is unpaired, but still allows publishing. Publishing asks twice (inline, then `confirm()`), then queues one `makers_published` email per maker (id `publish_{swapId}_{userId}`) and answers `{ publishedAt, queued, failed }` right away. `GET …/publish` returns `publishEmails: { pending, sent, failed }` and the panel polls it every 3 seconds while emails are pending. You can only publish once (409 after).
- Before publishing, `GET /api/me/makes` and the confirm route show nothing (404), so pairings stay private.
- Makers confirm at `/makes` by ticking three boxes, which the API checks too. The home page shows a big button when something needs confirming. `src/auth/returnTo.ts` (localStorage) sends people back to `/makes` after signing in from the email link.
- Pairings stay editable after publishing. A new one is unconfirmed and emails the maker (`new_pairing`).
- `needs=confirmation` lists makers with an unconfirmed pairing. `POST …/reminders` takes up to 50 `userIds` per batch and skips anyone confirmed or reminded in the last 24 hours.
- Send notifications with `sendUserMail`. It logs to `EmailLog` as `sending`, then `sent` or `failed`. Only `sent` rows count as sent; `queued` and `sending` rows still hold back repeat reminders, in case the email went out. Bulk sends use `queueEmails` (see Email queue); reminders answer `queued` instead of `sent`. Sign-in emails aren't logged.

## Spending cap (done)
- `./setup-spending-cap.sh` (run after `./deploy.sh`) makes a budget (`SPEND_CAP` in `deploy.env`, default $50) that publishes to the `billing-cap` Pub/Sub topic. The function in `billing-cap/` detaches the billing account from the project once cost reaches the cap, which stops Cloud Run and Firestore. Emails go out at 50/80/100%.
- Billing data lags by hours, so the cap is below the real limit ($100). To bring the site back: `gcloud billing projects link PROJECT --billing-account=ID`, then `./deploy.sh`.
- `deploy.sh` also sets `--max-instances 3` on both services.
- AWS (SES) has its own: `./setup-aws-spending-cap.sh` makes a monthly account budget (`AWS_SPEND_CAP`, default $20) whose action attaches a deny-send policy to the `sew-swap-smtp` IAM user at the limit. Email stops, nothing is deleted, and it must be detached by hand (the script prints the command). AWS updates budgets ~3 times a day.

## Shipping (done)
- `Assignments.ShippedAt`, `.Carrier` and `.TrackingNumber`. Makers ship at `/makes` (`POST …/makes/:recipientId/ship` with `{ carrier, trackingNumber }`). It's 404 before publishing and 409 until that pairing is confirmed. Sending a new number corrects it.
- Carriers and tracking links are in `src/shipping/tracking.ts`. The maker picks the carrier, and the page pre-selects a guess (`guessCarrier` in web `swaps/swaps.ts`). `other` has no link. USPS and Purolator answer 403 to curl (bot protection), so check their links in a browser.
- Shipping emails the recipient (`package_shipped`) the tracking, and their swap page shows it (`membership.packages`). Neither ever names the maker.
- `POST …/reminders` takes `kind: 'confirm' | 'ship'` (default `confirm`). Ship reminders go to anyone with an unshipped pairing, confirmed or not, any time after publishing. Each kind has its own 24-hour gap. `needs=shipping` lists them, and the members page sends them in batches.
- Manager views and the CSV (`Make N Shipped`, `Make N Tracking`, `Make N Tracking link`) show each pairing's tracking. A maker counts as shipped (`makersShipped`) only when every pairing has shipped.

## Helpers (done)
- A helper looks after some pods of a swap. They're stored as a `helper` row in `swapMembers` (`PodIds[]`, where `default` is the Default pod), separate from any participant row, so a helper may or may not be a participant. Routes are in `routes/helpers.ts`.
- Managers invite helpers at `/manage/swaps/:swapId/helpers` ("Add helper"). They can pick one of the swap's participants by name (`helper-candidates` searches only this swap's participants) or type any email. `helperInvites` keeps a hashed token (`hmac`), the pods and a 14-day expiry. Re-inviting an email revokes the older invite. A swap can have at most 50 pending invites. The `helper_invite` email is logged only if the address already has an account.
- Whoever opens the link and signs in can accept (`/helper-invite/:token`), not only the invited address. The manager sees who accepted and can remove them or change their pods.
- `swapAccess` (`swaps/access.ts`) returns manager or helper access. Write routes still use `refuse`/`canManage`. The read routes (`members`, `members/:userId`, `pods`, `export.csv`) and `POST …/reminders` use `refuseViewer`. Helpers see only their pods (`scopeFilters`). Skill is left out of their responses and the CSV, and filtering by skill is refused. Pairings where the helper is the recipient are hidden, so a helper who is also a participant never learns who makes for them. Reminders skip anyone outside their pods (`skippedNotYours`).
- Deleting a pod takes it off its helpers and pending invites. Splitting a pod gives them the new pods instead. Deleting a swap deletes its invites.
- **Super helpers** are helper rows with `Super: true` (invited with `{ super: true }` and no pods, or promoted/demoted with `PUT …/helpers/:userId { super }`; demoting needs pods). `canManage` and `swapAccess` treat them as managers, so they can do everything, including managing helpers, except delete the swap (`canDelete`: admins and `manager` rows only). They're listed under `owned` in `/api/me/swaps`, not `helping`, and like a manager who joins, they can see who makes for them. A super invite accepted by an existing helper promotes them; a regular one never demotes.
- In the web app, helpers get "Manage my pods" on the home page (`/my-pods`, then `/my-pods/:swapId`). The manager pages render read-only when the API returns `access.role === 'helper'`.

## Progress post (done)
- The making deadline is shown as "Progress post". `Swaps.ProgressPostDirections` (optional, ≤ 5000) is set on the swap form and shown on the swap page to everyone.
- `POST /api/jobs/progress-post-reminders` (`routes/jobs.ts`, `jobs/progressPosts.ts`) emails `progress_post` to everyone making for someone (an `Assignments` row as maker, published or not) in swaps whose `MakingDeadline` is `todayUtc()`, with the directions and `RulesPostUrl` (or the swap page). It sets `Swaps.ProgressPostEmailedAt`, which managers see on the swap page.
- Cloud Scheduler calls it daily at 16:00 UTC (`deploy.sh` makes the job and the `sew-swap-scheduler` service account) with an OIDC token: the API checks it against `JOBS_INVOKER_EMAIL` and audience `${APP_BASE_URL}/api/jobs`. Signed-in admins can run it too (e2e does; also how to redo a missed day, but only on that day).
- It's safe to run twice: it queues a fixed `emailLog` id (`progress_{swapId}_{userId}`), so nobody gets it twice and only `failed` ones are queued again. Results count `queued`, `alreadySent` and `failed`. An email that couldn't be queued answers 500, so the scheduler retries; failed sends are retried by the queue.

## Ship-by reminders (done)
- `POST /api/jobs/ship-reminders` (`jobs/shipReminders.ts`) runs like the progress post job (same scheduler setup in `deploy.sh`, but daily at 16:15 UTC; same auth, same queue and fixed-id safety, id `shipday_{swapId}_{userId}`). On a swap's `ShipBy` day it emails `shipDayEmail` to makers who have a pairing not marked shipped, in published swaps only. The email thanks anyone who has already sent it and links to `/makes`.
- It's logged as `ship_reminder`, so it shows as the last ship reminder and holds back a manual one for 24 hours. It sets `Swaps.ShipReminderEmailedAt`, which managers see on the swap page.

## Email queue (done)
- Bulk emails (publish, manual reminders, both daily jobs) go through the Cloud Tasks queue `email-sends` (`deploy.sh`: `SMTP_MAX_PER_SECOND`/s, 10 at once, 5 attempts, backoff 10s–5 min). Its rate holds across every API instance; single emails (`new_pairing`, `package_shipped`, `signup_received`, `helper_invite`, sign-in) still go out directly, in the gap below SES's 14/s.
- `queueEmails(swapId, [{ emailId, to, template }])` (`src/email/queue.ts`) writes each `emailLog` row as `queued` (with `Attempt`), then makes one task. Task ids hash the email id plus the attempt, so queuing the same email twice makes one task (ALREADY_EXISTS counts as skipped). `sent`/`sending` rows are skipped, `queued` ones are queued again with the same id, and `failed` ones get a new attempt. Templates are named in `TEMPLATES`, and the task rebuilds the email from the swap, so tasks carry no email text.
- Cloud Tasks POSTs `{ emailId, userId, template, swapId }` to `/api/tasks/send-email` (`routes/tasks.ts`) with an OIDC token for `TASKS_INVOKER_EMAIL` (the `sew-swap-scheduler` account), audience `${APP_BASE_URL}/api/tasks`. Nobody else may call it, not even admins. It sends with `sendUserMailOnce` (which claims `queued` and `failed` rows), and a failed send answers 500 so the queue retries. A missing user or swap marks the row `failed` and isn't retried.
- The API's service account has `cloudtasks.enqueuer` on the queue and `iam.serviceAccountUser` on the scheduler account. Env: `TASKS_QUEUE`, `TASKS_LOCATION`, `TASKS_INVOKER_EMAIL`.
- Without `TASKS_QUEUE` (compose, e2e) `queueEmails` makes the same rows and sends them in the request, 10 at a time, so e2e reads them in Mailpit as before. There's no Cloud Tasks emulator, so the task route itself is only tested for refusing callers.

## Next
- Partner pairings (partners see each other's shared info).
