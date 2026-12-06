import { useRef, useState } from "react";
import { ExternalLink, Plus, Search, Trash2 } from "../icons";
import { api, useData, type CompData, type Compensation, type Employment } from "../api";
import { fmtDate, SkelTable, TYPE_LABEL, useToast } from "../ui";

const usd = (n: number | null, c = "USD") => (n === null ? <span className="faint">—</span> : `${c === "USD" ? "$" : `${c} `}${Math.round(n * 100) / 100 >= 1000 ? Math.round(n).toLocaleString() : Math.round(n * 100) / 100}`);
const TYPES: Employment[] = ["internship", "full_time", "contract"];

/**
 * The headline figure of a row. When it is old, undated or thinly sourced, the projection for the
 * coming summer is shown in the accent colour, with the figure on file beneath it.
 */
function Headline({ c, value }: { c: Compensation; value: number | null }) {
  const p = c.projected;
  if (!p || value === null) return <b>{usd(value, c.currency)}</b>;
  return (
    <span className="stack" style={{ gap: 2, alignItems: "flex-end" }} title={`Projected for ${p.year}. ${p.why}`}>
      <span className="pay-projected">
        ≈ {usd(p.amount, c.currency)}
        <span className="pay-tag">projected {p.year}</span>
      </span>
      {p.amount !== value && <span className="faint" style={{ fontSize: 11.5 }}>{usd(value, c.currency)} on file</span>}
    </span>
  );
}
const BLANK = { company: "", role: "", employment_type: "internship" as Employment, hourly: "", base: "", stock: "", bonus: "", total: "", year: "", location: "", source_url: "", source_name: "", confidence: "medium" };

/**
 * Historical pay by company. Internships (hourly), full-time roles (yearly) and contract roles are kept
 * in separate tables and never ranked against each other. Every figure is an estimate of what the
 * employer has paid, with its source; an offer made to you lives on the application itself.
 */
export function PayPage() {
  const { data, reload } = useData<CompData>("/api/compensation");
  const toast = useToast();
  const [form, setForm] = useState(BLANK);
  const [adding, setAdding] = useState(false);
  // The companies being searched right now; several at once while researching them all.
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const busy = working.size > 0 ? [...working][0]! : null;
  const searching = (key: string) => working.has(key);
  const mark = (key: string, on: boolean) =>
    setWorking((w) => {
      const next = new Set(w);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const set = (k: keyof typeof BLANK, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const num = (s: string) => (s.trim() && Number.isFinite(Number(s)) ? Number(s) : null);

  const save = async () => {
    try {
      await api("/api/compensation", {
        method: "POST",
        body: { company: form.company, role: form.role || null, employment_type: form.employment_type, hourly: num(form.hourly), base: num(form.base), stock: num(form.stock), bonus: num(form.bonus), total: num(form.total), year: num(form.year), location: form.location || null, source_url: form.source_url || null, source_name: form.source_name || null, confidence: form.confidence },
      });
      toast("Saved");
      setForm(BLANK);
      setAdding(false);
      void reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const research = async (company: string, role: string, type: Employment) => {
    mark(`${company}|${type}`, true);
    try {
      const r = await api<{ found: boolean }>("/api/compensation/research", { method: "POST", body: { company, role, type } });
      toast(r.found ? `Found a sourced figure for ${company}` : `No figure with a source was found for ${company}. It stays "Not available".`, !r.found);
      void reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      mark(`${company}|${type}`, false);
    }
  };

  // Every company with no figure, four at a time. It can be stopped; what was found so far is kept.
  const [all, setAll] = useState<{ done: number; of: number; found: number } | null>(null);
  const stopAll = useRef(false);
  const researchAll = async (list: { company: string; role: string; type: Employment }[]) => {
    if (!confirm(`Search the web for pay at ${list.length} compan${list.length === 1 ? "y" : "ies"}? Levels.fyi and the wider web are searched together, four companies at a time. Each search uses the AI reader, so this costs a little per company.`)) return;
    stopAll.current = false;
    let found = 0;
    let done = 0;
    let failed = 0;
    let next = 0;
    setAll({ done: 0, of: list.length, found });
    const lane = async () => {
      while (next < list.length && !stopAll.current) {
        const m = list[next++]!;
        const key = `${m.company}|${m.type}`;
        mark(key, true);
        try {
          const r = await api<{ found: boolean }>("/api/compensation/research", { method: "POST", body: { company: m.company, role: m.role, type: m.type } });
          failed = 0;
          if (r.found) {
            found++;
            void reload();
          }
        } catch {
          // Several failures in a row is the service, not the companies: stop instead of failing down the whole list.
          if (++failed >= 4 && !stopAll.current) {
            stopAll.current = true;
            toast("The research keeps failing, so it stopped. Try again later.", true);
          }
        } finally {
          mark(key, false);
          setAll({ done: ++done, of: list.length, found });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, lane));
    setAll(null);
    toast(`${found} of ${list.length} compan${list.length === 1 ? "y" : "ies"} now have a sourced figure${stopAll.current ? " (stopped early)" : ""}. The rest stay "Not available".`);
    void reload();
  };

  const remove = async (c: Compensation) => {
    if (!confirm(`Remove this ${c.company} figure?`)) return;
    await api(`/api/compensation/${c.id}`, { method: "DELETE" });
    void reload();
  };

  const missing = (data?.applied ?? []).filter((a) => !a.has && TYPES.includes(a.type));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Pay</div>
          <div className="page-sub">What the companies you applied to have historically paid. Estimates with their sources, never an offer made to you.</div>
        </div>
        <div className="page-actions">
          <button className="btn primary" onClick={() => setAdding(!adding)}>
            <Plus /> Add a figure
          </button>
        </div>
      </div>

      {adding && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-body">
            <div className="form-grid">
              <Field label="Company" value={form.company} on={(v) => set("company", v)} />
              <div className="field">
                <label htmlFor="p-type">Kind of role</label>
                <select id="p-type" className="select" value={form.employment_type} onChange={(e) => set("employment_type", e.target.value)}>
                  {TYPES.map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
              </div>
              <Field label="Role or level" value={form.role} on={(v) => set("role", v)} />
              <Field label="Year the figure describes" value={form.year} on={(v) => set("year", v)} />
              {form.employment_type === "full_time" ? (
                <>
                  <Field label="Base salary per year" value={form.base} on={(v) => set("base", v)} />
                  <Field label="Stock per year" value={form.stock} on={(v) => set("stock", v)} />
                  <Field label="Bonus per year" value={form.bonus} on={(v) => set("bonus", v)} />
                  <Field label="Total per year" value={form.total} on={(v) => set("total", v)} />
                </>
              ) : (
                <Field label="Hourly pay" value={form.hourly} on={(v) => set("hourly", v)} />
              )}
              <Field label="Location" value={form.location} on={(v) => set("location", v)} />
              <Field label="Source name" value={form.source_name} on={(v) => set("source_name", v)} hint="Levels.fyi, the job posting…" />
              <div className="field wide">
                <label htmlFor="p-url">Source link</label>
                <input id="p-url" className="input" placeholder="https://" value={form.source_url} onChange={(e) => set("source_url", e.target.value)} />
              </div>
            </div>
            <div className="row" style={{ marginTop: 12, justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setAdding(false)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!form.company.trim()} onClick={save}>
                Save figure
              </button>
            </div>
          </div>
        </div>
      )}

      {TYPES.map((type) => {
        const rows = (data?.rows ?? []).filter((r) => r.employment_type === type).sort((x, y) => (type === "full_time" ? (y.total ?? y.base ?? 0) - (x.total ?? x.base ?? 0) : (y.hourly ?? 0) - (x.hourly ?? 0)));
        if (type === "contract" && !rows.length) return null;
        return (
          <div key={type} className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <div>
                <div className="card-title">{type === "internship" ? "Internships, by hourly pay" : type === "full_time" ? "Full-time roles, by yearly total" : "Contract roles, by hourly pay"}</div>
                <div className="card-sub">Highest first</div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="t" style={{ fontSize: 13 }}>
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Role or level</th>
                    {type === "full_time" ? (
                      <>
                        <th>Base</th>
                        <th>Stock</th>
                        <th>Bonus</th>
                        <th>Total</th>
                      </>
                    ) : (
                      <th>Hourly</th>
                    )}
                    <th>Year</th>
                    <th>Location</th>
                    <th>Source</th>
                    <th>Confidence</th>
                    <th>Retrieved</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {!data && <SkelTable rows={4} cols={type === "full_time" ? [120, 130, 60, 60, 60, 64, 36, 80, 90, 60, 60, 20] : [120, 130, 56, 36, 80, 90, 60, 60, 20]} />}
                  {rows.map((c) => (
                    <tr key={c.id} style={{ cursor: "default" }}>
                      <td>
                        <b>{c.company}</b>
                      </td>
                      <td className="muted">{[c.role, c.level].filter(Boolean).join(" · ") || <span className="faint">—</span>}</td>
                      {type === "full_time" ? (
                        <>
                          <td className="num">{usd(c.base, c.currency)}</td>
                          <td className="num">{usd(c.stock, c.currency)}</td>
                          <td className="num">{usd(c.bonus, c.currency)}</td>
                          <td className="num">
                            <Headline c={c} value={c.total ?? c.base} />
                          </td>
                        </>
                      ) : (
                        <td className="num">
                          <Headline c={c} value={c.hourly} />
                        </td>
                      )}
                      <td className="num muted">{c.year ?? <span className="faint">—</span>}</td>
                      <td className="muted">{c.location ?? <span className="faint">—</span>}</td>
                      <td>
                        {c.source_url ? (
                          <a href={c.source_url} target="_blank" rel="noreferrer noopener" className="row" style={{ gap: 4, textDecoration: "underline", textUnderlineOffset: 3 }}>
                            {c.source_name ?? "Source"} <ExternalLink size={12} />
                          </a>
                        ) : (
                          (c.source_name ?? <span className="faint">No source given</span>)
                        )}
                      </td>
                      <td>
                        <span className="tag">
                          {c.confidence}
                          {c.origin === "research" ? " · AI research" : c.origin === "manual" ? " · entered by you" : ""}
                        </span>
                      </td>
                      <td className="num muted">{fmtDate(c.retrieved_at)}</td>
                      <td>
                        <button className="btn sm icon ghost" aria-label={`Remove ${c.company}`} onClick={() => remove(c)}>
                          <Trash2 />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {data && !rows.length && (
                    <tr style={{ cursor: "default" }}>
                      <td colSpan={12} className="faint">
                        No figures yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">Not available yet</div>
            <div className="card-sub">
              {data?.ai
                ? "Companies you applied to with no sourced figure. Research tries Levels.fyi first, then the wider web, and keeps a figure only when it comes with a link to the page it is from."
                : "Companies you applied to with no sourced figure. Add one by hand, or set ANTHROPIC_API_KEY to research them."}
            </div>
          </div>
          {data?.ai && missing.length > 0 && (
            <div className="row">
              {all && (
                <span className="faint num" style={{ fontSize: 12.5 }}>
                  {all.done} of {all.of} searched · {all.found} found
                </span>
              )}
              {all ? (
                <button className="btn" onClick={() => (stopAll.current = true)}>
                  Stop
                </button>
              ) : (
                <button className="btn primary" disabled={busy !== null} onClick={() => researchAll(missing)}>
                  <Search /> Research all {missing.length}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table className="t" style={{ fontSize: 13 }}>
            <tbody>
              {!data && <SkelTable rows={4} cols={[110, 160, 70, 140]} />}
              {missing.map((m) => (
                <tr key={`${m.company}|${m.type}`} style={{ cursor: "default" }}>
                  <td>
                    <b>{m.company}</b>
                  </td>
                  <td className="muted">{m.role}</td>
                  <td className="muted">{TYPE_LABEL[m.type]}</td>
                  <td>
                    <span className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                      <button className="btn sm ghost" onClick={() => (setForm({ ...BLANK, company: m.company, role: m.role, employment_type: m.type }), setAdding(true), window.scrollTo({ top: 0 }))}>
                        Enter
                      </button>
                      {data?.ai && (
                        <button className="btn sm" disabled={busy !== null} onClick={() => research(m.company, m.role, m.type)}>
                          <Search className={searching(`${m.company}|${m.type}`) ? "spin" : ""} /> {searching(`${m.company}|${m.type}`) ? "Searching" : "Research"}
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
              {data && !missing.length && (
                <tr style={{ cursor: "default" }}>
                  <td className="faint">Every company you applied to has a figure, or you have no applications yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value, on, hint }: { label: string; value: string; on: (v: string) => void; hint?: string }) {
  const id = `p-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" value={value} placeholder={hint} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
