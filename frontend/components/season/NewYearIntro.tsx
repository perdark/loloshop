"use client";

/**
 * افتتاحية الرئيسية بالموسم (المالك 2026-11-30، الموكاب ٣): «✦ سنة سعيدة ✦ / 2027» يظهر،
 * يرتفع ويختفي، والقسم ينطوي فصورة الدفعة تصعد لمكانها — والثلج يبدأ بعدها.
 *
 * الحركة كلها CSS (app/season.css → .ny-intro / .ny-year) والعنصر مرسوم دائماً ومخفي خارج
 * الموسم (`.ny-only`)، فالخادم والعميل نفس الشجرة.
 * مرة وحدة بالجلسة: بعد ما تخلص نحط `data-lolo-intro-seen` على <html> (بعد الطيّ، فما يقفز شي)
 * ونحفظها بـsessionStorage حتى سكربت الرأس يخفيها قبل الرسم بالتحميلة الجاية.
 */

import { useEffect } from "react";
import { INTRO_SEEN_KEY, SPLASH_MS } from "@/lib/season-boot";

const INTRO_MS = 3300; // nyCollapse ends at 2.4s + 0.75s

export function NewYearIntro() {
  useEffect(() => {
    const d = document.documentElement;
    if (d.dataset.loloIntroSeen !== undefined) return;
    // The store's splash (SplashIntro) covers the first ~2.7s of a session; the CSS waits for it
    // (`data-lolo-splash` → --ny-wait), so the "seen" mark must wait the same amount.
    const wait = d.dataset.loloSplash !== undefined ? SPLASH_MS : 0;
    const t = window.setTimeout(() => {
      d.dataset.loloIntroSeen = "";
      try {
        sessionStorage.setItem(INTRO_SEEN_KEY, "1");
      } catch {}
    }, INTRO_MS + wait);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div className="ny-only ny-intro pb-8" aria-hidden="true">
      {/* pb-8: CohortProof atTop pulls itself up with -mt-6, which otherwise covers the year */}
      <p className="pt-2 text-[13px] font-extrabold tracking-[0.1em] text-orange-ink">✦ سنة سعيدة ✦</p>
      <p
        className="ny-year font-display text-[92px] font-black leading-none"
        style={{
          background: "linear-gradient(180deg, oklch(0.86 0.1 88), oklch(0.62 0.12 70) 55%, oklch(0.8 0.1 85))",
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
        }}
      >
        2027
      </p>
    </div>
  );
}
