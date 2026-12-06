import { useEffect, useMemo, useState } from "react";
import { Briefcase, Download, ExternalLink, GitMerge, Lock, Mail, Plus, Search, Sheet, Star, Trash2, Unlock, Wand2, X } from "../icons";
import { api, exportBook, useData, type Application, type Employment, type Event, type Stage, type Status } from "../api";
import { ago, EVENT, fmtDate, fmtPay, Monogram, OPEN, Pill, SkelTable, STAGE_LABEL, STAGES, StageTrack, STATUS, STATUS_ORDER, TYPE_LABEL, useLocation, useToast } from "../ui";
import { domainOf, Gem, gemOfStage, gemOfStatus } from "../art";

/** Each way to order the table: the value compared, and whether larger comes first. Rows without the value go last. */
const SORTS: Record<string, { label: string; of: (a: Application) => string | number | null; desc?: boolean }> = {
  company: { label: "Company, A to Z", of: (a) => a.company.toLowerCase() },
  pay: { label: "Highest historical pay", of: (a) => (a.pay ? (a.pay.unit === "hour" ? a.pay.amount * 2080 : a.pay.amount) : null), desc: true },
  recent: { label: "Most recent application", of: (a) => a.applied_at, desc: true },
  oldest: { label: "Oldest application", of: (a) => a.applied_at },
  stage: { label: "Furthest stage", of: (a) => STAGES.indexOf(a.stage), desc: true },
  rejection: { label: "Most recent rejection", of: (a) => a.rejection_at ?? null, desc: true },
  upcoming: { label: "Upcoming interview", of: (a) => (a.interview_at && a.interview_at.slice(0, 10) >= new Date().toISOString().slice(0, 10) ? a.interview_at : null) },
  outstanding: { label: "Longest outstanding", of: (a) => (OPEN.includes(a.status) ? a.applied_at : null) },
  updated: { label: "Last updated", of: (a) => a.last_event ?? a.updated_at ?? a.applied_at, desc: true },
};
const EMPLOYMENT: Employment[] = ["internship", "full_time", "contract", "part_time", "other"];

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
  const [sort, setSort] = useState("company");
  const [type, setType] = useState("");
  const [cycle, setCycle] = useState("");
  const [reached, setReached] = useState<Stage | "">(STAGES.includes(params.get("reached") as Stage) ? (params.get("reached") as Stage) : "");
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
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
      if (OPEN.includes(a.status)) c.active = (c.active ?? 0) + 1;
      for (const s of STAGES.slice(1, STAGES.indexOf(a.stage) + 1)) c[`reached:${s}`] = (c[`reached:${s}`] ?? 0) + 1;
    }
    return c;
  }, [data]);

  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (data ?? []).filter((a) => {
      if (status === "active" ? !OPEN.includes(a.status) : status !== "all" && a.status !== status) return false;
      if (type && (a.kind ?? "unknown") !== type) return false;
      if (cycle && a.cycle !== cycle) return false;
      if (reached && STAGES.indexOf(a.stage) < STAGES.indexOf(reached)) return false;
      if (paid && !a.pay) return false;
      const hay = `${a.company} ${a.role} ${a.job_id ?? ""} ${a.location ?? ""} ${a.recruiter_name ?? ""} ${a.notes ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const by = SORTS[sort] ?? SORTS.company!;
    return list.sort((a, b) => {
      const [x, y] = [by.of(a), by.of(b)];
      if (x === null || y === null) return x === y ? a.company.localeCompare(b.company) : x === null ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : 0) * (by.desc ? -1 : 1) || a.company.localeCompare(b.company);
    });
  }, [data, q, status, sort, type, cycle, reached, paid]);

  const cycles = useMemo(() => [...new Set((data ?? []).map((a) => a.cycle).filter((c): c is string => !!c))].sort().reverse(), [data]);
  const narrowed = !!data && rows.length !== data.length;
  const day = (d: string | null | undefined) => (d ? fmtDate(d) : <span className="faint">—</span>);

  const exportAs = async (format: "xlsx" | "sheets") => {
    setBusy(true);
    try {
      toast(await exportBook(format, narrowed ? rows.map((a) => a.id) : undefined));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setOpen(null);
    if (loc.includes("?")) history.replaceState(null, "", "/applications");
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Applications <span className="count num">{data ? rows.length : ""}</span>
          </h1>
          <div className="page-sub">Filter by how far each one got, sort by pay. Click one to see its emails and change anything.</div>
        </div>
        <div className="page-actions">
          <button className="btn" disabled={busy} onClick={() => exportAs("xlsx")} title={narrowed ? `Exports the ${rows.length} applications shown` : "Exports every application"}>
            <Download />
            Excel{narrowed ? ` (${rows.length})` : ""}
          </button>
          <button className="btn" disabled={busy} onClick={() => exportAs("sheets")} title="Creates a spreadsheet in the Google Drive connected in Settings">
            <Sheet />
            Google Sheets{narrowed ? ` (${rows.length})` : ""}
          </button>
          <a className="btn ghost" href="/api/export.csv" download="lookly-applications.csv">
            CSV
          </a>
          <button className="btn primary" onClick={() => setOpen("new")}>
            <Plus />
            Add application
          </button>
        </div>
      </div>

      <div className="reach-filter">
        <span className="faint">Reached</span>
        <div className="chips">
          <button className={`chip ${reached === "" ? "on" : ""}`} onClick={() => setReached("")}>
            Any stage {data && <span className="num">{counts.all ?? 0}</span>}
          </button>
          {STAGES.slice(1).map((st) => (
            <button key={st} className={`chip ${reached === st ? "on" : ""}`} onClick={() => setReached(reached === st ? "" : st)}>
              <Gem kind={gemOfStage(st)} size={18} />
              {STAGE_LABEL[st]}
              {data && <span className="num">{counts[`reached:${st}`] ?? 0}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="row between wrap" style={{ marginBottom: 16, gap: 12 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="select" style={{ width: 200 }} value={status} onChange={(e) => setStatus(e.target.value as Status | "all" | "active")} aria-label="Status">
            <option value="all">Every status{data ? ` (${counts.all ?? 0})` : ""}</option>
            <option value="active">In motion{data ? ` (${counts.active ?? 0})` : ""}</option>
            {STATUS_ORDER.filter((st) => counts[st]).map((st) => (
              <option key={st} value={st}>
                {STATUS[st].label} ({counts[st]})
              </option>
            ))}
          </select>
          <label className="row" style={{ gap: 8, fontSize: 13.5, cursor: "pointer" }}>
            <button type="button" className={`switch ${paid ? "on" : ""}`} role="switch" aria-checked={paid} aria-label="Only applications with pay on file" onClick={() => setPaid(!paid)} />
            Pay on file
          </label>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="select" style={{ width: 140 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Employment type">
            <option value="">Every type</option>
            {[...EMPLOYMENT, "unknown" as const].map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
          {cycles.length > 1 && (
            <select className="select" style={{ width: 130 }} value={cycle} onChange={(e) => setCycle(e.target.value)} aria-label="Recruiting cycle">
              <option value="">Every cycle</option>
              {cycles.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          <select className="select" style={{ width: 210 }} value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
            {Object.entries(SORTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <div className="search">
            <Search />
            <input id="app-search" className="input" placeholder="Search company, role, job id…   /" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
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
                <SortTh k="company" sort={sort} setSort={setSort}>
                  Company
                </SortTh>
                <th>Role</th>
                <th>Type</th>
                <th>Status</th>
                <SortTh k="stage" sort={sort} setSort={setSort}>
                  Furthest stage
                </SortTh>
                <SortTh k="recent" sort={sort} setSort={setSort}>
                  Applied
                </SortTh>
                <th>Assessment</th>
                <SortTh k="upcoming" sort={sort} setSort={setSort}>
                  Interview
                </SortTh>
                <th>Rejected</th>
                <SortTh k="pay" sort={sort} setSort={setSort}>
                  Historical pay
                </SortTh>
                <th>Recruiter</th>
                <SortTh k="updated" sort={sort} setSort={setSort}>
                  Updated
                </SortTh>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {!data && <SkelTable rows={10} cols={[120, 170, 64, 76, 110, 70, 60, 60, 54, 64, 90, 56, 52]} />}
              {rows.map((a) => {
                const src = SOURCE[a.source];
                return (
                  <tr key={a.id} className={open === a.id ? "sel" : ""} onClick={() => setOpen(a.id)}>
                    <td>
                      <div className="cell-co">
                        <Monogram name={a.company} domain={domainOf(a.recruiter_email, a.url)} />
                        <b>{a.company}</b>
                        {a.starred ? <Star size={13} fill="currentColor" style={{ color: "var(--s-action)" }} aria-label="Starred" /> : null}
                      </div>
                    </td>
                    <td>
                      <div className="cell-role" title={a.role}>
                        {a.role}
                      </div>
                      {(a.job_id || a.location) && (
                        <div className="faint num" style={{ fontSize: 11.5 }}>
                          {[a.job_id, a.location].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="muted" style={{ fontSize: 12.5 }}>
                      {a.kind ? TYPE_LABEL[a.kind] : <span className="faint">—</span>}
                    </td>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <Pill status={a.status} />
                        {a.status_locked ? <Lock size={12} className="faint" aria-label="Set by you" /> : null}
                      </span>
                    </td>
                    <td>
                      <span className="row" style={{ gap: 8 }}>
                        <Gem kind={gemOfStatus(a.status, a.stage)} size={20} title={STAGE_LABEL[a.stage]} />
                        <StageTrack stage={a.stage} status={a.status} />
                      </span>
                    </td>
                    <td className="num muted" style={{ fontSize: 12.5 }}>{day(a.applied_at)}</td>
                    <td className="num muted" style={{ fontSize: 12.5 }}>{day(a.assessment_at)}</td>
                    <td className="num muted" style={{ fontSize: 12.5 }}>{day(a.interview_at)}</td>
                    <td className="num muted" style={{ fontSize: 12.5 }}>{day(a.rejection_at)}</td>
                    <td className="num" style={{ fontSize: 12.5 }} title={a.pay ? `Historical estimate${a.pay.year ? ` for ${a.pay.year}` : ""}, from ${a.pay.source_name ?? "the source on file"}. Not an offer to you.` : "No verified figure on file"}>
                      {a.pay ? (
                        a.pay.source_url ? (
                          <a href={a.pay.source_url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>
                            {fmtPay(a.pay)}
                          </a>
                        ) : (
                          fmtPay(a.pay)
                        )
                      ) : (
                        <span className="faint">Not available</span>
                      )}
                    </td>
                    <td className="muted" style={{ fontSize: 12.5 }}>
                      {a.recruiter_name ?? a.recruiter_email ?? <span className="faint">—</span>}
                    </td>
                    <td className="muted" style={{ fontSize: 12.5 }}>
                      {ago(a.last_event ?? a.updated_at ?? a.applied_at)}
                    </td>
                    <td>
                      {a.last_gmail ? (
                        <a className="tag" href={`https://mail.google.com/mail/u/0/#all/${a.last_gmail}`} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>
                          <Mail />
                          Email
                        </a>
                      ) : (
                        <span className="tag">
                          <src.icon />
                          {src.label}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {open !== null && <Drawer key={open} id={open} all={data ?? []} onClose={close} onSaved={() => void reload()} />}
    </div>
  );
}

/** A column heading that sorts the table by its own value. */
function SortTh({ k, sort, setSort, children }: { k: string; sort: string; setSort: (k: string) => void; children: React.ReactNode }) {
  const on = sort === k;
  return (
    <th className={`sortable ${on ? "on" : ""}`} aria-sort={on ? (SORTS[k]?.desc ? "descending" : "ascending") : undefined} onClick={() => setSort(on ? "company" : k)} title={on ? "Sorted. Click to sort by company" : `Sort: ${SORTS[k]?.label}`}>
      {children}
      {on ? (SORTS[k]?.desc ? " ↓" : " ↑") : ""}
    </th>
  );
}

type Full = Application & { timeline: Event[] };

function Drawer({ id, all, onClose, onSaved }: { id: number | "new"; all: Application[]; onClose: () => void; onSaved: () => void }) {
  const [mergeFrom, setMergeFrom] = useState("");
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
  const fields = ["company", "role", "job_id", "location", "url", "status", "stage", "applied_at", "notes", "pay_hourly", "employment_type", "recruiter_name", "recruiter_email", "offer_comp"] as const;
  const merge = async () => {
    const other = all.find((a) => a.id === Number(mergeFrom));
    if (!app || !other || !confirm(`Merge ${other.company} · ${other.role} into this application? Its emails and notes move here and it is removed.`)) return;
    await act(`/api/applications/${app.id}/merge`, { from: other.id });
    setMergeFrom("");
    toast("Merged");
  };
  const others = app ? all.filter((a) => a.id !== app.id).sort((x, y) => Number(y.company.toLowerCase() === app.company.toLowerCase()) - Number(x.company.toLowerCase() === app.company.toLowerCase()) || x.company.localeCompare(y.company)) : [];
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
          {id !== "new" && app ? <Monogram name={app.company} domain={domainOf(app.recruiter_email, app.url)} size={44} /> : null}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--display)", fontWeight: 400, fontSize: 24, letterSpacing: "-0.02em", lineHeight: 1.15 }}>{id === "new" ? "New application" : app?.company}</div>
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
              <div className="field">
                <label htmlFor="f-type">Employment type</label>
                <select id="f-type" className="select" value={form.employment_type ?? ""} onChange={(e) => set("employment_type", (e.target.value || null) as Employment | null)}>
                  <option value="">Not stated</option>
                  {EMPLOYMENT.map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="f-offer">Pay offered to you</label>
                <input id="f-offer" className="input" value={form.offer_comp ?? ""} placeholder="As the offer states it" onChange={(e) => set("offer_comp", e.target.value || null)} />
              </div>
              <div className="field">
                <label htmlFor="f-rec">Recruiter</label>
                <input id="f-rec" className="input" value={form.recruiter_name ?? ""} onChange={(e) => set("recruiter_name", e.target.value || null)} />
              </div>
              <div className="field">
                <label htmlFor="f-rece">Recruiter email</label>
                <input id="f-rece" className="input" value={form.recruiter_email ?? ""} onChange={(e) => set("recruiter_email", e.target.value || null)} />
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
            {app && (
              <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>
                What you type here stays: later emails only fill fields that are still empty. Historical pay for this role: <b>{fmtPay(all.find((a) => a.id === app.id)?.pay)}</b> (an estimate, not an offer).
              </div>
            )}
          </div>

          {app && (
            <div>
              <div className="section-title">Timeline</div>
              <div className="row" style={{ marginBottom: 16 }}>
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
                        {(e.occurs_at || e.round || e.platform) && <div className="tl-subject">{[e.round, e.platform, e.occurs_at && `on ${fmtDate(e.occurs_at, { month: "short", day: "numeric", year: "numeric" })}`].filter(Boolean).join(" · ")}</div>}
                        {e.detail && <div className="tl-subject">{e.detail}</div>}
                        {e.evidence && <div className="tl-subject faint">Evidence: “{e.evidence}”{typeof e.confidence === "number" ? ` (${Math.round(e.confidence * 100)}% sure)` : ""}</div>}
                      </div>
                    </div>
                  );
                })}
                {!app.timeline.length && <div className="faint">No events yet.</div>}
              </div>
            </div>
          )}

          {app && others.length > 0 && (
            <div>
              <div className="section-title">Merge a duplicate</div>
              <div className="row">
                <select className="select" value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)} aria-label="Application to merge into this one">
                  <option value="">Choose the duplicate…</option>
                  {others.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.company} · {a.role}
                      {a.job_id ? ` (${a.job_id})` : ""}
                    </option>
                  ))}
                </select>
                <button className="btn" disabled={!mergeFrom} onClick={merge}>
                  <GitMerge /> Merge
                </button>
              </div>
              <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
                The duplicate's emails and notes move here, and later mail for its title or job id comes here too.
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

