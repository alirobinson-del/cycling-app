// Scoring matrix: every library session at min, default and max settings, ridden exactly,
// realistically (power noise, coasting, a freewheel mid-rep, detours between efforts),
// with half the efforts skipped, and for 40% of the time.
import { expect, it } from "vitest";
import { analyseRide, buildSession, LIBRARY, resolveParams, workSteps } from "../src";
const FTP = 390;
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
type Seg = { dur: number; pct: number; hard: boolean };
function segs(id: string, p: Record<string, number>): Seg[] {
  const out: Seg[] = [];
  for (const b of buildSession(id, p).blocks) for (let r = 0; r < b.repeat; r++) for (const s of b.steps) out.push({ dur: s.durationS, pct: (s.lowPct + s.highPct) / 2, hard: (s.lowPct + s.highPct) / 2 >= 76 && !/warm|cool/i.test(b.title ?? "") });
  return out;
}
function ride(ss: Seg[], o: { real?: boolean; skipHalf?: boolean; scale?: number }) {
  const w: number[] = [];
  let hardIdx = 0, coasted = false;
  for (const s of ss) {
    let pct = s.pct;
    if (s.hard && o.skipHalf && ++hardIdx % 2 === 0) pct = 62;
    const n = Math.round(s.dur * (o.scale ?? 1));
    for (let i = 0; i < n; i++) {
      let x = (pct * FTP) / 100;
      if (o.real) {
        x *= 1 + (rnd() - 0.5) * (s.dur < 30 ? 0.1 : 0.3);
        if (!s.hard && rnd() < 0.08) x = 0;
        if (s.hard && s.dur >= 600 && !coasted && i === Math.floor(n / 2)) { for (let k = 0; k < 45; k++) w.push(0); coasted = true; }
      }
      w.push(Math.max(0, Math.round(x)));
    }
    if (o.real && !s.hard && s.dur >= 120 && rnd() < 0.3) for (let k = 0; k < 300; k++) w.push(Math.round(0.6 * FTP)); // detour / extra easy riding between efforts
  }
  return w;
}
it("every session is scored fairly across riding scenarios", () => {
  const bad: string[] = [];
  let n = 0;
  for (const e of LIBRARY) {
    for (const which of ["min", "default", "max"] as const) {
      const p = which === "default" ? resolveParams(e, {}) : Object.fromEntries(Object.entries(e.params).map(([k, s]) => [k, s[which]]));
      const plan = buildSession(e.id, p);
      const ss = segs(e.id, p);
      const nWork = workSteps(plan).length;
      const an = (o: Parameters<typeof ride>[1]) => analyseRide({ watts: ride(ss, o) }, plan, { ftp: FTP }, { isKey: e.isKey });
      n++;
      const exact = an({}).sessionScore ?? -1, real = an({ real: true }), short = an({ scale: 0.4 }).sessionScore ?? -1;
      if (exact < 8.5) bad.push(`${e.id} ${which}: exact ${exact}`);
      if ((real.sessionScore ?? -1) < 8) bad.push(`${e.id} ${which}: realistic ${real.sessionScore} ${real.scoreNote}`);
      if (short > 7) bad.push(`${e.id} ${which}: 40% of the time still ${short}`);
      if (e.isKey && nWork >= 2) {
        const sk = an({ skipHalf: true, real: true });
        if ((sk.scoreParts?.efforts ?? 10) * 10 >= 85) bad.push(`${e.id} ${which}: half skipped would still progress (efforts ${sk.scoreParts?.efforts})`);
      }
    }
  }
  expect(n).toBeGreaterThan(150);
  expect(bad, bad.join("\n")).toEqual([]);
});
