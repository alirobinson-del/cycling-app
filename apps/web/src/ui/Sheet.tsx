import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/** Bottom sheet: rises from the bottom, scrim behind, closes on scrim tap, Escape or the close
 * button. Scrolls vertically only. Focus moves into the sheet and back when it closes. */
export function Sheet({ title, subtitle, onClose, children, footer }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      back?.focus?.();
    };
  }, [onClose]);
  return createPortal(
    <div className="sheet-wrap">
      <div className="scrim" onClick={onClose} />
      <div ref={ref} className="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="grab" aria-hidden="true" />
        <div className="sheet-head">
          <div style={{ minWidth: 0 }}>
            {subtitle && <div className="eyebrow">{subtitle}</div>}
            <h2 className="h3">{title}</h2>
          </div>
          <button className="icon-btn press" aria-label="Close" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Segmented control: one choice from a few, full width, no sideways scrolling. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} className="press" onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Minutes stepper in 15-minute steps, 0 = no riding. */
export function MinutesStepper({ value, onChange, label }: { value: number; onChange: (m: number) => void; label: string }) {
  const set = (m: number) => onChange(Math.max(0, Math.min(360, m)));
  const text = value === 0 ? "No riding" : value < 60 ? `${value} min` : `${Math.floor(value / 60)} h${value % 60 ? ` ${value % 60}` : ""}`;
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button className="icon-btn lg press" aria-label="15 minutes less" disabled={value <= 0} onClick={() => set(value - 15)}>−</button>
      <span className="stepper-v mono" aria-live="polite">{text}</span>
      <button className="icon-btn lg press" aria-label="15 minutes more" disabled={value >= 360} onClick={() => set(value + 15)}>+</button>
    </div>
  );
}
