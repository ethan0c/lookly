# Lookly

*Your job search, on record.*

Lookly rebuilds your job search from your inbox. It searches Gmail for job emails (application receipts, assessments, interviews, rejections, offers), has Claude read each one, and keeps one record per application with everything that happened to it, without you typing anything. It also sits in front of [jev-job-search](https://github.com/ethan0c/jev-job-search)'s auto-apply: jev fills the form, Lookly shows you every answer next to what the page actually holds, you fix what is wrong, and nothing is sent until you press Send.

It runs in two places on one database:

- **On Vercel**: the dashboard, the daily Gmail sync (Vercel Cron) and the inbox, behind a Google sign-in that lets in one address, yours.
- **On your Mac**: the same app plus auto-apply, which drives jev's Chrome and so cannot run on a server.

## What it does

| Screen | What you get |
|---|---|
| **Overview** | Applications, companies, assessments, interviews, final rounds, rejections, offers and what is still outstanding; conversion rates; applications and rejections by month; by company and employment type; the highest-paying companies you applied to. Filter by date, company, type and recruiting cycle. Every figure counts applications, not emails. |
| **Applications** | A searchable, sortable table: status, furthest stage, assessment, interview and rejection dates, historical pay, recruiter, source email. Open one for its timeline, with the evidence behind each event. Edit anything, add notes, merge duplicates. Export to Excel or Google Sheets, all rows or the ones shown. |
| **Inbox** | Emails Lookly could not file with confidence: an uncertain reading, or a rejection from a company you applied to six times that names no role. You decide once; Lookly never guesses. |
| **Pay** | What the companies you applied to have historically paid, with source, year and confidence. Internships (hourly) and full-time roles (yearly) are ranked separately. Enter figures, or have Claude research one on the public web. |
| **Email audit** | How many emails were retrieved, kept, excluded and filed, which ones the AI reader failed on, and whether the mailbox was read completely. A verification pass re-checks the whole range for missed assessments, interviews and rejections. |
| **Auto-apply** | jev's queue. *Prepare* fills page one of a form in jev's Chrome. *Review* lists every field: identity and work questions are flagged and must be confirmed, answers that disagree with your **pinned answers** (say, Gender: Man) are highlighted with the right option suggested. *Write* sends your corrections through jev, which reads the form back. *Send* goes through jev's own submit guard. |
| **Settings** | Gmail, how far back to read, daily or weekly sync, the AI reader, Google Sheets, your data (download, delete), pinned answers, the jev checkout, and import of your existing tracker (the OCE Job Tracker `.xlsx`, or any CSV with Company and Role). |

## Deploy on Vercel

1. **Database.** In the Vercel project: Storage, Create, Neon (Postgres), connect it to the project. That sets `DATABASE_URL`. Lookly creates its tables on first use.
2. **Google OAuth client.** In Google Cloud Console: create a project and enable the Gmail API.
   - Also enable the **Google Sheets API** if you want to export to Google Sheets.
   - OAuth consent screen: add the scopes `gmail.readonly` and, for Sheets export, `drive.file`, and set the publishing status to **In production**. In *Testing*, Google expires the refresh token after 7 days and the daily sync stops. An unverified app for your own use shows a warning screen once; that is expected.
   - Credentials: create an OAuth client of type **Web application** with these redirect URIs:
     - `https://<your-domain>/oauth/callback`
     - `http://localhost:4747/oauth/callback` (for the Mac)
3. **Environment variables** (Production):

   | Name | Value |
   |---|---|
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from step 2 |
   | `OWNER_EMAIL` | the one Google address allowed to sign in |
   | `LOOKLY_SECRET` | 32+ random characters (`openssl rand -base64 32`). Encrypts the Gmail token and signs the session. Changing it signs you out and means connecting Gmail again. |
   | `CRON_SECRET` | another random string. Vercel Cron sends it; without it the cron route refuses every call. |
   | `ANTHROPIC_API_KEY` | optional. Turns on the AI reader and pay research. Without it, the built-in rules read the sender, subject and preview only. |
   | `LOOKLY_AI_MODEL` | optional, default `claude-opus-5-5`. `claude-haiku-5-5` costs roughly a fortieth as much per email. |
   | `PUBLIC_URL` | optional, e.g. `https://lookly.example.com`, if the redirect URI should not follow the request's host |

4. **Deploy**, sign in, then in Settings: import your tracker (the OCE `.xlsx` or a CSV), connect Gmail, pin your answers.

The cron runs at 13:15 UTC (`vercel.json`). A Vercel function stops after 60 seconds, so a run reads for 45 and leaves the rest to the next. The first sync starts June 15, 2026 (midnight New York time) unless you choose another range in Settings (30 days to all time, or custom dates), and takes several runs; **Sync now** keeps going until it is done. Schema changes are applied on first use (`ADD COLUMN IF NOT EXISTS`); there is no separate migration step.

## On your Mac (auto-apply)

Node 22.

```bash
npm install
vercel link && vercel env pull .env   # same database and Google client as the hosted app
npm run build
npm start                             # http://localhost:4747
```

`npm run dev` runs the API with reload and Vite on http://localhost:5173.

Then set the jev checkout path in Settings. It needs jev's `amend` command (branch `claude/review-amend`), see below. With a shared database the Mac does not run its own daily sync; the cron does. With no `DATABASE_URL` at all, Lookly keeps its own data in `data/` (embedded Postgres) and syncs once a day while it runs; `npm run sync` from cron or launchd covers days it is closed.

## How an email is read

1. **Search.** Six Gmail searches per run, one per kind of news (general, applications, assessments, interviews, rejections, offers), matched against subject and body, every page followed. A message several searches find is read once. Spam and trash are not searched.
2. **Drop the noise.** From the sender, subject and preview alone, job alerts, newsletters, Reddit, banking and account mail are excluded before anything else is fetched. For these Lookly keeps the sender and the reason, not the subject or text.
3. **Read.** With `ANTHROPIC_API_KEY`, the email's text is fetched and Claude returns one record in a fixed shape: what kind of event, employer (looking through Workday, Greenhouse or a forwarding service to the real one), title, job id, dates, platform, round, recruiter, a short quote as evidence, and how sure it is. Missing facts are null, never guessed. Without a key, the rules in `classify.ts` do a narrower version of this from the subject and preview.
4. **Reconcile.** Plain code, not the model, decides which application the email belongs to: company and job id, then Gmail thread, then company and title (compared without season, year or filler). Two roles at one company stay two applications; so do two job ids under one title. A match that is only likely, or a reading below 70% confidence, waits in the Inbox.
5. **Stand.** The latest event that says something sets the status (an old rejection read late does not undo a newer interview). The furthest stage only moves forward, so *applied → assessment → interview → rejected* reads as rejected, furthest stage interview. An invitation is not a completed assessment or interview, and silence is not a rejection.

What you change by hand stays: a status you set is locked until you unlock it, and later emails only fill fields that are still empty.

An email is untrusted text. It reaches the model as data inside tags, the model has no tools and can only return the fixed record, and the record is validated again before it is stored.

Not built: Gmail history ids for incremental sync. Each run searches from one day before the last complete run and skips messages already read, which reaches the same result with more list calls.

## Why auto-apply works through jev's `amend`

jev's `submit` re-checks the page against the plan it filled from, and refuses if any value differs. That is a good guard, but it means a corrected answer written with jev's old `set` command makes the form unsendable. So this project added one command to jev, `jev amend <id> --values <file>` (branch `claude/review-amend`), which writes your answer into the page **and** into jev's plan, reads the form back, and decides readiness with jev's own `isReady`. No check was loosened. Work-authorization fields are refused there on purpose: in jev they come from the profile, one answer per country.

Lookly itself never writes jev's files and never drives the browser. It runs jev's commands (`fill`, `amend`, `submit`, `close`), one at a time, and reads `data/queue.json` and `data/runs/`. An application goes on Lookly's record only after jev's queue says it was applied.

Limits worth knowing:

- Review covers the page jev filled. A form with several pages has to be finished in jev.
- A pinned answer is matched by meaning for common wordings (Man/Male, Decline/Prefer not to say, "I am not a protected veteran"/No). A wording it does not know is flagged as a disagreement, never passed silently.
- The confirm step is only as good as your attention. It forces you to look; it cannot make you read.

## Privacy and safety

- Hosted: every route needs the owner's signed session cookie (HttpOnly, Secure, SameSite=Lax, 30 days), except the cron route, which needs `CRON_SECRET`. Changes must come from the app's own origin. Auto-apply routes do not exist there.
- Local: the server listens on 127.0.0.1 only, rejects unknown Host headers, and takes changes only from its own page.
- With the AI reader on, the text of job emails is sent to Anthropic to be read. Lookly stores what was extracted and one short quote, never the body.
- Settings has the controls: disconnect Gmail or Sheets (revoked at Google), stop syncing, download everything as JSON, delete email-derived data, delete everything.
- The Gmail and Sheets refresh tokens are stored encrypted (AES-256-GCM, key from `LOOKLY_SECRET`). Anyone with both the database and that secret can read your job mail, so treat them like a password. Disconnecting in Settings revokes the token at Google.
- `data/`, `.env` and any `.xlsx` are git-ignored.

## Code

```
api/index.ts     the Vercel function: every /api, /auth and /oauth request
server/
  app.ts         routes, sign-in, request checks (shared by Vercel and the Mac)
  index.ts       the Mac server: app.ts, static files, the local scheduler
  db.ts          Neon (DATABASE_URL) or embedded PGlite, schema, encryption
  auth.ts        the session cookie and the cron secret
  classify.ts    the rules reader, and reconcile(): which application an email belongs to
  ai.ts          the AI reader (Claude, structured output) and pay research (web search)
  sync.ts        the run: search passes, reading, the verification pass, audit figures
  export.ts      the nine-tab workbook, as .xlsx and as a Google Sheet
  tracker.ts     applications, events, inbox, status rules, merging, dashboard metrics
  gmail.ts       Google sign-in and read-only Gmail: OAuth with PKCE, search, metadata
  importer.ts    .xlsx and .csv import
  jev.ts         the bridge to jev-job-search
  sensitive.ts   identity and work questions, pinned answers
web/src/         React app (Vite), no UI framework
```

```bash
npm test           # node:test, offline
npm run typecheck
```
