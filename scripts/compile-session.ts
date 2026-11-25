// Usage: npx tsx scripts/compile-session.ts <library-id> [json-params]
// Prints Intervals.icu workout text for a library session, after the round-trip check.
import { buildSession, compileChecked, durationS, estimateTss } from "../packages/core/src/index";

const [id, raw] = process.argv.slice(2);
if (!id) throw new Error("library id required");
const w = buildSession(id, raw ? JSON.parse(raw) : {});
process.stdout.write(JSON.stringify({ name: w.name, text: compileChecked(w), minutes: durationS(w) / 60, tss: Math.round(estimateTss(w)) }));
