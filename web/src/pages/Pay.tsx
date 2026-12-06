import { useRef, useState } from "react";
import { ChevronRight, ExternalLink, Plus, Search, Star, Trash2 } from "../icons";
import { ComparePanel } from "./Compare";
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
          <b>{o.keep.unit === "hour" ? `$${o.keep.amount.toFixed(2)}/hr` : `$${Math.round(o.keep.amount / 1000)}k/yr`}</b> after living costs {o.keep.known ? `in ${o.keep.place}` : "at US-average prices (add the offer's city in Settings for a closer figure)"}.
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
  const [tab, setTab] = useState<Tab>(() => tabOf(location.hash));
  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, "", t === "internship" ? "/pay" : `/pay#${t}`);
  };
  const [shown, setShown] = useState(15);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [showMissing, setShowMissing] = useState(false);
  const toggle = (k: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const ofType = (type: Employment) => {
    const pay = (c: Compensation) => (type === "full_time" ? (c.total ?? c.base ?? 0) : (c.hourly ?? 0));
    const sorted = (data?.rows ?? []).filter((r) => r.employment_type === type).sort((x, y) => Number(y.offer) - Number(x.offer) || (order === "keep" ? (y.keep?.amount ?? -Infinity) - (x.keep?.amount ?? -Infinity) : pay(y) - pay(x)));
    // One row per company: its best figure, with the others behind an arrow.
    const groups = new Map<string, Compensation[]>();
    for (const c of sorted) {
      const k = c.company.toLowerCase();
      groups.set(k, [...(groups.get(k) ?? []), c]);
    }
    return [...groups.entries()];
  };
  const contract = ofType("contract").length > 0;
  const tabs: { key: Tab; label: string }[] = [
    { key: "internship", label: "Internships" },
    { key: "full_time", label: "Full-time" },
    ...(contract ? [{ key: "contract" as Tab, label: "Contract" }] : []),
    { key: "compare", label: "Compare offers" },
  ];
  const type = tab === "compare" ? null : tab;
  const groups = type ? ofType(type) : [];
  const missingHere = type ? missing.filter((m) => m.type === type) : [];

  const row = (c: Compensation, type: Employment, extra?: { k: string; more: number }) => (
    <tr key={c.id} style={{ cursor: "default" }} className={`hover-actions${(c.vs ?? 0) > 0 ? " row-better" : c.offer ? " row-offer" : ""}${extra ? "" : " sub-row"}`}>
      <td>
        <div className="row" style={{ gap: 6 }}>
          {extra && extra.more > 0 ? (
            <button className="btn sm icon ghost expand" aria-expanded={open.has(extra.k)} aria-label={`${extra.more} more figures for ${c.company}`} onClick={() => toggle(extra.k)}>
              <ChevronRight style={{ transform: open.has(extra.k) ? "rotate(90deg)" : undefined }} />
            </button>
          ) : (
            <span className="expand-gap" />
          )}
          <div>
            {extra ? <b>{c.company}</b> : <span className="faint">Also on file</span>}
            {extra && extra.more > 0 && <span className="faint" style={{ fontSize: 12 }}> +{extra.more}</span>}
            {c.offer ? (
              <div>
                <span className="pay-tag offer">your offer</span>
              </div>
            ) : null}
          </div>
        </div>
      </td>
      <td className="muted" style={{ maxWidth: 260 }}>
        <div className="clamp-2" title={[c.role, c.level].filter(Boolean).join(" · ")}>
          {[c.role, c.level].filter(Boolean).join(" · ") || <span className="faint">—</span>}
        </div>
        {c.fit === "above" && (
          <span className="pay-tag above" title="A level above where a new graduate is hired, so it is not compared with your offer. Research again for the entry level.">
            above your level
          </span>
        )}
      </td>
      <td className="num" title={type === "full_time" ? [c.base && `Base ${usdText(c.base)}`, c.stock && `Stock ${usdText(c.stock)}`, c.bonus && `Bonus ${usdText(c.bonus)}`].filter(Boolean).join(" · ") : undefined}>
        <Headline c={c} value={type === "full_time" ? (c.total ?? c.base) : c.hourly} />
      </td>
      <td className="num">
        <Kept c={c} />
      </td>
      <td style={{ maxWidth: 170 }}>
        <Perks c={c} />
      </td>
      <td style={{ minWidth: 140 }}>
        {c.source_url ? (
          <a href={c.source_url} target="_blank" rel="noreferrer noopener" className="pay-link row" style={{ gap: 4 }}>
            {c.source_name ?? "Source"} <ExternalLink size={12} />
          </a>
        ) : (
          (c.source_name ?? <span className="faint">No source</span>)
        )}
        <div className="faint" style={{ fontSize: 11.5, marginTop: 2 }} title={`${c.confidence} confidence · retrieved ${fmtDate(c.retrieved_at)}${c.location ? ` · ${c.location}` : ""}`}>
          {[c.year ? String(c.year) : "No year", c.origin === "research" ? "AI research" : c.origin === "manual" ? "entered by you" : "imported"].join(" · ")}
        </div>
      </td>
      <td>
        <span className="row actions" style={{ gap: 2, justifyContent: "flex-end" }}>
          <button className={`btn sm icon ghost${c.offer ? " on" : ""}`} aria-label={c.offer ? `${c.company} is not my offer` : `Mark ${c.company} as my offer`} title={c.offer ? "Your offer. Click to unmark." : "Mark as an offer made to me"} onClick={() => markOffer(c)}>
            <Star fill={c.offer ? "currentColor" : "none"} />
          </button>
          <button className="btn sm icon ghost" aria-label={`Remove ${c.company}`} onClick={() => remove(c)}>
            <Trash2 />
          </button>
        </span>
      </td>
    </tr>
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Pay</div>
          <div className="page-sub">What companies you applied to pay, and what it would leave you after living costs.</div>
        </div>
        <div className="page-actions">
          <button className="btn primary" onClick={() => (setAdding(!adding), tab === "compare" && go("internship"))}>
            <Plus /> Add a figure
          </button>
        </div>
      </div>

      <div className="row between wrap page-tabs" style={{ gap: 12 }}>
        <div className="seg" role="tablist">
          {tabs.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? "on" : ""} onClick={() => (go(t.key), setShown(15))}>
              {t.label}
              {data && t.key !== "compare" && <span className="num faint">{ofType(t.key).length}</span>}
            </button>
          ))}
        </div>
        {type && (
          <div className="seg" role="group" aria-label="Order">
            <button className={order === "pay" ? "on" : ""} onClick={() => setOrder("pay")}>
              Highest pay
            </button>
            <button className={order === "keep" ? "on" : ""} onClick={() => setOrder("keep")}>
              Most left over
            </button>
          </div>
        )}
      </div>

      {tab === "compare" && <ComparePanel />}

      {adding && type && (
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

      {type && data && <OfferStrip offers={data.offers} />}

      {type && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="table-wrap">
            <table className="t" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Role or level</th>
                  <th>{type === "full_time" ? "Total a year" : "Hourly"}</th>
                  <th title="Pay plus perks, less rent and everyday spending in the city, over a 12-week summer (or a year for full-time). Taxes not counted.">After living costs</th>
                  <th>Perks</th>
                  <th>Source</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {!data && <SkelTable rows={6} cols={[120, 180, 70, 80, 80, 110, 40]} />}
                {groups.slice(0, shown).flatMap(([k, list]) => [row(list[0]!, type, { k, more: list.length - 1 }), ...(open.has(k) ? list.slice(1).map((c) => row(c, type)) : [])])}
                {data && !groups.length && (
                  <tr style={{ cursor: "default" }}>
                    <td colSpan={7} className="faint">
                      No figures yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {groups.length > shown && (
              <button className="show-more" onClick={() => setShown(shown + 15)}>
                Show {Math.min(15, groups.length - shown)} more of {groups.length - shown}
              </button>
            )}
          </div>
        </div>
      )}

      {type && data && missingHere.length > 0 && (
        <div className="card soft">
          <div className="card-body row between wrap" style={{ gap: 12 }}>
            <div>
              <b style={{ fontWeight: 500 }}>
                {missingHere.length} compan{missingHere.length === 1 ? "y" : "ies"} you applied to have no figure yet.
              </b>{" "}
              <button className="link-btn" onClick={() => setShowMissing(!showMissing)}>
                {showMissing ? "Hide" : "Show them"}
              </button>
              {all && (
                <span className="faint num" style={{ fontSize: 12.5, marginLeft: 10 }}>
                  {all.done} of {all.of} searched · {all.found} found
                </span>
              )}
            </div>
            {data.ai &&
              (all ? (
                <button className="btn" onClick={() => (stopAll.current = true)}>
                  Stop
                </button>
              ) : (
                <button className="btn primary" disabled={busy !== null} onClick={() => researchAll(missingHere)} title="Levels.fyi first, then the wider web. A figure is kept only with a link to the page it is from.">
                  <Search /> Research all {missingHere.length}
                </button>
              ))}
          </div>
          {showMissing && (
            <div className="table-wrap">
              <table className="t" style={{ fontSize: 13 }}>
                <tbody>
                  {missingHere.map((m) => (
                    <tr key={`${m.company}|${m.type}`} style={{ cursor: "default" }} className="hover-actions">
                      <td>
                        <b>{m.company}</b>
                      </td>
                      <td className="muted">{m.role}</td>
                      <td>
                        <span className="row actions" style={{ justifyContent: "flex-end", gap: 6 }}>
                          <button className="btn sm ghost" onClick={() => (setForm({ ...BLANK, company: m.company, role: m.role, employment_type: m.type }), setAdding(true), window.scrollTo({ top: 0 }))}>
                            Enter
                          </button>
                          {data.ai && (
                            <button className="btn sm" disabled={busy !== null} onClick={() => research(m.company, m.role, m.type)}>
                              <Search className={searching(`${m.company}|${m.type}`) ? "spin" : ""} /> {searching(`${m.company}|${m.type}`) ? "Searching" : "Research"}
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type Tab = Employment | "compare";
const tabOf = (hash: string): Tab => (hash === "#compare" ? "compare" : hash === "#full_time" ? "full_time" : hash === "#contract" ? "contract" : "internship");
const usdText = (n: number) => `$${Math.round(n).toLocaleString()}`;

function Field({ label, value, on, hint }: { label: string; value: string; on: (v: string) => void; hint?: string }) {
  const id = `p-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" value={value} placeholder={hint} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
