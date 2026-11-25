// Usage: npx tsx scripts/check-analysis.ts <dir with meta.json and <id>.json streams>
// Runs the analysis engine on real Intervals.icu rides and compares with Intervals.icu's own figures.
import { readFileSync } from "node:fs";
import { analyseRide } from "../packages/core/src/index";

const dir = process.argv[2]!;
const meta = JSON.parse(readFileSync(`${dir}/meta.json`, "utf8")) as Record<string, number | string>[];
for (const m of meta) {
  const streams = JSON.parse(readFileSync(`${dir}/${m.id}.json`, "utf8")) as { type: string; data: (number | null)[] }[];
  const get = (t: string) => (streams.find((s) => s.type === t)?.data ?? []).map((v) => v ?? 0);
  const f = analyseRide({ watts: get("watts"), heartrate: get("heartrate") }, null, { ftp: 390, maxHr: 179 });
  console.log(
    String(m.start_date_local).slice(0, 10),
    `avg ours ${f.avgW} vs icu ${m.icu_average_watts ?? m.average_watts}`,
    `| best 5s ${f.bests[5]} 1m ${f.bests[60]} 5m ${f.bests[300]} 20m ${f.bests[1200]}`,
    `| flags ${f.flags.join(",") || "none"}`,
  );
}
