# Lookly

*Your job search, on record.*

Lookly is a local job tracker. Once a day it reads your Gmail for job emails (application receipts, rejections, assessment and interview invitations, offers) and keeps one clean record of every application. It also sits in front of [jev-job-search](https://github.com/ethan0c/jev-job-search)'s auto-apply: jev fills the form, Lookly shows you every answer next to what the page actually holds, you fix what is wrong, and nothing is sent until you press Send.

Everything runs on your machine. Your data lives in `data/` and never goes in git.

## What it does

| Screen | What you get |
|---|---|
| **Overview** | Applications per week, how far they got (applied, assessment, interview, offer), where everything stands, the latest activity. |
| **Applications** | Every application with its status, furthest stage, and a timeline of the emails behind it, each linked back to Gmail. Edit anything; add notes; export CSV. |
| **Inbox** | The emails the daily sync could not file on its own (for example a rejection from a company you applied to six times that names no role). You decide once; Lookly never guesses. |
| **Auto-apply** | jev's queue. *Prepare* fills page one of a form in jev's Chrome. *Review* lists every field: identity and work questions are flagged and must be confirmed, answers that disagree with your **pinned answers** (say, Gender: Man) are highlighted with the right option suggested. *Write* sends your corrections through jev, which reads the form back. *Send* goes through jev's own submit guard. |
| **Settings** | Gmail, the daily schedule, pinned answers, the jev checkout, and import of your existing tracker (the OCE Job Tracker `.xlsx`, or any CSV with Company and Role). |

## Start

Node 22.13 or newer.

```bash
npm install
npm run build
npm start          # http://127.0.0.1:4747
```

For development, `npm run dev` runs the API with reload and Vite on http://127.0.0.1:5173.

Then, in Settings:

1. **Import** your current tracker, so history from before Gmail is connected is kept.
2. **Connect Gmail.** In Google Cloud Console: create a project, enable the Gmail API, set the OAuth consent screen's publishing status to **In production** (in *Testing*, Google expires the token after 7 days and the daily sync stops; an unverified app for your own use only shows a warning screen once), create an OAuth client of type **Desktop app**, and download its JSON. Add that file in Settings and press Connect. The client you made for jev works too.
3. **Pin your answers** to identity questions.
4. **Point Lookly at jev**: the path of your jev-job-search checkout. It needs the `amend` command (branch `claude/review-amend`), see below.

## The daily sync

While Lookly is running it syncs once a day at the time you pick (08:15 by default) and catches up if a day was missed. Each run starts a day before the last good one, so nothing falls between two runs. If Lookly is not usually open, schedule the command instead:

```bash
# crontab -e
15 8 * * *  cd /path/to/lookly && npm run sync
```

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

- The server listens on 127.0.0.1 only, rejects unknown Host headers, and takes changes only from its own page (Origin check, JSON only).
- The Gmail refresh token is in `data/gmail.json`, readable by your user only. jev keeps its token in the macOS Keychain; a file is the portable trade-off here. Anyone who can read your home folder can read your mail through it, so keep `data/` out of synced folders.
- `data/` and any `.xlsx` are git-ignored.

## Code

```
server/
  index.ts       HTTP API, OAuth callback, static files, the daily scheduler
  classify.ts    what an email says, which company and role, which application
  sync.ts        the daily run
  tracker.ts     applications, events, inbox, status rules
  gmail.ts       read-only Gmail: OAuth with PKCE, search, metadata
  importer.ts    .xlsx and .csv import
  jev.ts         the bridge to jev-job-search
  sensitive.ts   identity and work questions, pinned answers
web/src/         React app (Vite), no UI framework
```

```bash
npm test           # node:test, offline
npm run typecheck
```
