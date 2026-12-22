import type { Workout } from "@coach/core";

const zone = (p: number) => (p >= 120 ? "var(--z5)" : p >= 95 ? "var(--z4)" : p >= 76 ? "var(--z3)" : p >= 56 ? "var(--z2)" : "var(--z1)");

/** Workout power profile: bars grow left to right like a power trace (Today's one moment). */
export function Wave({ workout, height = 96, animate = true }: { workout: Workout; height?: number; animate?: boolean }) {
  const bars: { flex: number; pct: number }[] = [];
  for (const b of workout.blocks) for (let r = 0; r < b.repeat; r++) for (const s of b.steps) bars.push({ flex: s.durationS, pct: (s.lowPct + s.highPct) / 2 });
  const max = Math.max(115, ...bars.map((b) => b.pct));
  const n = bars.length;
  return (
    <div className="wave" role="img" aria-label={`Workout profile, ${n} steps`} style={{ height, gap: n > 40 ? 0 : n > 24 ? 1 : 2 }}>
      {bars.map((b, i) => (
        <div
          key={i}
          style={{
            flex: `${b.flex} 1 0`,
            height: `${Math.max(6, Math.round((b.pct / max) * 100))}%`,
            background: zone(b.pct),
            opacity: b.pct >= 95 ? 1 : 0.7,
            ...(animate ? { animationDelay: `${(0.15 + i * Math.min(0.07, 1 / Math.max(n, 1))).toFixed(2)}s` } : { animation: "none" }),
            minWidth: 0,
            ...(n > 24 ? { borderRadius: n > 40 ? 0 : 1 } : {}),
          }}
        />
      ))}
    </div>
  );
}

export const zoneColour = zone;
