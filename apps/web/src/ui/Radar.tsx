import { PROFILE_DURATIONS, PROFILE_REF, profileScores } from "@coach/core";

export interface CurveSeries {
  label: string;
  bests: Record<number, number | null | undefined>;
  colour: string;
  dashed?: boolean;
}

const SIZE = 300;
const C = SIZE / 2;
const R = 100;

function point(i: number, n: number, score: number) {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const r = (Math.max(0, score) / 100) * R;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
}

/** Power profile spider: each axis runs from untrained (centre) to world class (edge). */
export function Radar({ series, weightKg }: { series: CurveSeries[]; weightKg: number }) {
  const n = PROFILE_DURATIONS.length;
  const scored = series.map((s) => ({ ...s, scores: profileScores(s.bests, weightKg) }));
  const main = scored[0];
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE - 20}`} width="100%" role="img" aria-label={`Power profile: ${PROFILE_DURATIONS.map((d) => `${PROFILE_REF[d]!.label} ${main?.bests[d] ?? "no data"} W`).join(", ")}`}>
      <g transform="translate(0,-10)">
        {[25, 50, 75, 100].map((ring) => (
          <polygon key={ring} points={PROFILE_DURATIONS.map((_, i) => point(i, n, ring).join(",")).join(" ")} fill="none" stroke="var(--line)" strokeWidth={ring === 100 ? 1.2 : 0.8} />
        ))}
        {PROFILE_DURATIONS.map((d, i) => {
          const [x, y] = point(i, n, 100);
          const [lx, ly] = point(i, n, 122);
          return (
            <g key={d}>
              <line x1={C} y1={C} x2={x} y2={y} stroke="var(--line)" strokeWidth={0.8} />
              <text x={lx} y={ly + 4} textAnchor="middle" fill="var(--muted)" fontSize="12" fontFamily="var(--font)">{PROFILE_REF[d]!.label}</text>
            </g>
          );
        })}
        {[...scored].reverse().map((s) => {
          const pts = PROFILE_DURATIONS.map((d, i) => point(i, n, s.scores[d] ?? 0).join(",")).join(" ");
          return (
            <g key={s.label} className="late" style={{ animationDelay: "0.2s" }}>
              <polygon points={pts} fill={s.colour} fillOpacity={s.dashed ? 0 : 0.16} stroke={s.colour} strokeWidth={2} strokeDasharray={s.dashed ? "4 4" : undefined} strokeLinejoin="round" />
              {!s.dashed && PROFILE_DURATIONS.map((d, i) => {
                if (s.scores[d] == null) return null;
                const [x, y] = point(i, n, s.scores[d]!);
                return <circle key={d} cx={x} cy={y} r={3.5} fill={s.colour} />;
              })}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
