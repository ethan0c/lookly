import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Briefcase, CalendarRange, Check, CircleAlert, FileUp, LogOut, Mail, RefreshCw, ScanSearch, Sheet, ShieldCheck, type Icon } from "../icons";
import { api, type AppState } from "../api";
import { ago, fmtDate, Skel, useToast } from "../ui";
import { OffersCard } from "./Offers";
import { AuditPanel, shortError } from "./Audit";

type Section = "mail" | "offers" | "data" | "audit";
const SECTIONS: { key: Section; label: string; icon: Icon; sub: string }[] = [
  { key: "mail", label: "Mail and sync", icon: Mail, sub: "Gmail, when Lookly reads it, and how far back" },
  { key: "offers", label: "Offers", icon: Briefcase, sub: "Offers made to you, and where you are headed" },
  { key: "data", label: "Your data", icon: ShieldCheck, sub: "Import, export, ignored senders and deleting" },
  { key: "audit", label: "Email audit", icon: ScanSearch, sub: "What was read, what was set aside, and every run" },
];
const sectionOf = (hash: string): Section => (SECTIONS.find((s) => `#${s.key}` === hash)?.key ?? "mail");

/** One setting: a title and a one-line description on the left (the rest on hover), the control on the right. */
function Row({ icon: I, title, desc, more, children }: { icon?: Icon; title: string; desc: string; more?: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <div className="set-title row">
          {I && <I size={16} />} {title}
          {more && (
            <span className="hint" title={more} aria-label={more}>
              ?
            </span>
          )}
        </div>
        <div className="set-desc">{desc}</div>
      </div>
      <div className="stack">{children}</div>
    </div>
  );
}

export function Settings({ state, reload }: { state: AppState | null; reload: () => void }) {
  const toast = useToast();
  const [section, setSection] = useState<Section>(() => sectionOf(location.hash));
  const [ignoring, setIgnoring] = useState("");
  const [syncTime, setSyncTime] = useState("08:15");
  const [over, setOver] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [custom, setCustom] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const go = (k: Section) => {
    setSection(k);
    history.replaceState(null, "", `/settings#${k}`);
  };

  useEffect(() => {
    if (!state) return;
    setIgnoring(state.settings.ignoreEmployers.join("\n"));
    setSyncTime(state.settings.syncTime);
    setFrom(state.settings.scanFrom && state.settings.scanFrom !== "all" ? state.settings.scanFrom : "");
    setTo(state.settings.scanTo ?? "");
  }, [state]);

  useEffect(() => {
    const done = new URLSearchParams(location.search);
    if (done.get("gmail") === "connected") toast("Gmail connected. Run your first sync.");
    if (done.get("sheets") === "connected") toast("Google Sheets connected. Export from the Applications page.");
    if (done.size) history.replaceState(null, "", `/settings${location.hash}`);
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
    { label: "Last 90 days", from: ago30(90) },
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

  const here = SECTIONS.find((x) => x.key === section)!;

  return (
    <div className="page settings-page">
      <div className="page-head">
        <div>
          <div className="page-title">Settings</div>
          <div className="page-sub">{state ? (state.mode === "hosted" ? `Signed in as ${state.owner}.` : "Running on your Mac.") : <Skel w={140} h={12} />}</div>
        </div>
      </div>

      <div className="set-layout">
        <nav className="set-nav" aria-label="Settings sections">
          {SECTIONS.map(({ key, label, icon: I }) => (
            <button key={key} className={section === key ? "on" : ""} aria-current={section === key ? "page" : undefined} onClick={() => go(key)}>
              <I size={16} /> {label}
            </button>
          ))}
        </nav>

        <div className="set-main" key={section}>
          <div className="set-head">
            <div className="card-title">{here.label}</div>
            <div className="card-sub">{here.sub}</div>
          </div>

          {section === "offers" && <OffersCard />}

          {section === "audit" && (
            <div className="card">
              <div className="card-body">
                <AuditPanel state={state} onChange={reload} />
              </div>
            </div>
          )}

          {(section === "mail" || section === "data") && !state && (
            <div className="card">
              <div className="card-body" style={{ padding: "4px var(--pad)" }}>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="set-row">
                    <div className="stack" style={{ gap: 9 }}>
                      <Skel w={120} h={14} />
                      <Skel w="80%" h={10} />
                    </div>
                    <Skel w={i ? 40 : 150} h={i ? 24 : 40} r={i ? 99 : 12} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === "mail" && state && (
            <div className="card">
              <div className="card-body" style={{ padding: "4px var(--pad)" }}>
                <Row icon={Mail} title="Gmail" desc="Read-only: Lookly never sends, changes or deletes mail." more={state.ai.enabled ? "It reads the sender, subject and preview of each search hit, and the text of the ones that look like job mail. The text is read once and not stored." : "It reads the sender, subject and Gmail's short preview of job emails, never the body."}>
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
                  ) : !state.hasClient ? (
                    <div className="banner warn">
                      <CircleAlert />
                      <div className="grow">
                        <b>Google sign-in is not configured.</b> Set <span className="code">GOOGLE_CLIENT_ID</span> and <span className="code">GOOGLE_CLIENT_SECRET</span>
                        {state.mode === "hosted" ? " in Vercel and redeploy." : " in .env and restart."} The README has the steps.
                      </div>
                    </div>
                  ) : (
                    <div className="row">
                      <button className="btn primary" onClick={() => connect()}>
                        <Mail /> Connect Gmail
                      </button>
                      <span className="hint" title="First set the OAuth consent screen to In production: in Testing, Google cuts access after 7 days.">
                        ?
                      </span>
                    </div>
                  )}
                </Row>

                <Row
                  icon={RefreshCw}
                  title="Automatic sync"
                  desc={state.mode === "hosted" ? "Vercel runs it once a day." : "Once a day while Lookly is open, catching up after a missed day."}
                  more={`Each run starts a day before the last one, so nothing falls through.${state.mode === "local" ? " Lookly closed all day? Add npm run sync to cron or launchd in the Lookly folder." : " A long first sync finishes over several runs, or press Sync now."}`}
                >
                  <div className="row wrap">
                    <button className={`switch ${state.settings.autoSync ? "on" : ""}`} role="switch" aria-checked={state.settings.autoSync} aria-label="Automatic sync" onClick={() => save({ autoSync: !state.settings.autoSync })} />
                    <select className="select" style={{ width: 140 }} value={state.settings.syncEvery} onChange={(e) => save({ syncEvery: e.target.value })} aria-label="How often">
                      <option value="daily">Every day</option>
                      <option value="weekly">Once a week</option>
                    </select>
                    {state.mode === "hosted" ? (
                      <span className="faint">at 13:15 UTC</span>
                    ) : (
                      <>
                        <span>at</span>
                        <input type="time" className="input" style={{ width: 120 }} value={syncTime} onChange={(e) => setSyncTime(e.target.value)} onBlur={() => syncTime !== state.settings.syncTime && save({ syncTime })} />
                      </>
                    )}
                  </div>
                  <label className="row" style={{ gap: 10, cursor: "pointer" }}>
                    <button className={`switch ${state.settings.notify ? "on" : ""}`} role="switch" aria-checked={state.settings.notify} aria-label="Show news on Today" onClick={() => save({ notify: !state.settings.notify })} />
                    <span>Show new invitations, rejections and offers on Today</span>
                  </label>
                  {state.runs[0] && (
                    <div className="faint" style={{ fontSize: 12.5 }}>
                      Last run {ago(state.runs[0].started_at)}: {state.runs[0].scanned} read, {state.runs[0].added} new
                      {state.runs[0].error && <span style={{ color: "var(--s-rejected)" }} title={state.runs[0].error}> · {shortError(state.runs[0].error)}</span>} ·{" "}
                      <button className="link-btn" onClick={() => go("audit")}>
                        History
                      </button>
                    </div>
                  )}
                </Row>

                <Row icon={CalendarRange} title="Mail to read" desc="How far back Lookly searches." more="Changing it makes the next sync read the new range from its start; emails already read are skipped. Spam and trash are never searched.">
                  <div className="chips">
                    {RANGES.map((r) => (
                      <button key={r.label} className={`chip ${!state.settings.scanTo && state.settings.scanFrom === r.from ? "on" : ""}`} onClick={() => setRange(r.from)}>
                        {r.label}
                      </button>
                    ))}
                    <button className={`chip ${custom || state.settings.scanTo || (state.settings.scanFrom && !RANGES.some((r) => r.from === state.settings.scanFrom)) ? "on" : ""}`} onClick={() => setCustom(!custom)}>
                      Custom…
                    </button>
                  </div>
                  {custom && (
                    <div className="row wrap">
                      <input type="date" className="input" style={{ width: 150 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
                      <span>to</span>
                      <input type="date" className="input" style={{ width: 150 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
                      <button className="btn" disabled={!from || (!!to && to < from)} onClick={() => setRange(from, to || null)}>
                        Use this range
                      </button>
                    </div>
                  )}
                  <div className="faint" style={{ fontSize: 12.5 }}>
                    Reading {state.range.from ? `from ${fmtDate(state.range.from, { month: "short", day: "numeric", year: "numeric" })}` : "the whole mailbox"} {state.range.to ? `to ${fmtDate(state.range.to, { month: "short", day: "numeric", year: "numeric" })}` : "to now"}.
                  </div>
                </Row>

                <Row icon={Bot} title="AI reader" desc={state.ai.enabled ? "Claude reads each job email; Lookly's own rules decide where it goes." : "Off: the built-in rules read the sender, subject and preview only."} more="Anything uncertain waits in the Inbox. An email's text is sent to Anthropic to be read and is not kept by Lookly.">
                  {state.ai.enabled ? (
                    <div className="row" style={{ gap: 6 }}>
                      <Check size={15} style={{ color: "var(--s-offer)" }} /> On, using <span className="code">{state.ai.model}</span>
                    </div>
                  ) : (
                    <div className="faint">
                      Set <span className="code">ANTHROPIC_API_KEY</span> {state.mode === "hosted" ? "in Vercel and redeploy" : "in .env and restart"} to turn it on.
                    </div>
                  )}
                </Row>
              </div>
            </div>
          )}

          {section === "data" && state && (
            <div className="card">
              <div className="card-body" style={{ padding: "4px var(--pad)" }}>
                <Row icon={FileUp} title="Import" desc="Bring in the tracker you already keep." more="The OCE Job Tracker workbook, or any CSV with Company and Role columns. Importing twice adds nothing twice.">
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
                    <FileUp size={18} style={{ marginBottom: 4 }} />
                    <div>
                      Drop an <b>.xlsx</b> or <b>.csv</b>, or click to choose
                    </div>
                  </div>
                </Row>

                <Row icon={Sheet} title="Google Sheets" desc="Export the tracker as a Google Sheet." more="It can be a different Google account from the mailbox. Lookly can create spreadsheets and open the ones it created, nothing else in your Drive. Without it, export still works as an Excel file.">
                  {state.sheets ? (
                    <div className="row between">
                      <div className="row" style={{ gap: 6 }}>
                        <Check size={15} style={{ color: "var(--s-offer)" }} />
                        <b style={{ fontWeight: 500 }}>{state.sheets.email}</b>
                      </div>
                      <button
                        className="btn"
                        onClick={async () => {
                          if (!confirm("Disconnect Google Sheets? Spreadsheets already made stay in your Drive.")) return;
                          await api("/api/sheets/disconnect", { method: "POST" });
                          reload();
                        }}
                      >
                        <LogOut /> Disconnect
                      </button>
                    </div>
                  ) : (
                    <div>
                      <button className="btn" disabled={!state.hasClient} onClick={() => connect("sheets")}>
                        <Sheet /> Connect Google Sheets
                      </button>
                    </div>
                  )}
                </Row>

                <Row title="Ignored employers and senders" desc="Mail from or about these is never tracked." more="One per line: a company name, or part of a sender's address. Adding one also removes the applications email had made for it; ones you added or imported yourself stay.">
                  <textarea className="textarea" rows={Math.min(6, Math.max(2, ignoring.split("\n").length + 1))} placeholder="One per line, such as Mercor" value={ignoring} onChange={(e) => setIgnoring(e.target.value)} />
                  {ignoring.trim() !== state.settings.ignoreEmployers.join("\n") && (
                    <div className="row" style={{ justifyContent: "flex-end" }}>
                      <button className="btn primary" onClick={() => save({ ignoreEmployers: ignoring.split("\n").map((x) => x.trim()).filter((x) => x.length >= 2) }, "Ignore list saved")}>
                        Save list
                      </button>
                    </div>
                  )}
                </Row>

                <Row icon={ShieldCheck} title="Privacy and your data" desc="Lookly keeps what it extracted, never email bodies." more="It keeps what it extracted about each application and one short quote as evidence. For mail that was not about a job it keeps only the sender and the reason. Google tokens are stored encrypted and never reach this page.">
                  <div className="row wrap">
                    <a className="btn" href="/api/data/export.json" download="lookly-data.json">
                      Download everything
                    </a>
                    <button className="btn" onClick={() => save({ autoSync: false }, "Automatic sync stopped")} disabled={!state.settings.autoSync}>
                      Stop syncing
                    </button>
                  </div>
                  <div className="row wrap">
                    <button className="btn ghost danger" onClick={() => wipe("email")}>
                      Delete email-derived data
                    </button>
                    <button className="btn ghost danger" onClick={() => wipe("all")}>
                      Delete everything
                    </button>
                  </div>
                </Row>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
