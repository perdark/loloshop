"use client";

/**
 * «اسأل لولو» — a small corner button that opens a popover of fixed questions. Lolo only
 * answers; it never moves a piece or opens a screen. Answers come from lib/prep-lolo.ts.
 * Built on UI SDK's Popover (focus trap, Escape, outside-press and placement are its job).
 */

import { useState } from "react";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { LoloFace } from "@/components/shop/LoloFace";
import { LOLO_QUESTIONS, answerLolo, type LoloQuestion, type PrepSnapshot } from "@/lib/prep-lolo";

export function LoloAsk({ snapshot }: { snapshot: PrepSnapshot | null }) {
  const [asked, setAsked] = useState<LoloQuestion | null>(null);

  return (
    <Popover>
      <PopoverTrigger
        aria-label="اسأل لولو"
        className="safe-bottom fixed bottom-4 start-4 z-30 flex h-14 items-center gap-2 rounded-full border border-orange-ink/30 bg-surface ps-2 pe-4 text-sm font-semibold text-orange-ink shadow-[var(--shadow-float)] transition-transform active:scale-95 data-[open]:bg-orange-ink data-[open]:text-white lg:bottom-8 lg:start-auto lg:end-8"
      >
        <LoloFace size={32} alt="" />
        اسأل لولو
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={10}
        collisionPadding={12}
        className="z-40 w-[min(22rem,calc(100vw-2rem))] rounded-3xl border border-line bg-cream p-4 shadow-[var(--shadow-pop)] outline-none [transform-origin:var(--transform-origin)]"
        dir="rtl"
      >
        <PopoverTitle className="font-display text-base font-bold text-ink">
          شنو تحتاج تعرف؟
        </PopoverTitle>
        <div className="mt-3 flex flex-wrap gap-2">
          {LOLO_QUESTIONS.map((q) => (
            <button
              key={q.key}
              type="button"
              onClick={() => setAsked(q.key)}
              aria-pressed={asked === q.key}
              className={`min-h-10 rounded-full border px-3 text-xs font-semibold transition-colors ${
                asked === q.key
                  ? "border-orange-ink bg-orange-ink/10 text-orange-ink"
                  : "border-line bg-surface text-ink-soft hover:border-orange-ink/40"
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>
        <p
          className="mt-3 min-h-12 rounded-2xl bg-surface-sink px-3 py-2.5 text-sm leading-relaxed text-ink"
          aria-live="polite"
        >
          {asked ? answerLolo(asked, snapshot) : "اختار سؤال وأجاوبك من أرقام هالشاشة."}
        </p>
      </PopoverContent>
    </Popover>
  );
}
