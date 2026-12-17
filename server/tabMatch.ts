/**
 * Whether an open tab is a job's form: the tab is at the posting's address or under it
 * (".../job/X" and ".../job/X/apply"), or it carries the posting's long id (an embedded Greenhouse
 * form names the job only in its token). Used to find a form whose tab jev no longer has on record.
 */
export function samePosting(jobUrl: string, tabUrl: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u);
      return (x.host + x.pathname).replace(/\/+$/, "").toLowerCase();
    } catch {
      return "";
    }
  };
  const a = norm(jobUrl);
  const b = norm(tabUrl);
  if (!a || !b) return false;
  if (b === a || b.startsWith(`${a}/`)) return true;
  const ids = jobUrl.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{8,}/gi) ?? [];
  return ids.some((id) => tabUrl.toLowerCase().includes(id.toLowerCase()));
}
