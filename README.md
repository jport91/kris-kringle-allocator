# Kris Kringle Allocator

> **Want the quick option?** [`google-sheets-version/`](google-sheets-version/README.md) runs the whole Kris Kringle from a Google Form and a Google Sheet, with emails sent from your own Google account. There's no database, hosting or email service to set up: about 5 minutes, one copy-paste. The full web app below is for when you want a branded sign-up page and organiser dashboard.

A small web app for running a workplace Kris Kringle (Secret Santa). It has three parts:

- **Sign-up page.** Share one link with staff. They enter their name, email, gift ideas and anything to avoid. Nobody needs an account.
- **Organiser dashboard** at `/admin`, behind a password. Here you manage the list, make the draw and send the emails.
- **Emails.** Each person gets one email naming only the person they're buying for, with that person's gift ideas, the budget and the exchange date.

The app runs on React + Tailwind (frontend), Supabase (database, organiser login and three Edge Functions) and Resend (email). The frontend is hosted on Cloudflare Pages. Everything fits in the free tiers for a typical office.

**This year's defaults:** sign-ups close at the end of **9 December 2026** (Melbourne time), the gift exchange is **16 December 2026**, and the budget is **$25**. All of these can be changed from the dashboard.

---

## Contents

1. [How it works](#how-it-works)
2. [Deploy it (about 30 minutes)](#deploy-it)
3. [Set up email (Resend)](#set-up-email-resend)
4. [Create the organiser account](#create-the-organiser-account)
5. [Share the sign-up link](#share-the-sign-up-link)
6. [Running the event](#running-the-event)
7. [Security and data access](#security-and-data-access)
8. [Environment variables](#environment-variables)
9. [Testing](#testing)
10. [Troubleshooting](#troubleshooting)
11. [Project structure](#project-structure)

---

## How it works

```
Staff browser ──► Cloudflare Pages (static React app)
                      │
                      ├─► Supabase database: get_public_event()   (read-only event details)
                      ├─► Edge Function: register                  (validated, rate limited)
                      │
Organiser ──► /admin ─┼─► Supabase Auth (email + password)
                      ├─► Supabase database: participants & settings (organisers only, via row level security)
                      ├─► Edge Function: generate-draw             (secure random draw, saved atomically)
                      └─► Edge Function: send-emails ──► Resend    (one email per person)
```

**The draw.** The generate-draw function shuffles everyone with a cryptographically secure random number generator. It discards any shuffle where someone draws themselves, which gives a uniformly random *derangement*: every valid allocation is equally likely. Odd and even numbers both work. The minimum is two people, who simply swap. The database checks the result again before saving it, so it only ever stores a complete draw where:
- nobody has themselves,
- everyone gives exactly one gift, and
- everyone receives exactly one gift.

**Locking.** You can regenerate the draw as often as you like until the first email goes out. From then on the draw is **locked**: it can't be regenerated, and people can't be added or removed. You can still fix someone's details (for example a mistyped email) and resend their email. The recipient stays the same.

---

## Deploy it

You'll need:
- Node.js 20.19 or newer (22 recommended)
- Free accounts at [supabase.com](https://supabase.com), [resend.com](https://resend.com) and [cloudflare.com](https://dash.cloudflare.com)
- A domain you can add DNS records to, for sending email (see [Set up email](#set-up-email-resend))

### 1. Get the code and install

```bash
cd kris-kringle-allocator
npm install
npm test          # optional: runs the full test suite (about a minute)
```

### 2. Create the Supabase project

1. In Supabase, click **New project**. Pick the region closest to your office (for example Sydney) and save the database password somewhere safe.
2. Once it's ready, open **Project Settings → API Keys** and note:
   - the **Project URL** (`https://<project-ref>.supabase.co`)
   - the **publishable key** (`sb_publishable_…`)

### 3. Create the database

Use **either** option.

**Option A: Supabase CLI (recommended)**

```bash
npx supabase@latest login
npx supabase@latest link --project-ref <project-ref>     # asks for the database password
npx supabase@latest db push                               # applies supabase/migrations/
```

**Option B: SQL editor.** Open **SQL Editor → New query**, paste the whole of `supabase/migrations/20261207000000_kris_kringle.sql`, and click **Run**.

### 4. Turn off public sign-ups for accounts

Organiser accounts are created by you. Nobody else should be able to create one.

Go to **Authentication → Sign In / Providers** and switch **Allow new users to sign up** off. Then save.

> Staff never sign in. Their sign-up form doesn't create an account, so turning this off doesn't affect them.

### 5. Set the Edge Function secrets

Do [Set up email (Resend)](#set-up-email-resend) first to get your API key and sender address. Then:

```bash
cp supabase/functions/.env.example supabase/functions/.env
# edit supabase/functions/.env: RESEND_API_KEY, EMAIL_FROM and (after step 7) ALLOWED_ORIGINS
npx supabase@latest secrets set --env-file supabase/functions/.env
```

Alternatively, add them in the dashboard under **Edge Functions → Secrets**.

### 6. Deploy the Edge Functions

```bash
npx supabase@latest functions deploy register      --no-verify-jwt --use-api
npx supabase@latest functions deploy generate-draw --no-verify-jwt --use-api
npx supabase@latest functions deploy send-emails   --no-verify-jwt --use-api
```

`--use-api` bundles on Supabase's servers, so you don't need Docker. `--no-verify-jwt` is needed because the publishable keys aren't JWTs. Each function checks the caller itself: `generate-draw` and `send-emails` verify the organiser's session and admin status on every request.

### 7. Deploy the website (Cloudflare Pages)

**Option A: from GitHub (auto-deploys on every push)**

1. Push this project to a GitHub repository.
2. In Cloudflare, go to **Workers & Pages → Create → Pages → Connect to Git** and pick the repository.
3. Use these build settings:
   - Framework preset: **React (Vite)**, or None
   - Build command: `npm run build`
   - Build output directory: `dist`
4. Under **Environment variables**, add:
   - `VITE_SUPABASE_URL` = your Project URL
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = your publishable key
5. Click **Save and Deploy**. You'll get an address like `https://kris-kringle.pages.dev`.

**Option B: upload from your computer**

```bash
cp .env.example .env              # fill in the two values
npm run build
npx wrangler pages deploy dist --project-name kris-kringle
```

**Option C: GitHub Pages (free, deploys on every push to `main`)**

The repo includes `.github/workflows/deploy-github-pages.yml`, which runs the tests, builds the app for the `/<repo-name>/` sub-path and publishes it.

1. In the GitHub repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**, not "Deploy from a branch". Serving the branch directly gives a blank page, because the app has to be built first.
2. Go to **Settings → Secrets and variables → Actions → Variables** and add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. Go to **Actions → Deploy to GitHub Pages → Run workflow**. Future pushes deploy automatically.
4. Your site is at `https://<user>.github.io/<repo>/`, for example `https://jport91.github.io/kris-kringle-allocator/`. The dashboard is at `…/kris-kringle-allocator/admin`.

GitHub Pages can't send custom headers, so production builds also include the Content-Security-Policy as a `<meta>` tag. GitHub Pages also can't block the site from being framed by another site, which `_headers` does on Cloudflare. That only matters if someone deliberately embeds it elsewhere.

### 8. Lock the functions to your site

Set `ALLOWED_ORIGINS` to your site's origin: scheme and host only, with no path. For example `https://kris-kringle.pages.dev`, or for GitHub Pages `https://jport91.github.io`. Add any custom domain, comma-separated. Then run `secrets set` again. Functions pick up new secrets straight away.

### 9. Check it works

1. Open `https://<your-site>/admin` and sign in with the organiser account (see [Create the organiser account](#create-the-organiser-account)).
2. Under **Event details**, check the name, budget, dates and message.
3. Open the sign-up page in a private window and register yourself with a real address.
4. Optional end-to-end test: add a colleague (or a second address of yours) from the dashboard. Generate the draw, then use **Copy email** to preview the message. Avoid pressing **Send** while testing unless you're happy to lock the draw. If you do, click **Start a new event** afterwards to clear the test data before you share the link.

---

## Set up email (Resend)

1. Create a free Resend account.
2. Go to **Domains → Add domain** and add the domain the emails will come from. Ideally use your company domain or a subdomain such as `mail.yourcompany.com`, which your IT team can set up.
3. Add the DNS records Resend shows you (SPF/DKIM, plus DMARC if offered) at your DNS provider. Wait until Resend shows the domain as **Verified**.
4. Go to **API Keys → Create API key**. **Sending access** is enough. Copy the key: it starts with `re_` and is shown only once.
5. Set the secrets (see deploy step 5):
   - `RESEND_API_KEY=re_…`
   - `EMAIL_FROM="Kris Kringle <kriskringle@yourcompany.com>"`. The address must use the domain you verified.
   - `EMAIL_REPLY_TO=you@yourcompany.com` (optional) sends replies to you.

Things to know:
- Until a domain is verified, Resend can only send from `onboarding@resend.dev`, and only to **your own** Resend account address. Every other email will show as **Failed**.
- Resend's free plan allows **100 emails a day** and 3,000 a month, which is plenty for one email per person. If you have more than 100 participants, send over two days or upgrade for a month.
- Each email is sent with an idempotency key. A network retry can't deliver the same email twice, but an intentional **Resend** always goes out.
- If your company filters external mail strictly, ask IT to allow the sender address, or test with a couple of colleagues first.

---

## Create the organiser account

1. In Supabase, go to **Authentication → Users → Add user → Create new user**.
2. Enter your email and a strong password, and tick **Auto Confirm User**.
3. Open **SQL Editor** and run the following, with your email address in place of the example (also in `supabase/snippets/make-organiser.sql`):

   ```sql
   insert into public.admins (user_id)
   select id from auth.users where email = lower('you@yourcompany.com')
   on conflict (user_id) do nothing;
   ```
4. Sign in at `https://<your-site>/admin`.

To add a co-organiser, repeat these steps for their email. All organisers have the same access.

---

## Share the sign-up link

The sign-up page is the home page of your site, for example `https://kris-kringle.pages.dev/` or `https://jport91.github.io/kris-kringle-allocator/`. The dashboard has a **Copy sign-up link** button at the top that always copies the right address.

Example message for staff:

> **🎄 Kris Kringle 2026: sign up by Wednesday 9 December**
>
> We're doing a Kris Kringle this year! Sign up here: https://kris-kringle.pages.dev/
>
> Spend up to $25, and add a few gift ideas so your Kris Kringle knows what you'd like. After sign-ups close you'll get an email with the name of the person you're buying for. Gifts are exchanged on **Wednesday 16 December**.

The organiser dashboard is at `/admin`. Don't include that link in the staff message.

---

## Running the event

1. **Collect sign-ups.** People appear in the dashboard as they register. You can add, edit or remove people, search the list and export it to CSV at any time.
2. **Close sign-ups.** They close automatically at the end of the closing date (event time zone), or you can click **Close registrations** in the dashboard. Making the draw also closes them.
3. **Generate Kris Kringle Draw.** Allocations stay hidden unless you click **Reveal allocations**. This is useful if you're taking part yourself. You can regenerate the draw as often as you like until the emails go out.
4. **Send Kris Kringle Emails.** Statuses update as emails send: grey **Not sent**, green **Sent**, red **Failed**. From this point the draw is locked.
5. **If an email fails,** the reason shows in red next to the person. Fix their email address with the edit button if needed, then use **Retry failed emails** or the row's **Resend** button. The recipient never changes.
6. **Backup option:** each row's **Copy email** button shows the exact email so you can send it yourself, then **Mark as sent**.
7. **Next year:** use **Start a new event** (bottom right). It asks you to type `RESET`, then deletes all participants, the draw and email statuses, and reopens sign-ups. Export to CSV first if you want a record.

---

## Security and data access

All rules are enforced in the database (`supabase/migrations/…sql`), so they hold even if someone calls the API directly instead of using the website.

| Who | Can do | Can't do |
|---|---|---|
| **Anyone (sign-up page)** | Read the public event details (name, budget, dates, message, open or closed) through `get_public_event()`; register through the `register` function | Read or change any table, see who else signed up, see any allocation, or call any other function |
| **Signed-in user who is not an organiser** | Nothing | Everything. Row level security returns no rows, and admin functions reject the call. The dashboard shows "Not an organiser account". |
| **Organiser** (row in `public.admins`) | Read and manage participants; edit event details and open or close registrations; read allocations and email statuses; generate and send through the Edge Functions; mark an email as sent manually; reset the event | Write allocations directly, unlock a locked draw, change draw or lock fields, add or remove people after emails start |
| **Edge Functions** (service role, server-side only) | Register, make the draw and send emails through purpose-built database functions | Nothing beyond those functions' rules: the lock and draw integrity checks also apply to them |

Other protections:
- **Validation.** Shared rules run in the browser and in the function, and again as database constraints: required fields, length limits, email format, and control characters stripped.
- **Duplicate protection.** Emails are stored in lower case with a unique constraint, so `Sam@X.com` and `sam@x.com` count as the same person.
- **Rate limiting.** By default each network can make 30 sign-ups and each email address 5 attempts per 10 minutes. Only hashed keys are stored, never raw IP addresses. A hidden honeypot field silently drops bot submissions.
- **No conflicting draws.** Saving a draw takes a row lock and checks a version number. Two simultaneous "Generate" clicks can't both save, and a sign-up arriving mid-draw either waits for the draw (and is refused because sign-ups have closed) or clears the draw so it must be regenerated. Sending claims each email before sending it, so two browser tabs can't send the same email twice.
- **Emails reveal one pairing each.** Each email contains only that person's own recipient. All user-entered text is HTML-escaped.
- **Secrets stay server-side.** The Resend key and Supabase secret key exist only as Edge Function secrets. The browser gets the publishable key, which can only do what the policies above allow.
- **CSV export** neutralises spreadsheet formulas (CSV injection).
- **Site headers** (`public/_headers`) set a strict Content-Security-Policy and stop the pages being framed or indexed by search engines.

> If you put Supabase behind a custom domain, add it to `connect-src` in `public/_headers`.

---

## Environment variables

**Frontend** (build time; set in Cloudflare Pages, or `.env` locally):

| Name | Example | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://abcd1234.supabase.co` | Project Settings → API Keys |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | Safe in the browser. A legacy anon key also works. |

**Edge Function secrets** (`supabase secrets set`; template in `supabase/functions/.env.example`):

| Name | Required | Default | Notes |
|---|---|---|---|
| `RESEND_API_KEY` | Yes | | `re_…` |
| `EMAIL_FROM` | Yes | | `"Kris Kringle <kk@yourdomain.com>"`, on a verified domain |
| `EMAIL_REPLY_TO` | No | | Where replies go |
| `ALLOWED_ORIGINS` | Recommended | `*` | Your site address(es), comma-separated |
| `REGISTER_LIMIT_PER_IP` | No | `30` | Sign-ups per network per window |
| `REGISTER_LIMIT_PER_EMAIL` | No | `5` | Attempts per email per window |
| `REGISTER_LIMIT_WINDOW_SECONDS` | No | `600` | |
| `EMAIL_BATCH_SIZE` | No | `10` | Emails per request. The dashboard repeats until done. |
| `EMAIL_SEND_DELAY_MS` | No | `250` | Pause between emails |

`SUPABASE_URL` and the Supabase secret key are injected automatically. The functions support both the new `sb_secret_` keys and the legacy service role key.

---

## Testing

```bash
npm test
```

This runs 151 tests in about a minute, including 41 for the Google Sheets edition (run against in-memory stand-ins for Sheets, Forms and Gmail). Five more concurrency tests run when you point `TEST_DATABASE_URL` at a real Postgres server (see below). The database tests run the real migration on an embedded Postgres (PGlite) set up like Supabase: it has the same roles, and the same permissive default grants that the migration has to lock down. The Edge Function handlers are tested end to end against that database, with only Supabase Auth and Resend replaced by fakes.

| Required scenario | Where it's tested |
|---|---|
| Two participants | `derangement.test.ts` (always swap), `schema.test.ts` and `functions.test.ts` (draw for 2) |
| Odd numbers | 3, 5, 7, 9, 11, 13, 21, 25, 51 and 101 participants, plus a uniformity check over all 44 derangements of 5 |
| Even numbers | 2, 4, 6, 8, 10, 12, 20, 24, 50 and 100, plus a uniformity check over all 9 derangements of 4 |
| Duplicate registrations | Same email in any letter case, at function and database level |
| Closed registrations | Closed manually, closing date passed (event time zone), closed by the draw |
| Failed email notifications | Failures recorded with reason; retry once per click; individual resend after fixing an address; 429 back-off; missing configuration doesn't lock the draw |
| Unauthorised access to the admin dashboard | Public users and signed-in non-organisers blocked from every table and function; forged and public-key tokens rejected by the functions |
| Regenerating a completed draw | Refused with `DRAW_LOCKED` once emails start, and allocations unchanged |

Extra concurrency tests run against a real Postgres server with multiple connections:

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/kk_test npm test
```

These cover parallel draws, a sign-up arriving mid-draw, and parallel sends. Use a throwaway database: the tests drop and recreate the app's tables.

Other checks: `npm run typecheck` checks the frontend and tests. To check the Edge Functions under Deno, run `deno check supabase/functions/*/index.ts`.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Page says "Almost there" | The site was built without `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`. Add them in Cloudflare and redeploy. |
| "Not an organiser account" | The user exists but isn't in `public.admins`. Run the SQL in [Create the organiser account](#create-the-organiser-account). |
| "Email sending is not set up yet" | Set `RESEND_API_KEY` and `EMAIL_FROM` as Edge Function secrets. The draw isn't locked when this happens. |
| Every email fails with "only send testing emails to your own address" | Your Resend domain isn't verified, or `EMAIL_FROM` uses a different domain. |
| Staff see "Too many sign-ups from your network" | Many people are signing up from one office network. Raise `REGISTER_LIMIT_PER_IP`. |
| Calls fail with a CORS error | `ALLOWED_ORIGINS` doesn't include the exact address the site is served from (scheme and host, no trailing slash). |
| A row shows "Sending was interrupted" | A send was cut off part-way. Use **Retry failed emails**. |
| Site stopped loading data after a quiet week | Free Supabase projects pause after about a week of low activity. Open the project in Supabase and click **Resume project**. Set up a few days before sign-ups open, not weeks ahead. |
| Blank white page on GitHub Pages | Pages is serving the raw source. Set **Settings → Pages → Source** to **GitHub Actions** and run the "Deploy to GitHub Pages" workflow. |
| GitHub Actions build fails at "Run tests" | Open the failed run to see which test failed. The site won't deploy until the tests pass. |
| Visiting `/admin` shows a 404 | The host isn't serving the app for that path. Cloudflare Pages and Netlify use `public/_redirects`; on other hosts, add a rewrite from `/admin` to `/index.html`. |

---

## Project structure

```
├── google-sheets-version/    The simple edition: KrisKringle.gs + setup guide
├── .github/workflows/        GitHub Pages build and deploy (optional)
├── index.html, vite.config.ts, tsconfig*.json, vitest.config.ts
├── public/
│   ├── _headers              Security headers (Cloudflare Pages / Netlify)
│   ├── _redirects            /admin route for the single-page app
│   └── favicon.svg
├── src/
│   ├── App.tsx               Routes: / (sign-up) and /admin
│   ├── lib/                  Supabase client, API calls, types, formatting, CSV
│   ├── components/           UI kit and the festive gift tag
│   └── pages/
│       ├── RegisterPage.tsx  Public sign-up
│       └── admin/            Sign-in, dashboard, participant table, settings, modals
├── supabase/
│   ├── config.toml           Function settings (verify_jwt off: they check callers themselves)
│   ├── migrations/           Schema, triggers, functions, grants and row level security
│   ├── snippets/             make-organiser.sql
│   └── functions/
│       ├── _shared/          Derangement, validation, email template, Resend client, auth, HTTP
│       ├── register/         Public sign-up endpoint
│       ├── generate-draw/    Organiser-only draw
│       └── send-emails/      Organiser-only sending and email preview
└── tests/                    Unit, database, Edge Function and concurrency tests
```
