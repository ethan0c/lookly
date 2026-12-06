# Lookly

*Your job search, on record.*

Lookly is a local job tracker. Once a day it reads your Gmail for job emails (application receipts, rejections, assessment and interview invitations, offers) and keeps one clean record of every application. It also sits in front of [jev-job-search](https://github.com/ethan0c/jev-job-search)'s auto-apply: jev fills the form, Lookly shows you every answer next to what the page actually holds, you fix what is wrong, and nothing is sent until you press Send.

It runs in two places on one database:

- **On Vercel**: the dashboard, the daily Gmail sync (Vercel Cron) and the inbox, behind a Google sign-in that lets in one address, yours.
- **On your Mac**: the same app plus auto-apply, which drives jev's Chrome and so cannot run on a server.

## What it does

| Screen | What you get |
|---|---|
| **Overview** | Applications per week, how far they got (applied, assessment, interview, offer), where everything stands, the latest activity. |
| **Applications** | Every application with its status, furthest stage, and a timeline of the emails behind it, each linked back to Gmail. Edit anything; add notes; export CSV. |
| **Inbox** | The emails the daily sync could not file on its own (for example a rejection from a company you applied to six times that names no role). You decide once; Lookly never guesses. |
| **Auto-apply** | jev's queue. *Prepare* fills page one of a form in jev's Chrome. *Review* lists every field: identity and work questions are flagged and must be confirmed, answers that disagree with your **pinned answers** (say, Gender: Man) are highlighted with the right option suggested. *Write* sends your corrections through jev, which reads the form back. *Send* goes through jev's own submit guard. |
| **Settings** | Gmail, the daily schedule, pinned answers, the jev checkout, and import of your existing tracker (the OCE Job Tracker `.xlsx`, or any CSV with Company and Role). |

## Deploy on Vercel

1. **Database.** In the Vercel project: Storage, Create, Neon (Postgres), connect it to the project. That sets `DATABASE_URL`. Lookly creates its tables on first use.
2. **Google OAuth client.** In Google Cloud Console: create a project and enable the Gmail API.
   - OAuth consent screen: add the scope `gmail.readonly`, and set the publishing status to **In production**. In *Testing*, Google expires the refresh token after 7 days and the daily sync stops. An unverified app for your own use shows a warning screen once; that is expected.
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
   | `PUBLIC_URL` | optional, e.g. `https://lookly.example.com`, if the redirect URI should not follow the request's host |

4. **Deploy**, sign in, then in Settings: import your tracker (the OCE `.xlsx` or a CSV), connect Gmail, pin your answers.

The cron runs at 13:15 UTC (`vercel.json`). A Vercel function stops after 60 seconds, so a run reads for 45 and leaves the rest to the next. The first sync starts June 15, 2026 (midnight New York time) and takes several runs; **Sync now** keeps going until it is done.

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

How an email is read:

- Only the sender, the subject and Gmail's own preview. Never the body. The scope is `gmail.readonly`; Lookly never sends or changes mail.
- Job alerts and newsletters are dropped.
- Rules decide what it says (the same rules jev uses, plus a few). A receipt that names a company and a role makes a new application. A reply that matches exactly one application goes on it.
- Anything else waits in the Inbox with Lookly's best guess filled in.
- The latest reply decides the status (an old rejection read late does not undo a newer interview). The furthest stage only moves forward.
- Set a status by hand and it is locked: later emails still go on the timeline but no longer move it, until you unlock it.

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
- The Gmail refresh token is stored encrypted (AES-256-GCM, key from `LOOKLY_SECRET`). Anyone with both the database and that secret can read your job mail, so treat them like a password. Disconnecting in Settings revokes the token at Google.
- `data/`, `.env` and any `.xlsx` are git-ignored.

## Code

```
api/index.ts     the Vercel function: every /api, /auth and /oauth request
server/
  app.ts         routes, sign-in, request checks (shared by Vercel and the Mac)
  index.ts       the Mac server: app.ts, static files, the local scheduler
  db.ts          Neon (DATABASE_URL) or embedded PGlite, schema, encryption
  auth.ts        the session cookie and the cron secret
  classify.ts    what an email says, which company and role, which application
  sync.ts        the daily run
  tracker.ts     applications, events, inbox, status rules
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
