/**
 * Where an unattended jev run is, read from what it prints: each form it opens is a numbered line
 * ("4. Smartsheet | Software Engineer Intern (greenhouse)"), and it ends with one line saying how
 * many it sent and why it stopped.
 */
export type Progress = { opened: number; current: { company: string; title: string } | null; finished: string | null };

const OPENED = /^\s*(\d+)\.\s+(.+?)\s+\|\s+(.+?)(?:\s+\([\w.-]+\))?\s*$/;
const FINISHED = /^\s*(?:Rehearsal\. Nothing was sent\. )?(?:Would have sent|Sent) \d+.*? of \d+\. Stopped because .+$/;

export function progressOf(output: string): Progress {
  let opened = 0;
  let current: Progress["current"] = null;
  let finished: string | null = null;
  for (const line of output.split("\n")) {
    const m = OPENED.exec(line);
    if (m && !line.includes("Stopped because")) {
      opened = Math.max(opened, Number(m[1]));
      current = { company: m[2]!, title: m[3]! };
      continue;
    }
    if (FINISHED.test(line)) finished = line.trim();
  }
  return { opened, current: finished ? null : current, finished };
}
