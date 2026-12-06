/**
 * Lookly from a terminal, for a scheduler such as cron or launchd when the app is not open.
 *   npm run sync                 read Gmail once
 *   npm run import -- <file>     bring in an .xlsx or .csv tracker
 */
import { readFileSync } from "node:fs";
import { open } from "./db.ts";
import { importRows, readCsv, readXlsx } from "./importer.ts";
import { sync } from "./sync.ts";

const [cmd, arg] = process.argv.slice(2);
open();
if (cmd === "sync") {
  const r = await sync("cli");
  console.log(`${r.scanned} emails read: ${r.added} new applications, ${r.updated} updated, ${r.pending} waiting for you in the inbox, ${r.ignored} not about an application.`);
} else if (cmd === "import" && arg) {
  const rows = /\.xlsx$/i.test(arg) ? readXlsx(new Uint8Array(readFileSync(arg))) : readCsv(readFileSync(arg, "utf8"));
  const r = importRows(rows);
  console.log(`${r.added} applications added, ${r.skipped} skipped (already on file, or not an application).`);
} else {
  console.log("Usage: npm run sync | npm run import -- <file.xlsx|file.csv>");
  process.exitCode = 1;
}
