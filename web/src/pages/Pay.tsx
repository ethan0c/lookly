import { useRef, useState } from "react";
import { ExternalLink, Plus, Search, Star, Trash2 } from "../icons";
import { api, useData, type CompData, type Compensation, type Employment, type Housing, type Offer } from "../api";
import { fmtDate, fmtGap, keepTitle, SkelTable, TYPE_LABEL, useToast } from "../ui";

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
/**
 * What a figure leaves after rent and everyday spending where the job is, perks counted. Green, with
 * the gap, when it beats the person's best offer of the same kind.
 */
function Kept({ c }: { c: Compensation }) {
  const k = c.keep;
  if (!k) return <span className="faint">—</span>;
  const better = (c.vs ?? 0) > 0;
  const text = k.unit === "hour" ? `$${k.amount.toFixed(2)}` : `$${Math.round(k.amount / 1000)}k`;
  return (
    <span className="keep" title={keepTitle(k, c.vs)}>
      <span className={better ? "pay-better" : c.offer ? "" : "muted"}>
        {text}
        {k.unit === "hour" ? "/hr" : "/yr"}
      </span>
      <small className={better ? "pay-better" : "faint"}>{c.vs === null ? (k.known ? k.place : "US average") : `${fmtGap(c.vs, k.unit)} vs offer`}</small>
    </span>
  );
}

/** Perks on file, in a few words each. */
function Perks({ c }: { c: Compensation }) {
  const list = [
    c.housing === "provided" && "Housing provided",
    c.housing === "home" && "Living at home",
    c.housing === "stipend" && c.housing_value && `$${Math.round(c.housing_value).toLocaleString()} housing`,
    c.housing === "none" && "No housing",
    c.signing && `$${Math.round(c.signing).toLocaleString()} signing`,
    c.perks,
  ].filter(Boolean) as string[];
  if (!list.length) return <span className="faint">Not known</span>;
  return (
    <span>
      {list.map((p) => (
        <span key={p} className="perk" title={p}>
          {p.length > 28 ? `${p.slice(0, 27)}…` : p}
        </span>
      ))}
    </span>
  );
}

/** The offer everything is measured against, or how to set one. */
function OfferStrip({ offers }: { offers: Partial<Record<Employment, Offer>> | undefined }) {
  const list = Object.entries(offers ?? {}) as [Employment, Offer][];
  if (!list.length)
    return (
      <div className="offer-strip none">
        Add an offer made to you in Settings (or star a figure here) to see, in green, every figure that would leave you more once rent, everyday costs and perks in each city are counted.
      </div>
    );
  return (
    <div className="offer-strip">
      {list.map(([type, o]) => (
        <span key={type} title={keepTitle(o.keep, null)}>
          Your {TYPE_LABEL[type].toLowerCase()} offer: <b>{o.company}</b>, {o.keep.unit === "hour" ? `$${o.amount}/hr` : `$${Math.round(o.amount / 1000)}k/yr`}, leaves about{" "}
          <b>{o.keep.unit === "hour" ? `$${o.keep.amount.toFixed(2)}/hr` : `$${Math.round(o.keep.amount / 1000)}k/yr`}</b> after living in {o.keep.place}.
        </span>
      ))}
      <span>Green figures would leave you more.</span>
    </div>
  );
}

const BLANK = { company: "", role: "", employment_type: "internship" as Employment, hourly: "", base: "", stock: "", bonus: "", total: "", year: "", location: "", source_url: "", source_name: "", confidence: "medium", offer: false, housing: "" as Housing | "", housing_value: "", signing: "", perks: "" };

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
  const set = (k: keyof typeof BLANK, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  // Highest pay first, or most left after living costs.
  const [order, setOrder] = useState<"pay" | "keep">("pay");
  const num = (s: string) => (s.trim() && Number.isFinite(Number(s)) ? Number(s) : null);

  const save = async () => {
    try {
      await api("/api/compensation", {
        method: "POST",
        body: { company: form.company, role: form.role || null, employment_type: form.employment_type, hourly: num(form.hourly), base: num(form.base), stock: num(form.stock), bonus: num(form.bonus), total: num(form.total), year: num(form.year), location: form.location || null, source_url: form.source_url || null, source_name: form.source_name || null, confidence: form.offer ? "high" : form.confidence, offer: form.offer, housing: form.housing || null, housing_value: form.housing === "stipend" ? num(form.housing_value) : null, signing: num(form.signing), perks: form.perks || null },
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

  const markOffer = async (c: Compensation) => {
    try {
      await api(`/api/compensation/${c.id}`, { method: "PATCH", body: { offer: !c.offer } });
      void reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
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
          <div className="page-sub">What the companies you applied to have historically paid, with their sources, and what each would leave you after rent and everyday costs in its city.</div>
        </div>
        <div className="page-actions">
          <div className="seg" role="group" aria-label="Order">
            <button className={order === "pay" ? "on" : ""} onClick={() => setOrder("pay")}>
              By pay
            </button>
            <button className={order === "keep" ? "on" : ""} onClick={() => setOrder("keep")}>
              By what you keep
            </button>
          </div>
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
              <Field label="Location" value={form.location} on={(v) => set("location", v)} hint="City, ST: used for living costs" />
              <div className="field">
                <label htmlFor="p-housing">Housing</label>
                <select id="p-housing" className="select" value={form.housing} onChange={(e) => set("housing", e.target.value)}>
                  <option value="">Not known</option>
                  <option value="provided">Provided by the company</option>
                  <option value="stipend">A housing stipend</option>
                  <option value="none">None: you pay rent</option>
                  <option value="home">You would live at home</option>
                </select>
              </div>
              {form.housing === "stipend" && <Field label="Stipend for the whole summer" value={form.housing_value} on={(v) => set("housing_value", v)} />}
              <Field label="Signing or relocation bonus" value={form.signing} on={(v) => set("signing", v)} />
              <Field label="Other perks" value={form.perks} on={(v) => set("perks", v)} hint="Meals, transit, return offer…" />
              <Field label="Source name" value={form.source_name} on={(v) => set("source_name", v)} hint="Levels.fyi, the job posting…" />
              <div className="field wide">
                <label htmlFor="p-url">Source link</label>
                <input id="p-url" className="input" placeholder="https://" value={form.source_url} onChange={(e) => set("source_url", e.target.value)} />
              </div>
            </div>
            <div className="row" style={{ marginTop: 12, justifyContent: "flex-end" }}>
              <label className="row" style={{ gap: 8, marginRight: "auto", fontSize: 13.5, cursor: "pointer" }}>
                <input type="checkbox" className="check" checked={form.offer} onChange={(e) => set("offer", e.target.checked)} />
                This is an offer made to me
              </label>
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

      {data && <OfferStrip offers={data.offers} />}

      {TYPES.map((type) => {
        const pay = (c: Compensation) => (type === "full_time" ? (c.total ?? c.base ?? 0) : (c.hourly ?? 0));
        const rows = (data?.rows ?? []).filter((r) => r.employment_type === type).sort((x, y) => (order === "keep" ? (y.keep?.amount ?? -Infinity) - (x.keep?.amount ?? -Infinity) : pay(y) - pay(x)));
        if (type === "contract" && !rows.length) return null;
        return (
          <div key={type} className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <div>
                <div className="card-title">{type === "internship" ? "Internships, by hourly pay" : type === "full_time" ? "Full-time roles, by yearly total" : "Contract roles, by hourly pay"}</div>
                <div className="card-sub">{order === "keep" ? "Most left after living costs first" : "Highest first"}</div>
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
                    <th title="Pay plus perks, less rent and everyday spending in the city, over a 12-week summer (or a year for full-time). Taxes not counted.">After living costs</th>
                    <th>Perks</th>
                    <th>Location</th>
                    <th>Source</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {!data && <SkelTable rows={4} cols={type === "full_time" ? [110, 130, 56, 56, 56, 64, 64, 80, 80, 110, 40] : [110, 130, 56, 64, 80, 80, 110, 40]} />}
                  {rows.map((c) => (
                    <tr key={c.id} style={{ cursor: "default" }} className={(c.vs ?? 0) > 0 ? "row-better" : c.offer ? "row-offer" : ""}>
                      <td>
                        <b>{c.company}</b>
                        {c.offer ? (
                          <div>
                            <span className="pay-tag offer">your offer</span>
                          </div>
                        ) : null}
                      </td>
                      <td className="muted">
                        {[c.role, c.level].filter(Boolean).join(" · ") || <span className="faint">—</span>}
                        {c.fit === "above" && (
                          <div>
                            <span className="pay-tag above" title="A level above where a new graduate is hired, so it is not compared with your offer or used as this company's pay. Research again for the entry level.">
                              above your level
                            </span>
                          </div>
                        )}
                      </td>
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
                      <td className="num">
                        <Kept c={c} />
                      </td>
                      <td style={{ maxWidth: 180 }}>
                        <Perks c={c} />
                      </td>
                      <td className="muted" style={{ maxWidth: 160 }}>
                        {c.location ?? <span className="faint">—</span>}
                      </td>
                      <td style={{ minWidth: 130 }}>
                        {c.source_url ? (
                          <a href={c.source_url} target="_blank" rel="noreferrer noopener" className="row" style={{ gap: 4, textDecoration: "underline", textUnderlineOffset: 3 }}>
                            {c.source_name ?? "Source"} <ExternalLink size={12} />
                          </a>
                        ) : (
                          (c.source_name ?? <span className="faint">No source given</span>)
                        )}
                        <div className="faint" style={{ fontSize: 11.5, marginTop: 2 }} title={`Retrieved ${fmtDate(c.retrieved_at)}`}>
                          {[c.year ? String(c.year) : "No year", `${c.confidence} confidence`, c.origin === "research" ? "AI research" : c.origin === "manual" ? "entered by you" : "imported"].join(" · ")}
                        </div>
                      </td>
                      <td>
                        <span className="row" style={{ gap: 2, justifyContent: "flex-end" }}>
                          <button className={`btn sm icon ghost${c.offer ? " on" : ""}`} aria-label={c.offer ? `${c.company} is not my offer` : `Mark ${c.company} as my offer`} title={c.offer ? "Your offer. Click to unmark." : "Mark as an offer made to me"} onClick={() => markOffer(c)}>
                            <Star fill={c.offer ? "currentColor" : "none"} />
                          </button>
                          <button className="btn sm icon ghost" aria-label={`Remove ${c.company}`} onClick={() => remove(c)}>
                            <Trash2 />
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))}
                  {data && !rows.length && (
                    <tr style={{ cursor: "default" }}>
                      <td colSpan={11} className="faint">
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
