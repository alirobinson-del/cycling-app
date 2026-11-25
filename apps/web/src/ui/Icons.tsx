// Stroke icons (inline SVG, decorative unless labelled by their control).
const base = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const IconToday = () => (<svg {...base}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>);
export const IconPlan = () => (<svg {...base}><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 10h18M8 2v4M16 2v4" /></svg>);
export const IconCoach = () => (<svg {...base}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>);
export const IconProgress = () => (<svg {...base}><path d="M3 20h18M6 16l4-5 4 3 5-7" /></svg>);
export const IconBolt = ({ color = "currentColor" }: { color?: string }) => (<svg {...base} width={18} height={18} stroke={color}><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>);
export const IconBack = () => (<svg {...base} width={20} height={20}><path d="m15 18-6-6 6-6" /></svg>);
export const IconChevron = () => (<svg {...base} width={18} height={18}><path d="m9 18 6-6-6-6" /></svg>);
export const IconSound = ({ on }: { on: boolean }) => (
  <svg {...base} width={20} height={20}>
    <path d="M11 5 6 9H3v6h3l5 4z" />
    <path d={on ? "M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" : "m16 9 5 6m0-6-5 6"} />
  </svg>
);
export const IconTick = ({ animate = true }: { animate?: boolean }) => (
  <svg {...base} width={18} height={18} stroke="var(--ok)" strokeWidth={2.6}><path className={animate ? "tick" : undefined} d="M20 6 9 17l-5-5" /></svg>
);
