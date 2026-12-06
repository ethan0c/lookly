/**
 * Lookly from a terminal.
 *   npm run sync                 read Gmail once (and again until it has read everything)
 *   npm run import -- <file>     bring in an .xlsx or .csv tracker
 */
import { readFileSync } from "node:fs";
import { importRows, readCsv, readXlsx } from "./importer.js";
import { sync } from "./sync.js";

const [cmd, arg] = process.argv.slice(2);
if (cmd === "sync") {
  for (;;) {
    const r = await sync("cli");
    console.log(`${r.scanned} emails read: ${r.added} new applications, ${r.updated} updated, ${r.pending} waiting for you in the inbox, ${r.ignored} not about an application.`);
    if (!r.more) break;
  }
} else if (cmd === "import" && arg) {
  const rows = /\.xlsx$/i.test(arg) ? readXlsx(new Uint8Array(readFileSync(arg))) : readCsv(readFileSync(arg, "utf8"));
  const r = await importRows(rows);
  console.log(`${r.added} applications added, ${r.skipped} skipped (already on file, or not an application).`);
} else {
  console.log("Usage: npm run sync | npm run import -- <file.xlsx|file.csv>");
  process.exitCode = 1;
}
process.exit();
