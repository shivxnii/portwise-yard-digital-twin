import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { normalizeContainerId } from "@shared";
import type { Container } from "@shared";
import { cn } from "@/lib/utils";
import { useYard } from "@/yard/store";
import { STATUS_LABEL, STATUS_TONE, fmtId, locText } from "@/yard/format";
import { StatusChip } from "@/components/hud/primitives";

/** Matches ISO 6346 id (with or without spaces/dashes), RFID tag, slot address such as A-05-03-2, line, or cargo. */
export function searchContainers(all: Map<string, Container>, q: string, limit = 8): Container[] {
  const raw = q.trim();
  if (!raw) return [];
  const id = normalizeContainerId(raw);
  const low = raw.toLowerCase();
  const slot = raw.toUpperCase().replace(/\s+/g, "");
  const out: Array<{ c: Container; score: number }> = [];
  for (const c of all.values()) {
    let score = 0;
    if (c.id === id) score = 100;
    else if (c.id.startsWith(id) && id.length >= 3) score = 80;
    else if (id.length >= 4 && c.id.includes(id)) score = 60;
    else if (c.tag.toLowerCase().includes(low) && low.length >= 4) score = 70;
    else if (c.location.kind === "slot" && slot.length >= 3 && /^[A-F]-/.test(slot) && locText(c.location).startsWith(slot)) score = 65;
    else if (low.length >= 3 && (c.line.toLowerCase() === low || c.cargo.toLowerCase().includes(low))) score = 20;
    if (score) out.push({ c, score: c.status === "departed" ? score - 30 : score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.c);
}

export function SearchBox({ className }: { className?: string }) {
  const nav = useNavigate();
  const containers = useYard((s) => s.containers);
  const version = useYard((s) => s.version);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const results = useMemo(() => searchContainers(containers, q), [containers, q, version]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); ref.current?.select(); }
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") { e.preventDefault(); ref.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (c: Container) => { setOpen(false); setQ(""); ref.current?.blur(); nav(`/container/${c.id}`); };

  return (
    <div className={cn("relative", className)}>
      <div className="flex h-10 items-center gap-2.5 rounded-[11px] border border-hairline bg-canvas/60 px-3 text-[13px] focus-within:border-signal focus-within:bg-paper focus-within:ring-2 focus-within:ring-signal/20">
        <Search className="h-4 w-4 shrink-0 text-slate" />
        <input
          ref={ref}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); setIdx(0); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            else if (e.key === "Enter" && results[idx]) go(results[idx]);
            else if (e.key === "Escape") { setOpen(false); ref.current?.blur(); }
          }}
          placeholder="Search"
          aria-label="Search containers"
          className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-ink outline-none placeholder:font-sans placeholder:text-slate"
          spellCheck={false}
          autoComplete="off"
        />
        <kbd className="hidden rounded-md border border-hairline bg-paper px-1.5 py-0.5 font-mono text-[10.5px] text-slate md:inline">/</kbd>
      </div>
      {open && q.trim() ? (
        <ul role="listbox" className="panel scroll-thin absolute left-0 right-0 top-12 z-50 max-h-[60dvh] overflow-y-auto p-1.5">
          {results.length === 0 ? <li className="px-3 py-3 text-[13px] text-slate">No container matches “{q}”.</li> : null}
          {results.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === idx}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); go(c); }}
                onMouseEnter={() => setIdx(i)}
                className={cn("flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left", i === idx ? "bg-sand" : "")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[13px] font-semibold text-ink">{fmtId(c.id)}</span>
                  <span className="block truncate text-[11.5px] text-slate">{c.sizeFt} ft {c.type} · {locText(c.location)}</span>
                </span>
                <StatusChip tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</StatusChip>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
