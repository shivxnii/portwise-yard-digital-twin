import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/hud/primitives";
import { useView } from "@/yard/view";

/** Floating column over the 3D scene. Never wider than the screen; scrolls on its own. */
export function SidePanel({ side = "left", children, className, wide }: { side?: "left" | "right"; children: ReactNode; className?: string; wide?: boolean }) {
  const hidden = useView((v) => v.panelsHidden);
  return (
    <div
      aria-hidden={hidden || undefined}
      className={cn(
        "pointer-events-none absolute z-10 flex flex-col gap-3 overflow-y-auto overscroll-contain pb-16 scroll-thin transition-[opacity,transform] duration-300",
        hidden && "invisible opacity-0 " + (side === "left" ? "-translate-x-6" : "translate-x-6"),
        side === "left" ? "left-3" : "right-3 max-lg:hidden",
        wide ? "w-[min(520px,calc(100vw-24px))]" : "w-[min(392px,calc(100vw-24px))]",
        className,
      )}
      style={{ top: "calc(var(--hud-top) + 12px)", bottom: 0 }}
    >
      {children}
    </div>
  );
}

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Panel className={cn("p-4", className)}>
      {title ? (
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <h2 className="eyebrow">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </Panel>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "signal" | "moss" | "brick" }) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-[13px] border border-hairline/80 bg-gradient-to-br from-white to-canvas px-3.5 py-3">
      <span aria-hidden className={cn("absolute inset-y-2 left-0 w-1 rounded-r-full", tone === "moss" ? "bg-moss" : tone === "brick" ? "bg-brick" : tone === "signal" ? "bg-pri-red" : "bg-pri-blue/70")} />
      <p className="eyebrow truncate">{label}</p>
      <p className={cn("mt-0.5 font-sans text-[26px] font-extrabold leading-tight tnum text-pri-deep", tone === "signal" && "text-signal", tone === "moss" && "text-moss", tone === "brick" && "text-brick")}>{value}</p>
      {sub ? <p className="truncate text-[11.5px] text-slate">{sub}</p> : null}
    </div>
  );
}

export const btnPrimary = "inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] bg-signal px-3.5 text-[13px] font-semibold text-white transition-[filter,transform] hover:brightness-95 active:scale-[0.98] disabled:opacity-50";
export const btnGhost = "inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] border border-hairline bg-paper px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-sand active:scale-[0.98] disabled:opacity-50";

/** On/off switch with a label and optional hint. */
export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className="block text-[13.5px] font-semibold text-ink">{label}</span>
        {hint ? <span className="block text-[12px] leading-snug text-slate">{hint}</span> : null}
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", checked ? "bg-signal" : "bg-hairline")}>
        <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform", checked && "translate-x-5")} />
      </button>
    </label>
  );
}

/** Row of mutually exclusive options. */
export function Segmented<T extends string>({ label, hint, value, options, onChange }: { label: string; hint?: string; value: T; options: Array<{ id: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="py-2.5">
      <p className="text-[13.5px] font-semibold text-ink">{label}</p>
      {hint ? <p className="text-[12px] leading-snug text-slate">{hint}</p> : null}
      <div className="mt-2 inline-flex rounded-[10px] bg-sand p-0.5" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)} className={cn("h-8 rounded-[8px] px-3 text-[12.5px] font-semibold transition-colors", value === o.id ? "bg-paper text-ink shadow-sm" : "text-slate hover:text-ink")}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}

/** Small tab strip for switching the content of one card. */
export function Tabs<T extends string>({ value, tabs, onChange, className }: { value: T; tabs: Array<{ id: T; label: ReactNode }>; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn("flex gap-1 rounded-[10px] bg-sand p-0.5", className)} role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className={cn("h-8 flex-1 rounded-[8px] px-2.5 text-[12.5px] font-semibold transition-colors", value === t.id ? "bg-paper text-ink shadow-sm" : "text-slate hover:text-ink")}>{t.label}</button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step, unit, onChange, format }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <label className="block py-1.5">
      <span className="flex justify-between text-[12.5px]"><span className="text-slate">{label}</span><span className="font-mono font-semibold text-ink tnum">{format ? format(value) : value}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="mt-1 w-full accent-[#0B3FA8]" />
    </label>
  );
}
