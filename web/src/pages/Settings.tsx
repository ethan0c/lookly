import { JevInfo } from "./JevInfo";
import { OffersCard } from "./Offers";
import { useEffect, useRef, useState } from "react";
import { Bot, CalendarRange, Check, CircleAlert, FileUp, Fingerprint, LogOut, Mail, RefreshCw, Sheet, ShieldCheck, Wand2 } from "../icons";
import { api, type AppState } from "../api";
import { ago, fmtDate, Skel, useToast } from "../ui";

const PIN_FIELDS: { key: string; label: string; hint: string }[] = [
  { key: "gender", label: "Gender", hint: "Man, Woman, Non-binary, Decline" },
  { key: "pronouns", label: "Pronouns", hint: "he/him, she/her, they/them" },
  { key: "race", label: "Race / ethnicity", hint: "Black or African American" },
  { key: "hispanic", label: "Hispanic or Latino", hint: "Yes, No, Decline" },
  { key: "veteran", label: "Veteran status", hint: "No, Decline" },
  { key: "disability", label: "Disability", hint: "No, Yes, Decline" },
  { key: "orientation", label: "Sexual orientation", hint: "Decline" },
  { key: "transgender", label: "Transgender", hint: "No, Decline" },
];

export function Settings({ state, reload }: { state: AppState | null; reload: () => void }) {
  const toast = useToast();
  const [pinned, setPinned] = useState<Record<string, string>>({});
  const [ignoring, setIgnoring] = useState("");
  const [syncTime, setSyncTime] = useState("08:15");
  const [jevPath, setJevPath] = useState("");
  const [over, setOver] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!state) return;
    setPinned(state.settings.pinned);
    setIgnoring(state.settings.ignoreEmployers.join("\n"));
    setSyncTime(state.settings.syncTime);
    if (state.jev) setJevPath(state.jev.path);
    setFrom(state.settings.scanFrom && state.settings.scanFrom !== "all" ? state.settings.scanFrom : "");
    setTo(state.settings.scanTo ?? "");
  }, [state]);

  useEffect(() => {
    const done = new URLSearchParams(location.search);
    if (done.get("gmail") === "connected") toast("Gmail connected. Run your first sync.");
    if (done.get("sheets") === "connected") toast("Google Sheets connected. Export from the Applications page.");
    if (done.size) history.replaceState(null, "", "/settings");
  }, [toast]);

  const save = async (body: Record<string, unknown>, msg = "Saved") => {
    try {
      await api("/api/settings", { method: "POST", body });
      toast(msg);
      reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const ago30 = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const RANGES: { label: string; from: string | null }[] = [
    { label: "Since June 15, 2026", from: null },
    { label: "Last 30 days", from: ago30(30) },
    { label: "Last 90 days", from: ago30(90) },
    { label: "Last 6 months", from: ago30(183) },
    { label: "Last 12 months", from: ago30(365) },
    { label: "All time", from: "all" },
  ];
  const setRange = (scanFrom: string | null, scanTo: string | null = null) => save({ scanFrom, scanTo }, "Range saved. The next sync reads it from the start.");

  const wipe = async (what: "email" | "all") => {
    const said = prompt(what === "all" ? "This deletes every application, email record, pay figure and setting, and ends Lookly's access to Gmail and Sheets at Google. It cannot be undone. Type DELETE to go ahead." : "This deletes everything Lookly took from Gmail: the email records, and the applications that came only from email. What you added or imported stays. It cannot be undone. Type DELETE to go ahead.");
    if (said !== "DELETE") return;
    try {
      await api("/api/data/delete", { method: "POST", body: { what, confirm: "DELETE" } });
      if (what === "all" && state?.mode === "hosted") location.href = "/auth/logout";
      else {
        toast("Deleted");
        reload();
      }
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const connect = async (what: "gmail" | "sheets" = "gmail") => {
    try {
      const { url } = await api<{ url: string }>(`/api/${what}/connect`, { method: "POST" });
      location.href = url;
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const importFile = async (file: File) => {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    try {
      const r = await api<{ added: number; skipped: number }>("/api/import", { method: "POST", body: { name: file.name, data: btoa(bin) } });
      toast(`${r.added} added, ${r.skipped} skipped`);
      reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  if (!state)
    return (
      <div className="page" style={{ maxWidth: 980 }} role="status" aria-label="Loading settings">
        <div className="page-head">
          <div className="stack" style={{ gap: 12 }}>
            <Skel w={170} h={34} r={10} />
            <Skel w={260} h={13} />
          </div>
        </div>
        {[3, 2, 2].map((n, c) => (
          <div key={c} className="card" style={{ marginBottom: 16 }}>
            <div className="card-body" style={{ padding: "4px 24px" }}>
              {Array.from({ length: n }, (_, i) => (
                <div key={i} className="set-row">
                  <div className="stack" style={{ gap: 9 }}>
                    <Skel w={120} h={14} />
                    <Skel w="88%" h={10} />
                    <Skel w="64%" h={10} />
                  </div>
                  <Skel w={i ? 40 : 150} h={i ? 24 : 40} r={i ? 99 : 12} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  const s = state.settings;

  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <div>
          <div className="page-title">Settings</div>
          <div className="page-sub">{state.mode === "hosted" ? `Signed in as ${state.owner}. Your data is in this project's Postgres database.` : "Running on your Mac."}</div>
        </div>
      </div>

      <OffersCard />

      <div className="card">
        <div className="card-body" style={{ padding: "4px 24px" }}>
          <div className="set-row">
            <div>
              <div className="set-title row">
                <Mail size={16} /> Gmail
              </div>
              <div className="set-desc">Read-only: Lookly cannot send, change, archive or delete mail. {state.ai.enabled ? "It reads the sender, subject and preview of each search hit, and the text of the ones that look like job mail. The text is read once and not stored." : "It reads the sender, subject and Gmail's short preview of job emails, never the body."}</div>
            </div>
            <div className="stack">
              {state.gmail ? (
                <div className="row between">
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <Check size={15} style={{ color: "var(--s-offer)" }} />
                      <b style={{ fontWeight: 500 }}>{state.gmail.email}</b>
                    </div>
                    <div className="faint" style={{ fontSize: 12.5 }}>
                      Connected {fmtDate(state.gmail.connectedAt)}
                    </div>
                  </div>
                  <button
                    className="btn"
                    onClick={async () => {
                      if (!confirm("Disconnect Gmail? Lookly's access is revoked at Google.")) return;
                      await api("/api/gmail/disconnect", { method: "POST" });
                      reload();
                    }}
                  >
                    <LogOut /> Disconnect
                  </button>
                </div>
              ) : (
                <>
                  {!state.hasClient ? (
                    <div className="banner warn">
                      <CircleAlert />
                      <div className="grow">
                        <b>Google sign-in is not configured.</b> Set <span className="code">GOOGLE_CLIENT_ID</span> and <span className="code">GOOGLE_CLIENT_SECRET</span>
                        {state.mode === "hosted" ? " in the Vercel project's environment variables, then redeploy." : " in .env (or run vercel env pull .env), then restart."} The README has the Google Cloud steps.
                      </div>
                    </div>
                  ) : (
                    <div className="row">
                      <button className="btn primary" onClick={() => connect()}>
                        <Mail /> Connect Gmail
                      </button>
                      <span className="faint" style={{ fontSize: 12.5 }}>
                        Google asks once for read-only access to your mail. First set the OAuth consent screen to <b>In production</b>: in Testing, Google cuts access after 7 days.
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <RefreshCw size={16} /> Automatic sync
              </div>
              <div className="set-desc">
                {state.mode === "hosted"
                  ? "Vercel runs it once a day. A run reads for up to 45 seconds; a long first sync finishes over several runs, or press Sync now."
                  : "Runs once a day while Lookly is open, and catches up when you open it after a missed day."}{" "}
                Each run starts a day before the last one, so nothing falls through.
              </div>
            </div>
            <div className="stack">
              <div className="row">
                <button className={`switch ${s.autoSync ? "on" : ""}`} role="switch" aria-checked={s.autoSync} aria-label="Automatic sync" onClick={() => save({ autoSync: !s.autoSync })} />
                <select className="select" style={{ width: 130 }} value={s.syncEvery} onChange={(e) => save({ syncEvery: e.target.value })} aria-label="How often">
                  <option value="daily">Every day</option>
                  <option value="weekly">Once a week</option>
                </select>
                {state.mode === "hosted" ? (
                  <span>by Vercel Cron, 13:15 UTC (change the hour in vercel.json)</span>
                ) : (
                  <>
                    <span>at</span>
                    <input type="time" className="input" style={{ width: 120 }} value={syncTime} onChange={(e) => setSyncTime(e.target.value)} onBlur={() => syncTime !== s.syncTime && save({ syncTime })} />
                  </>
                )}
              </div>
              <div className="row">
                <button className={`switch ${s.notify ? "on" : ""}`} role="switch" aria-checked={s.notify} aria-label="Show new invitations, rejections and offers" onClick={() => save({ notify: !s.notify })} />
                <span>Show new assessment and interview invitations, rejections and offers at the top of the Overview</span>
              </div>
              {state.mode === "local" && (
                <div className="faint" style={{ fontSize: 12.5 }}>
                  Lookly closed all day? Add <span className="code">npm run sync</span> to cron or launchd in the Lookly folder.
                </div>
              )}
              {state.runs.length > 0 && (
                <table className="t" style={{ marginTop: 6, fontSize: 12.5 }}>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Read</th>
                      <th>New</th>
                      <th>Updated</th>
                      <th>For you</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.runs.map((r) => (
                      <tr key={r.id} style={{ cursor: "default" }}>
                        <td>
                          {ago(r.started_at)} <span className="faint">· {r.trigger}{r.more ? " · more to read" : ""}</span>
                          {r.error && (
                            <div style={{ color: "var(--s-rejected)" }} className="row">
                              <CircleAlert size={12} /> {r.error}
                            </div>
                          )}
                        </td>
                        <td className="num">{r.scanned}</td>
                        <td className="num">{r.added}</td>
                        <td className="num">{r.updated}</td>
                        <td className="num">{r.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <CalendarRange size={16} /> Mail to read
              </div>
              <div className="set-desc">How far back Lookly searches. Changing it makes the next sync read the new range from its start; emails already read are skipped. Spam and trash are never searched.</div>
            </div>
            <div className="stack">
              <div className="chips">
                {RANGES.map((r) => (
                  <button key={r.label} className={`chip ${!s.scanTo && s.scanFrom === r.from ? "on" : ""}`} onClick={() => setRange(r.from)}>
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="row wrap">
                <span>Custom: from</span>
                <input type="date" className="input" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
                <span>to</span>
                <input type="date" className="input" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
                <button className="btn" disabled={!from || (!!to && to < from)} onClick={() => setRange(from, to || null)}>
                  Use this range
                </button>
              </div>
              <div className="faint" style={{ fontSize: 12.5 }}>
                Now reading {state.range.from ? `from ${fmtDate(state.range.from, { month: "long", day: "numeric", year: "numeric" })}` : "the whole mailbox"} {state.range.to ? `to ${fmtDate(state.range.to, { month: "long", day: "numeric", year: "numeric" })}. A range with an end date does not pick up new mail.` : "to the present."}
              </div>
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <Bot size={16} /> AI reader
              </div>
              <div className="set-desc">Claude reads each job email and reports what it says, in a fixed shape. Which application an email belongs to is decided by Lookly's own rules, and anything uncertain waits in the Inbox.</div>
            </div>
            <div className="stack">
              {state.ai.enabled ? (
                <div className="row" style={{ gap: 6 }}>
                  <Check size={15} style={{ color: "var(--s-offer)" }} />
                  <span>
                    On, using <span className="code">{state.ai.model}</span>. An email's text is sent to Anthropic to be read and is not kept by Lookly.
                  </span>
                </div>
              ) : (
                <div className="banner info">
                  <CircleAlert />
                  <div className="grow">
                    <b>Off: the built-in rules read the sender, subject and preview only.</b> To turn it on, set <span className="code">ANTHROPIC_API_KEY</span>
                    {state.mode === "hosted" ? " in the Vercel project's environment variables and redeploy." : " in .env and restart."} It finds more (completed assessments, scheduled interviews, forwarded mail, recruiters) and reads the body of job emails to do it.
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <Sheet size={16} /> Google Sheets
              </div>
              <div className="set-desc">For exporting the tracker as a native Google Sheet. It can be a different Google account from the mailbox. Lookly can create spreadsheets and open the ones it created, nothing else in your Drive.</div>
            </div>
            <div className="stack">
              {state.sheets ? (
                <div className="row between">
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <Check size={15} style={{ color: "var(--s-offer)" }} />
                      <b style={{ fontWeight: 500 }}>{state.sheets.email}</b>
                    </div>
                    <div className="faint" style={{ fontSize: 12.5 }}>
                      Connected {fmtDate(state.sheets.connectedAt)}
                    </div>
                  </div>
                  <button
                    className="btn"
                    onClick={async () => {
                      if (!confirm("Disconnect Google Sheets? Lookly's access is revoked at Google. Spreadsheets already made stay in your Drive.")) return;
                      await api("/api/sheets/disconnect", { method: "POST" });
                      reload();
                    }}
                  >
                    <LogOut /> Disconnect
                  </button>
                </div>
              ) : (
                <div className="row">
                  <button className="btn" disabled={!state.hasClient} onClick={() => connect("sheets")}>
                    <Sheet /> Connect Google Sheets
                  </button>
                  <span className="faint" style={{ fontSize: 12.5 }}>
                    Without it, export still works as an Excel file.
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <Fingerprint size={16} /> Pinned answers
              </div>
              <div className="set-desc">Your own answers to identity questions. On every form, Lookly compares jev's choice with these and stops you when they disagree. Leave blank to only flag the question.</div>
            </div>
            <div className="stack">
              <div className="form-grid">
                {PIN_FIELDS.map((p) => (
                  <div key={p.key} className="field">
                    <label htmlFor={`pin-${p.key}`}>{p.label}</label>
                    <input id={`pin-${p.key}`} className="input" placeholder={p.hint} value={pinned[p.key] ?? ""} onChange={(e) => setPinned({ ...pinned, [p.key]: e.target.value })} />
                  </div>
                ))}
              </div>
              <div className="row between">
                <span className="faint" style={{ fontSize: 12.5 }}>
                  Work authorization is not pinned here on purpose: it comes from your jev profile, one answer per country.
                </span>
                <button className="btn primary" onClick={() => save({ pinned }, "Pinned answers saved")}>
                  Save answers
                </button>
              </div>
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title">Ignored employers and senders</div>
              <div className="set-desc">Mail from or about these is never tracked. One per line: a company name, or part of a sender's address. Adding one also removes the applications email had made for it; ones you added or imported yourself stay.</div>
            </div>
            <div className="stack">
              <textarea className="textarea" rows={Math.max(3, ignoring.split("\n").length + 1)} placeholder="Mercor" value={ignoring} onChange={(e) => setIgnoring(e.target.value)} />
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn primary" disabled={ignoring.trim() === state.settings.ignoreEmployers.join("\n")} onClick={() => save({ ignoreEmployers: ignoring.split("\n").map((x) => x.trim()).filter((x) => x.length >= 2) }, "Ignore list saved")}>
                  Save list
                </button>
              </div>
            </div>
          </div>

          {state.jev && (() => { const jev = state.jev; return (
          <div className="set-row">
            <div>
              <div className="set-title row">
                <Wand2 size={16} /> jev-job-search
              </div>
              <div className="set-desc">The checkout Lookly drives for auto-apply. Lookly runs jev's own commands and reads its files. Your details and the auto-apply rules are further down this page.</div>
            </div>
            <div className="stack">
              <div className="row">
                <input className="input num" value={jevPath} onChange={(e) => setJevPath(e.target.value)} />
                <button className="btn" onClick={() => save({ jevPath }, "Path saved")}>
                  Save
                </button>
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <Status ok={jev.found} label="Checkout found" />
                <Status ok={jev.profile} label="Profile set up" />
                <Status ok={jev.queue} label="Queue exists" />
                <Status ok={jev.amend} label="Supports edits (amend)" />
              </div>
            </div>
          </div>
          ); })()}

          <div className="set-row">
            <div>
              <div className="set-title row">
                <ShieldCheck size={16} /> Privacy and your data
              </div>
              <div className="set-desc">
                Lookly keeps what it extracted about each application and one short quote as evidence. It does not keep email bodies, and for mail that was not about a job it keeps only the sender and the reason. Google tokens are stored encrypted and never reach this page.
              </div>
            </div>
            <div className="stack">
              <div className="row wrap">
                <a className="btn" href="/api/data/export.json" download="lookly-data.json">
                  Download everything (JSON)
                </a>
                <button className="btn" onClick={() => save({ autoSync: false }, "Automatic sync stopped")} disabled={!s.autoSync}>
                  Stop synchronization
                </button>
              </div>
              <div className="row wrap">
                <button className="btn ghost danger" onClick={() => wipe("email")}>
                  Delete email-derived data
                </button>
                <button className="btn ghost danger" onClick={() => wipe("all")}>
                  Delete everything and disconnect
                </button>
              </div>
              <div className="faint" style={{ fontSize: 12.5 }}>
                Disconnecting Gmail above revokes Lookly's access at Google; no further mail is read until you connect again.
              </div>
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <FileUp size={16} /> Import
              </div>
              <div className="set-desc">Bring in the tracker you already keep: the OCE Job Tracker workbook, or any CSV with Company and Role columns. Importing twice adds nothing twice.</div>
            </div>
            <div>
              <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
              <div
                className={`drop ${over ? "over" : ""}`}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(true);
                }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(false);
                  const f = e.dataTransfer.files[0];
                  if (f) void importFile(f);
                }}
              >
                <FileUp size={20} style={{ marginBottom: 6 }} />
                <div>
                  Drop an <b>.xlsx</b> or <b>.csv</b> here, or click to choose
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {state.jev?.found && <JevInfo />}
    </div>
  );
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`tag ${ok ? "good" : "warn"}`}>
      {ok ? <Check /> : <CircleAlert />}
      {label}
    </span>
  );
}
