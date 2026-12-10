// Predicted difficulty of a key session (projection.ts): four rising steps, like a gradient sign,
// filled in the zone colours riders already read across the app, then the word and the chance of
// riding it cleanly. Display only: it isn't a button, so it doesn't look like a chip.

import { type Difficulty, LIBRARY_BY_ID, type Levels, predictDifficulty, readinessFor, sessionLevel } from "@coach/core";

const STEP: Record<Difficulty, number> = { easy: 1, steady: 2, hard: 3, stretch: 4 };
const COLOUR: Record<Difficulty, string> = { easy: "var(--z2)", steady: "var(--z3)", hard: "var(--z4)", stretch: "var(--z5)" };
const WORD: Record<Difficulty, string> = { easy: "Easy", steady: "Steady", hard: "Hard", stretch: "Stretch" };

/** The prediction for a planned session, or null for anything that isn't a key session, or
 * while the rider's own levels haven't loaded (a call against placeholder levels would mislead).
 * Readiness counts only for the day it was worked out and the next, the same rule the server
 * uses when it logs the prediction, so the record scores the call shown here. */
export function difficultyFor(libraryId: string, params: Record<string, number>, levels: Levels | null, date: string, readiness?: { state?: "green" | "amber" | "red" | null; at?: string | null } | null) {
  if (!levels || !LIBRARY_BY_ID[libraryId]?.isKey) return null;
  const lvl = sessionLevel(libraryId, params);
  if (!lvl) return null;
  return predictDifficulty(lvl.level, levels[lvl.system], lvl.system, readinessFor(date, readiness));
}

export function DifficultyGauge({ label, successPct, compact = false }: { label: Difficulty; successPct: number; compact?: boolean }) {
  const n = STEP[label];
  const c = COLOUR[label];
  const text = `${WORD[label]}, ${successPct}% likely to go cleanly`;
  return (
    <span className="difficulty" role="img" aria-label={`Predicted difficulty: ${text}`} title={text}>
      <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={i * 6} y={10 - i * 3} width="4" height={4 + i * 3} rx="1" fill={i < n ? c : "var(--line-2)"} />
        ))}
      </svg>
      <span style={{ color: c, fontWeight: 600 }}>{WORD[label]}</span>
      {!compact && <span className="mono" style={{ color: "var(--muted)" }}>{successPct}%</span>}
    </span>
  );
}
