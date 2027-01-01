import { cue } from "../cue";

export function Stepper({ label, value, unit, step, min, max, onChange }: { label: string; value: number; unit: string; step: number; min: number; max: number; onChange: (v: number) => void }) {
  const set = (v: number) => { if (v >= min && v <= max) { cue("tick"); onChange(Math.round(v * 10) / 10); } };
  return (
    <div className="list-row" style={{ cursor: "default" }}>
      <span style={{ flex: 1, fontWeight: 600 }}>{label}</span>
      <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label={`Lower ${label}`} onClick={() => set(value - step)}>−</button>
      <span className="mono" aria-live="polite" style={{ width: 72, textAlign: "center" }}>{unit === "£" ? `£${value}` : `${value} ${unit}`}</span>
      <button className="btn press" style={{ width: 44, minHeight: 44, padding: 0 }} aria-label={`Raise ${label}`} onClick={() => set(value + step)}>+</button>
    </div>
  );
}
