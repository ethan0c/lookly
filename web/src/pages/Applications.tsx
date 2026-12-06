import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Briefcase, Download, ExternalLink, Lock, Mail, Plus, Search, Star, Trash2, Unlock, Wand2, X } from "lucide-react";
import { api, useData, type Application, type Event, type Stage, type Status } from "../api";
import { ago, EVENT, fmtDate, Monogram, Pill, StageTrack, STAGES, STAGE_LABEL, STATUS, STATUS_ORDER, useLocation, useToast } from "../ui";

type SortKey = "company" | "applied_at" | "updated" | "status";

const SOURCE: Record<Application["source"], { label: string; icon: typeof Mail }> = {
  email: { label: "Gmail", icon: Mail },
  jev: { label: "jev", icon: Wand2 },
  manual: { label: "You", icon: Plus },
  import: { label: "Import", icon: Download },
};

export function Applications() {
  const loc = useLocation();
  const params = new URLSearchParams(loc.split("?")[1] ?? "");
  const { data, reload } = useData<Application[]>("/api/applications");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status | "all" | "active">((params.get("status") as Status) ?? "all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "updated", dir: -1 });
  const [open, setOpen] = useState<number | "new" | null>(params.get("new") ? "new" : params.get("open") ? Number(params.get("open")) : null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        document.getElementById("app-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: data?.length ?? 0, active: 0 };
    for (const a of data ?? []) {
      c[a.status] = (c[a.status] ?? 0) + 1;
      if (["applied", "action", "assessment", "interview"].includes(a.status)) c.active = (c.active ?? 0) + 1;
    }
    return c;
  }, [data]);

  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (data ?? []).filter((a) => {
      if (status === "active" ? !["applied", "action", "assessment", "interview"].includes(a.status) : status !== "all" && a.status !== status) return false;
      const hay = `${a.company} ${a.role} ${a.job_id ?? ""} ${a.notes ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const val = (a: Application) => (sort.key === "company" ? a.company.toLowerCase() : sort.key === "applied_at" ? (a.applied_at ?? "") : sort.key === "status" ? String(STATUS_ORDER.indexOf(a.status)) : (a.last_event ?? a.updated_at ?? a.applied_at ?? ""));
    return list.sort((a, b) => (b.starred - a.starred) || (val(a) < val(b) ? -sort.dir : val(a) > val(b) ? sort.dir : 0));
  }, [data, q, status, sort]);

  const th = (key: SortKey, label: string) => (
    <th className="sortable" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "company" ? 1 : -1 }))} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <span className="row" style={{ gap: 4 }}>
        {label}
        {sort.key === key && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </span>
    </th>
  );

  const close = () => {
    setOpen(null);
    if (loc.includes("?")) history.replaceState(null, "", "/applications");
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Applications</div>
          <div className="page-sub">Every application on record. Click one to see its emails and change anything.</div>
        </div>
        <div className="page-actions">
          <a className="btn" href="/api/export.csv" download="lookly-applications.csv">
            <Download />
            Export CSV
          </a>
          <button className="btn primary" onClick={() => setOpen("new")}>
            <Plus />
            Add application
          </button>
        </div>
      </div>

      <div className="row between wrap" style={{ marginBottom: 12, gap: 12 }}>
        <div className="chips">
          {(["all", "active", ...STATUS_ORDER] as const).map((s) =>
            s === "all" || s === "active" || counts[s] ? (
              <button key={s} className={`chip ${status === s ? "on" : ""}`} onClick={() => setStatus(s)}>
                {s !== "all" && s !== "active" && <i style={{ width: 7, height: 7, borderRadius: 99, background: STATUS[s].color }} />}
                {s === "all" ? "All" : s === "active" ? "In motion" : STATUS[s].label}
                <span className="num">{counts[s] ?? 0}</span>
              </button>
            ) : null,
          )}
        </div>
        <div className="search">
          <Search />
          <input id="app-search" className="input" placeholder="Search company, role, job id…   /" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div className="card table-wrap">
        {data && rows.length === 0 ? (
          <div className="empty">
            <Briefcase />
            <h3>{data.length ? "Nothing matches" : "No applications yet"}</h3>
            <div>{data.length ? "Try another filter or search." : "Connect Gmail and sync, import your tracker in Settings, or add one by hand."}</div>
          </div>
        ) : (
          <table className="t">
            <thead>
              <tr>
                {th("company", "Company")}
                <th>Role</th>
                {th("status", "Status")}
                <th>Stage</th>
                {th("applied_at", "Applied")}
                {th("updated", "Last update")}
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const src = SOURCE[a.source];
                return (
                  <tr key={a.id} className={open === a.id ? "sel" : ""} onClick={() => setOpen(a.id)}>
                    <td>
                      <div className="cell-co">
                        <Monogram name={a.company} />
                        <b>{a.company}</b>
                        {a.starred ? <Star size={13} fill="currentColor" style={{ color: "var(--s-action)" }} aria-label="Starred" /> : null}
                      </div>
                    </td>
                    <td>
                      <div className="cell-role" title={a.role}>
                        {a.role}
                      </div>
                    </td>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <Pill status={a.status} />
                        {a.status_locked ? <Lock size={12} className="faint" aria-label="Set by you" /> : null}
                      </span>
                    </td>
                    <td>
                      <StageTrack stage={a.stage} status={a.status} />
                    </td>
                    <td className="num muted" style={{ fontSize: 12.5 }}>
                      {a.applied_at ? fmtDate(a.applied_at) : <span className="faint">—</span>}
                    </td>
                    <td className="muted" style={{ fontSize: 12.5 }}>
                      {ago(a.last_event ?? a.updated_at ?? a.applied_at)}
                    </td>
                    <td>
                      <span className="tag">
                        <src.icon />
                        {src.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {open !== null && <Drawer id={open} onClose={close} onSaved={() => void reload()} />}
    </div>
  );
}

type Full = Application & { timeline: Event[] };

function Drawer({ id, onClose, onSaved }: { id: number | "new"; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [app, setApp] = useState<Full | null>(null);
  const [form, setForm] = useState<Partial<Application>>(id === "new" ? { company: "", role: "", status: "applied", stage: "application", applied_at: new Date().toISOString().slice(0, 10) } : {});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === "new") return;
    api<Full>(`/api/applications/${id}`)
      .then((a) => {
        setApp(a);
        setForm(a);
      })
      .catch((e: Error) => toast(e.message, true));
  }, [id, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof Application>(k: K, v: Application[K]) => setForm((f) => ({ ...f, [k]: v }));
  const fields = ["company", "role", "job_id", "location", "url", "status", "stage", "applied_at", "notes", "pay_hourly"] as const;
  const dirty = id === "new" || fields.some((k) => (form[k] ?? null) !== (app?.[k] ?? null));

  const save = async () => {
    setBusy(true);
    try {
      const body = Object.fromEntries(fields.filter((k) => id === "new" || (form[k] ?? null) !== (app?.[k] ?? null)).map((k) => [k, form[k] === "" ? null : (form[k] ?? null)]));
      const out = id === "new" ? await api<Full>("/api/applications", { method: "POST", body }) : await api<Full>(`/api/applications/${id}`, { method: "PATCH", body });
      setApp(out);
      setForm(out);
      onSaved();
      toast(id === "new" ? "Application added" : "Saved");
      if (id === "new") onClose();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const act = async (path: string, body?: unknown, method = "POST") => {
    try {
      const out = await api<Full>(path, { method, body });
      setApp(out);
      setForm(out);
      onSaved();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const remove = async () => {
    if (!app || !confirm(`Delete ${app.company} · ${app.role}? Its timeline goes with it.`)) return;
    await api(`/api/applications/${app.id}`, { method: "DELETE" });
    onSaved();
    onClose();
    toast("Deleted");
  };

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Application">
        <div className="drawer-head">
          {id !== "new" && app ? <Monogram name={app.company} /> : null}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 16, letterSpacing: "-0.02em" }}>{id === "new" ? "New application" : app?.company}</div>
            <div className="muted" style={{ fontSize: 13 }}>
              {id === "new" ? "Something you applied to that is not in your email" : app?.role}
            </div>
            {app && (
              <div className="row" style={{ marginTop: 8, gap: 6 }}>
                <Pill status={app.status} />
                <StageTrack stage={app.stage} status={app.status} />
                {app.url && (
                  <a className="btn sm ghost" href={app.url} target="_blank" rel="noreferrer noopener">
                    Posting <ExternalLink />
                  </a>
                )}
              </div>
            )}
          </div>
          {app && (
            <button className={`btn sm icon ${app.starred ? "" : "ghost"}`} aria-label={app.starred ? "Unstar" : "Star"} onClick={() => act(`/api/applications/${app.id}`, { starred: app.starred ? 0 : 1 }, "PATCH")}>
              <Star fill={app.starred ? "currentColor" : "none"} style={{ color: app.starred ? "var(--s-action)" : undefined }} />
            </button>
          )}
          <button className="btn sm icon ghost" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>

        <div className="drawer-body">
          <div>
            <div className="section-title">Details</div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="f-co">Company</label>
                <input id="f-co" className="input" value={form.company ?? ""} onChange={(e) => set("company", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="f-date">Applied on</label>
                <input id="f-date" type="date" className="input" value={form.applied_at ?? ""} onChange={(e) => set("applied_at", e.target.value || null)} />
              </div>
              <div className="field wide">
                <label htmlFor="f-role">Role</label>
                <input id="f-role" className="input" value={form.role ?? ""} onChange={(e) => set("role", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="f-status">
                  Status{" "}
                  {app?.status_locked ? (
                    <button className="btn sm ghost" style={{ height: 18, padding: "0 4px", fontSize: 11 }} title="Let email move the status again" onClick={() => act(`/api/applications/${app.id}/unlock`)}>
                      <Unlock size={11} /> set by you · let email decide
                    </button>
                  ) : null}
                </label>
                <select id="f-status" className="select" value={form.status} onChange={(e) => set("status", e.target.value as Status)}>
                  {STATUS_ORDER.map((s) => (
                    <option key={s} value={s}>
                      {STATUS[s].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="f-stage">Furthest stage</label>
                <select id="f-stage" className="select" value={form.stage} onChange={(e) => set("stage", e.target.value as Stage)}>
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {STAGE_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="f-job">Job ID</label>
                <input id="f-job" className="input num" value={form.job_id ?? ""} onChange={(e) => set("job_id", e.target.value || null)} />
              </div>
              <div className="field">
                <label htmlFor="f-loc">Location</label>
                <input id="f-loc" className="input" value={form.location ?? ""} onChange={(e) => set("location", e.target.value || null)} />
              </div>
              <div className="field wide">
                <label htmlFor="f-url">Posting link</label>
                <input id="f-url" className="input" value={form.url ?? ""} placeholder="https://" onChange={(e) => set("url", e.target.value || null)} />
              </div>
              <div className="field wide">
                <label htmlFor="f-notes">Notes</label>
                <textarea id="f-notes" className="textarea" value={form.notes ?? ""} placeholder="Recruiter name, referral, what to prepare…" onChange={(e) => set("notes", e.target.value || null)} />
              </div>
            </div>
            {form.status !== app?.status && id !== "new" && <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>Changing the status by hand locks it: later emails are still added to the timeline but no longer move the status.</div>}
          </div>

          {app && (
            <div>
              <div className="section-title">Timeline</div>
              <div className="row" style={{ marginBottom: 14 }}>
                <input className="input" placeholder="Add a note to the timeline" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && note.trim() && act(`/api/applications/${app.id}/note`, { text: note.trim() }).then(() => setNote(""))} />
                <button className="btn" disabled={!note.trim()} onClick={() => act(`/api/applications/${app.id}/note`, { text: note.trim() }).then(() => setNote(""))}>
                  Add
                </button>
              </div>
              <div className="tl">
                {app.timeline.map((e) => {
                  const ev = EVENT[e.kind] ?? EVENT.mail!;
                  return (
                    <div key={e.id} className="tl-item">
                      <span className="tl-dot" style={{ ["--c" as string]: ev.color }}>
                        <ev.icon />
                      </span>
                      <div>
                        <div className="tl-title">
                          {ev.label}
                          <span className="tl-meta num">{fmtDate(e.at, { month: "short", day: "numeric", year: "numeric" })}</span>
                          {e.gmail_id && (
                            <a className="tl-meta" href={`https://mail.google.com/mail/u/0/#all/${e.gmail_id}`} target="_blank" rel="noreferrer noopener" style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>
                              open email
                            </a>
                          )}
                        </div>
                        {e.subject && <div className="tl-subject">“{e.subject}”</div>}
                        {e.detail && <div className="tl-subject">{e.detail}</div>}
                      </div>
                    </div>
                  );
                })}
                {!app.timeline.length && <div className="faint">No events yet.</div>}
              </div>
            </div>
          )}
        </div>

        <div className="drawer-foot">
          {app ? (
            <button className="btn ghost danger" onClick={remove}>
              <Trash2 /> Delete
            </button>
          ) : (
            <span />
          )}
          <div className="row">
            <button className="btn" onClick={onClose}>
              {dirty && app ? "Discard" : "Close"}
            </button>
            <button className="btn primary" disabled={!dirty || busy || !form.company?.trim() || !form.role?.trim()} onClick={save}>
              {id === "new" ? "Add application" : "Save changes"}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

