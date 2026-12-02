"use client";

// مفتاح ثيم رأس السنة (lib/season.ts · backend/lib/seasonTheme.js) — شمباني وذهب.
// تلقائي = يشتغل لحاله 15/12 وينطفي بعد 7/1. الإجبار للمعاينة أو للتمديد.

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  getSeasonTheme,
  updateSeasonTheme,
  type SeasonMode,
  type SeasonTheme,
} from "@/lib/season";

const OPTIONS: { mode: SeasonMode; label: string; hint: string }[] = [
  { mode: "auto", label: "تلقائي", hint: "يشتغل لحاله من 15 كانون الأول لحد 7 كانون الثاني" },
  { mode: "on", label: "شغّال", hint: "مفروض هسه — للمعاينة أو لتمديد الموسم" },
  { mode: "off", label: "مطفي", hint: "المتجر بألوانه العادية حتى داخل الموسم" },
];

export function SeasonControl() {
  const [cfg, setCfg] = useState<SeasonTheme | null>(null);
  const [saving, setSaving] = useState<SeasonMode | null>(null);

  useEffect(() => {
    getSeasonTheme()
      .then(setCfg)
      .catch(() => toast.error("تعذر تحميل إعداد الثيم"));
  }, []);

  async function save(mode: SeasonMode) {
    if (!cfg || saving || mode === cfg.mode) return;
    setSaving(mode);
    try {
      const updated = await updateSeasonTheme(mode);
      setCfg(updated);
      toast.success(updated.active ? "ثيم رأس السنة شغّال بالمتجر" : "ثيم رأس السنة مطفي");
    } catch {
      toast.error("تعذر حفظ الإعداد");
    } finally {
      setSaving(null);
    }
  }

  return (
    <section dir="rtl" lang="ar" className="rounded-2xl border border-ink/10 bg-beige p-6 sm:p-7">
      <h2 className="mb-1.5 font-display text-xl font-bold tracking-tight text-ink">ثيم رأس السنة ✨</h2>
      <p className="mb-5 text-xs text-ink/50">
        ثلج يطيح وألوان شمباني وذهب وبانر بالرئيسية، بمتجر الطلاب بس — الإدارة والموظفين ما يتغيّرون. الطلاب يشوفون التغيير
        بأول فتحة للتطبيق بعدها.
      </p>

      {!cfg ? (
        <div className="skeleton h-32 w-full rounded-xl" />
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">
            الحالة الآن:{" "}
            <span className={cfg.active ? "text-orange-ink" : "text-ink/60"}>
              {cfg.active ? "شغّال بالمتجر" : "مطفي"}
            </span>
          </p>
          <div role="radiogroup" aria-label="وضع ثيم رأس السنة" className="grid gap-2">
            {OPTIONS.map((o) => {
              const on = cfg.mode === o.mode;
              return (
                <button
                  key={o.mode}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={!!saving}
                  onClick={() => save(o.mode)}
                  className={`flex min-h-[52px] flex-col items-start justify-center rounded-xl border px-4 py-2.5 text-start transition-colors disabled:opacity-60 ${
                    on ? "border-orange-ink bg-orange-ink/5" : "border-ink/10 bg-white/60 hover:border-ink/25"
                  }`}
                >
                  <span className="text-sm font-semibold text-ink">
                    {saving === o.mode ? "جاري الحفظ…" : o.label}
                  </span>
                  <span className="text-xs text-ink/50">{o.hint}</span>
                </button>
              );
            })}
          </div>

        </div>
      )}
    </section>
  );
}
