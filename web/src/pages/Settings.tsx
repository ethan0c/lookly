import { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, FileUp, Fingerprint, LogOut, Mail, RefreshCw, Wand2 } from "lucide-react";
import { api, type AppState } from "../api";
import { ago, fmtDate, useToast } from "../ui";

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
  const [syncTime, setSyncTime] = useState("08:15");
  const [days, setDays] = useState(220);
  const [jevPath, setJevPath] = useState("");
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const clientRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!state) return;
    setPinned(state.settings.pinned);
    setSyncTime(state.settings.syncTime);
    setDays(state.settings.firstRunDays);
    setJevPath(state.jev.path);
  }, [state]);

  useEffect(() => {
    if (new URLSearchParams(location.search).get("gmail") === "connected") {
      toast("Gmail connected. Run your first sync.");
      history.replaceState(null, "", "/settings");
    }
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

  const uploadClient = async (file: File) => {
    try {
      await api("/api/gmail/client", { method: "POST", body: { json: await file.text() } });
      toast("Google client saved");
      reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const connect = async () => {
    try {
      const { url } = await api<{ url: string }>("/api/gmail/connect", { method: "POST" });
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

  if (!state) return <div className="page" />;
  const s = state.settings;

  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <div>
          <div className="page-title">Settings</div>
          <div className="page-sub">Everything here stays on this computer, in Lookly's data folder.</div>
        </div>
      </div>

      <div className="card">
        <div className="card-body" style={{ padding: "4px 24px" }}>
          <div className="set-row">
            <div>
              <div className="set-title row">
                <Mail size={16} /> Gmail
              </div>
              <div className="set-desc">Read-only. Lookly reads the sender, subject and Gmail's short preview of job emails, never the body, and never sends anything.</div>
            </div>
            <div className="stack">
              {state.gmail ? (
                <div className="row between">
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <Check size={15} style={{ color: "var(--s-offer)" }} />
                      <b style={{ fontWeight: 550 }}>{state.gmail.email}</b>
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
                  <ol className="steps">
                    <li>
                      In Google Cloud Console, create a project, enable the <b>Gmail API</b>, and set the OAuth consent screen to <b>In production</b>. In <i>Testing</i>, Google expires access after 7 days and the daily sync stops. Google shows an "unverified app" warning once; continue past it, it is your own app.
                    </li>
                    <li>
                      Create an OAuth client of type <b>Desktop app</b> and download its JSON. (The one you made for jev works too.)
                    </li>
                    <li>Add the file here, then connect.</li>
                  </ol>
                  <div className="row">
                    <input ref={clientRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && uploadClient(e.target.files[0])} />
                    <button className="btn" onClick={() => clientRef.current?.click()}>
                      <FileUp /> {state.hasClient ? "Replace client file" : "Add client file"}
                    </button>
                    <button className="btn primary" disabled={!state.hasClient} onClick={connect}>
                      Connect Gmail
                    </button>
                    {state.hasClient && <span className="tag good">Client added</span>}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="set-row">
            <div>
              <div className="set-title row">
                <RefreshCw size={16} /> Daily sync
              </div>
              <div className="set-desc">Runs once a day while Lookly is open, and catches up when you open it after a missed day. Each run starts a day before the last one, so nothing falls through.</div>
            </div>
            <div className="stack">
              <div className="row">
                <button className={`switch ${s.autoSync ? "on" : ""}`} role="switch" aria-checked={s.autoSync} aria-label="Daily sync" onClick={() => save({ autoSync: !s.autoSync })} />
                <span>Sync every day at</span>
                <input type="time" className="input" style={{ width: 120 }} value={syncTime} onChange={(e) => setSyncTime(e.target.value)} onBlur={() => syncTime !== s.syncTime && save({ syncTime })} />
              </div>
              <div className="row">
                <span className="muted">The first sync looks back</span>
                <input type="number" className="input num" style={{ width: 80 }} min={1} max={730} value={days} onChange={(e) => setDays(Number(e.target.value))} onBlur={() => days !== s.firstRunDays && save({ firstRunDays: days })} />
                <span className="muted">days</span>
              </div>
              <div className="faint" style={{ fontSize: 12.5 }}>
                Lookly closed all day? Add <span className="code">npm run sync</span> to cron or launchd in the Lookly folder.
              </div>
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
                          {ago(r.started_at)} <span className="faint">· {r.trigger}</span>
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
              <div className="set-title row">
                <Wand2 size={16} /> jev-job-search
              </div>
              <div className="set-desc">The checkout Lookly drives for auto-apply. Lookly runs jev's own commands and reads its files; it never writes them.</div>
            </div>
            <div className="stack">
              <div className="row">
                <input className="input num" value={jevPath} onChange={(e) => setJevPath(e.target.value)} />
                <button className="btn" onClick={() => save({ jevPath }, "Path saved")}>
                  Save
                </button>
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <Status ok={state.jev.found} label="Checkout found" />
                <Status ok={state.jev.profile} label="Profile set up" />
                <Status ok={state.jev.queue} label="Queue exists" />
                <Status ok={state.jev.amend} label="Supports edits (amend)" />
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
