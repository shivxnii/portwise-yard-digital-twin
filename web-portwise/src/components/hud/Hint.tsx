import type { ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { GLOSSARY, type GlossaryKey } from "@/yard/glossary";

/** A word with a dotted underline that explains itself on hover, focus or tap. */
export function Term({ k, children, className }: { k: GlossaryKey; children?: ReactNode; className?: string }) {
  const g = GLOSSARY[k];
  return (
    <Popover>
      <PopoverTrigger type="button" className={cn("cursor-help rounded-sm underline decoration-dotted decoration-slate/60 underline-offset-[3px] outline-none focus-visible:ring-2 focus-visible:ring-signal/40", className)}>
        {children ?? g.term}
      </PopoverTrigger>
      <PopoverContent side="top" collisionPadding={12} className="w-[min(300px,calc(100vw-24px))] rounded-[12px] border-hairline bg-paper p-3 shadow-lift">
        <p className="text-[12.5px] font-bold text-ink">{g.term}</p>
        <p className="mt-1 text-[12.5px] leading-snug text-slate">{g.plain}</p>
      </PopoverContent>
    </Popover>
  );
}

/** A small round "?" that explains a term or a whole section. */
export function Hint({ k, text, label }: { k?: GlossaryKey; text?: string; label?: string }) {
  const g = k ? GLOSSARY[k] : null;
  return (
    <Popover>
      <PopoverTrigger type="button" aria-label={`What is ${label ?? g?.term ?? "this"}?`} className="inline-grid h-5 w-5 place-items-center rounded-full align-middle text-slate/70 outline-none transition-colors hover:text-signal focus-visible:ring-2 focus-visible:ring-signal/40">
        <CircleHelp className="h-4 w-4" />
      </PopoverTrigger>
      <PopoverContent side="top" collisionPadding={12} className="w-[min(300px,calc(100vw-24px))] rounded-[12px] border-hairline bg-paper p-3 shadow-lift">
        {g ? <p className="text-[12.5px] font-bold text-ink">{g.term}</p> : null}
        <p className={cn("text-[12.5px] leading-snug text-slate", g && "mt-1")}>{text ?? g?.plain}</p>
      </PopoverContent>
    </Popover>
  );
}
