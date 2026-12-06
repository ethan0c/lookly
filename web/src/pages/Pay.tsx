import { useRef, useState } from "react";
import { ChevronRight, ExternalLink, Plus, Search, Star, Trash2 } from "../icons";
import { ComparePanel } from "./Compare";
import { api, useData, type CompData, type Compensation, type Employment, type Housing, type Offer } from "../api";
import { fmtDate, fmtGap, keepTitle, SkelRows, TYPE_LABEL, useToast } from "../ui";
import { CoLogo } from "../art";

const TYPES: Employment[] = ["internship", "full_time", "contract"];

/** A figure as people say it: "$61.06/hr", "$201k/yr". Other currencies keep their code. */
function money(n: number, type: Employment, currency = "USD"): string {
  const pre = currency === "USD" ? "$" : `${currency} `;
  if (type === "full_time") return `${pre}${Math.round(n / 1000)}k/yr`;
  return `${pre}${n % 1 ? n.toFixed(2) : n}/hr`;
}

/**
 * What the job pays. When the figure is old, undated or thinly sourced, the projection for the coming
 * summer leads, in the accent colour, and the figure on file is the line under it.
 */
function Paid({ c, value, type }: { c: Compensation; value: number | null; type: Employment }) {
  if (value === null) return <span className="faint">Not known</span>;
  const p = c.projected;
  if (!p)
    return (
      <>
        <div className="pay-big">{money(value, type, c.currency)}</div>
        <div className="pay-under">{c.year ? `${c.year} figure` : "Year not given"}</div>
      </>
    );
  return (
    <span title={`Projected for ${p.year}. ${p.why}`}>
      <div className="pay-big projected">≈ {money(p.amount, type, c.currency)}</div>
      <div className="pay-under">
        Projected for {p.year}
        {p.amount !== value ? `, ${money(value, type, c.currency)} on file` : ""}
      </div>
    </span>
  );
}

/**
 * What a figure leaves after rent and everyday spending where the job is, perks counted. Green, with
 * the gap in words, when it beats the person's best offer of the same kind.
 */
function Kept({ c }: { c: Compensation }) {
  const k = c.keep;
  if (!k) return <span className="faint">Not known</span>;
  const better = (c.vs ?? 0) > 0;
  const amount = k.unit === "hour" ? `$${k.amount.toFixed(2)}/hr` : `$${Math.round(k.amount / 1000)}k/yr`;
  const gap = c.vs === null || c.offer ? null : `${fmtGap(Math.abs(c.vs), k.unit).replace("+", "")} ${c.vs >= 0 ? "more" : "less"} than your offer`;
  return (
    <span title={keepTitle(k, c.vs)}>
      <div className={`pay-mid${better ? " pay-better" : ""}`}>{amount}</div>
      <div className={`pay-under${better ? " pay-better" : ""}`}>{gap ?? (k.known ? `In ${k.place}` : "At US-average costs")}</div>
    </span>
  );
}

/** Perks on file as a short sentence, not a row of tags. */
function perksOf(c: Compensation): string | null {
  const list = [
    c.housing === "provided" && "Housing provided",
    c.housing === "home" && "Living at home",
    c.housing === "stipend" && c.housing_value && `$${Math.round(c.housing_value).toLocaleString()} for housing`,
    c.housing === "none" && "No housing",
    c.signing && `$${Math.round(c.signing).toLocaleString()} signing bonus`,
    c.perks,
  ].filter(Boolean) as string[];
  return list.length ? list.join(". ") : null;
}

/** The offer everything is measured against, in a dark band, or how to set one. */
function OfferStrip({ offers }: { offers: Partial<Record<Employment, Offer>> | undefined }) {
  const list = Object.entries(offers ?? {}) as [Employment, Offer][];
  if (!list.length)
    return (
      <div className="offer-band none">
        <div className="offer-band-text">Add an offer made to you in Settings, or star a figure here, to see in green every figure that would leave you more once rent, everyday costs and perks in each city are counted.</div>
      </div>
    );
  return (
    <div className="offer-band">
      {list.map(([type, o]) => (
        <div key={type} className="offer-band-item" title={keepTitle(o.keep, null)}>
          <div className="offer-band-label">Your {TYPE_LABEL[type].toLowerCase()} offer</div>
          <div className="offer-band-co">
            {o.company}, {o.keep.unit === "hour" ? `$${o.amount}/hr` : `$${Math.round(o.amount / 1000)}k/yr`}
          </div>
          <div className="offer-band-text">
            Leaves {o.keep.unit === "hour" ? `$${o.keep.amount.toFixed(2)}/hr` : `$${Math.round(o.keep.amount / 1000)}k/yr`} after living costs {o.keep.known ? `in ${o.keep.place}` : "at US-average prices. Add the offer's city in Settings for a closer figure"}.
          </div>
        </div>
      ))}
      <div className="offer-band-key">
        <i /> Green figures would leave you more
      </div>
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

  // One line of the pay list: who, what it pays, what it leaves, the perks, and where the figure is from.
  const line = (c: Compensation, type: Employment, extra?: { k: string; more: number }) => {
    const role = [c.role, c.level].filter(Boolean).join(", ");
    const perks = perksOf(c);
    const value = type === "full_time" ? (c.total ?? c.base) : c.hourly;
    return (
      <div key={c.id} className={`pay-row hover-actions${extra ? "" : " sub"}${c.offer ? " offer" : ""}`}>
        <div className="pay-who">
          {extra ? <CoLogo name={c.company} size={40} /> : <span className="pay-indent" />}
          <div style={{ minWidth: 0 }}>
            <div className="pay-co">
              <span>{extra ? c.company : "Also on file"}</span>
              {!!c.offer && <span className="pay-mark">Your offer</span>}
            </div>
            <div className="pay-role" title={role}>
              {role || "Role not given"}
            </div>
            {c.fit === "above" && (
              <div className="pay-warn" title="A level above where a new graduate is hired, so it is not compared with your offer. Research again for the entry level.">
                Above your level, so not compared
              </div>
            )}
            {extra && extra.more > 0 && (
              <button className="link-btn pay-more" aria-expanded={open.has(extra.k)} onClick={() => toggle(extra.k)}>
                {open.has(extra.k) ? "Hide" : `${extra.more} more figure${extra.more === 1 ? "" : "s"}`}
                <ChevronRight style={{ transform: open.has(extra.k) ? "rotate(-90deg)" : "rotate(90deg)" }} />
              </button>
            )}
          </div>
        </div>
        <div className="pay-cell" title={type === "full_time" ? [c.base && `Base ${usdText(c.base)}`, c.stock && `Stock ${usdText(c.stock)}`, c.bonus && `Bonus ${usdText(c.bonus)}`].filter(Boolean).join(", ") : undefined}>
          <Paid c={c} value={value} type={type} />
        </div>
        <div className="pay-cell">
          <Kept c={c} />
        </div>
        <div className="pay-cell pay-perks" title={perks ?? undefined}>
          {perks ?? <span className="faint">None on file</span>}
        </div>
        <div className="pay-cell">
          {c.source_url ? (
            <a href={c.source_url} target="_blank" rel="noreferrer noopener" className="pay-src">
              {c.source_name ?? "Source"} <ExternalLink size={12} />
            </a>
          ) : (
            <div className="pay-src">{c.source_name ?? <span className="faint">No source</span>}</div>
          )}
          <div className="pay-under" title={`${c.confidence} confidence, retrieved ${fmtDate(c.retrieved_at)}${c.location ? `, ${c.location}` : ""}`}>
            {c.origin === "research" ? "Found by AI research" : c.origin === "manual" ? "Entered by you" : "Imported"}
          </div>
        </div>
        <div className="pay-actions actions">
          <button className={`btn sm icon ghost${c.offer ? " on" : ""}`} aria-label={c.offer ? `${c.company} is not my offer` : `Mark ${c.company} as my offer`} title={c.offer ? "Your offer. Click to unmark." : "Mark as an offer made to me"} onClick={() => markOffer(c)}>
            <Star fill={c.offer ? "currentColor" : "none"} />
          </button>
          <button className="btn sm icon ghost" aria-label={`Remove ${c.company}`} onClick={() => remove(c)}>
            <Trash2 />
          </button>
        </div>
      </div>
    );
  };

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
          <div className="choice" role="group" aria-label="Order">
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
        <div className="card pay-list" style={{ marginBottom: 16 }}>
          <div className="pay-scroll">
            <div className="pay-row pay-labels" aria-hidden>
              <div>Company</div>
              <div>{type === "full_time" ? "Total a year" : "Hourly"}</div>
              <div title="Pay plus perks, less rent and everyday spending in the city, over a 12-week summer (or a year for full-time). Taxes not counted.">After living costs</div>
              <div>Perks</div>
              <div>Source</div>
              <div />
            </div>
            {!data && <SkelRows n={6} logo={40} chip={false} className="skel-row pay-skel" />}
            {groups.slice(0, shown).flatMap(([k, list]) => [line(list[0]!, type, { k, more: list.length - 1 }), ...(open.has(k) ? list.slice(1).map((c) => line(c, type)) : [])])}
            {data && !groups.length && <div className="pay-empty faint">No figures yet.</div>}
          </div>
          {groups.length > shown && (
            <button className="show-more" onClick={() => setShown(shown + 15)}>
              Show {Math.min(15, groups.length - shown)} more of {groups.length - shown}
            </button>
          )}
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
