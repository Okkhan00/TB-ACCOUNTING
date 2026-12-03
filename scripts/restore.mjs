#!/usr/bin/env node
// Usage: node scripts/restore.mjs <backup.json> <output.sql> [--sha256 <expected-checksum>]
// Then:  npx wrangler d1 execute <NEW-EMPTY-DATABASE> --remote --file <output.sql>
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { restoreStatements } from "./restore-lib.mjs";

const args = process.argv.slice(2);
const [input, output] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--sha256");
const shaIdx = args.indexOf("--sha256"); const expected = shaIdx >= 0 ? args[shaIdx + 1] : null;
if (!input || !output) { console.error("Usage: node scripts/restore.mjs <backup.json> <output.sql> [--sha256 <checksum>]"); process.exit(2); }
const raw = readFileSync(input);
const actual = createHash("sha256").update(raw).digest("hex");
if (expected && expected.toLowerCase() !== actual) { console.error(`CHECKSUM MISMATCH\n  expected ${expected}\n  actual   ${actual}\nThe file is damaged or was changed. Do not restore from it.`); process.exit(1); }
console.log(`Backup checksum: ${actual}${expected ? " (matches)" : " (not compared; pass --sha256 to check)"}`);
const stmts = restoreStatements(JSON.parse(raw.toString("utf8")));
writeFileSync(output, stmts.join(";\n") + ";\n");
console.log(`Wrote ${stmts.length} statements to ${output}`);
