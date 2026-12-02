"use client";

// طبقة ثيم رأس السنة بمتجر الطلاب (lib/season.ts).
// سكربت الرأس قرر قبل الرسم؛ هنا نسأل الخادم مرة وحدة ونصحّح، ونحفظ الوضع بالجهاز
// حتى التحميلة الجاية ما تومض. الثلج والزينة يتركّبون بس لمّا الثيم شغّال.

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { applySeason, getSeasonTheme, isSeasonOn, SEASON_STORAGE_KEY } from "@/lib/season";
import { XmasSnow } from "./XmasSnow";
import { XmasDecor } from "./XmasDecor";
import { SPLASH_MS } from "@/lib/season-boot";

export function SeasonLayer() {
  const [on, setOn] = useState(false);
  // أول زيارة للرئيسية: الثلج يستنّى افتتاحية «2027» تخلص (NewYearIntro، ~3.2 ث).
  // + the store's splash when it is showing this session (it covers the intro).
  const [snowDelay] = useState(() => {
    if (typeof document === "undefined") return 0.2;
    const d = document.documentElement.dataset;
    const splash = d.loloSplash !== undefined ? SPLASH_MS / 1000 : 0;
    return (d.loloIntroSeen === undefined ? 3.2 : 0.2) + splash;
  });
  const path = usePathname();

  useEffect(() => {
    setOn(isSeasonOn());
    let cancelled = false;
    getSeasonTheme()
      .then((s) => {
        if (cancelled) return;
        try {
          // auto ما ينحفظ كقيمة: السكربت يحسب النافذة بنفسه، فالإطفاء بـ8/1 يصير لحاله.
          if (s.mode === "auto") localStorage.removeItem(SEASON_STORAGE_KEY);
          else localStorage.setItem(SEASON_STORAGE_KEY, s.mode);
        } catch {}
        applySeason(s.active);
        setOn(s.active);
      })
      .catch(() => {}); // زينة — لو الطلب فشل نبقى على قرار السكربت
    return () => {
      cancelled = true;
    };
  }, []);

  if (!on) return null;
  return (
    <>
      <XmasSnow delay={path === "/" ? snowDelay : 0.2} />
      <XmasDecor />
    </>
  );
}
