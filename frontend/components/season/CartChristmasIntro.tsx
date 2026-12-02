"use client";

/**
 * افتتاحية الكريسماس بالسلة (المالك 2026-11-30: «أغلب الطلاب عندهم طلب ومسجّلين، سوّيلهم intro
 * للكريسماس — بالسلة»). الطالب اللي عنده طلب يفتح السلة ويشوف «طلباتي»، فهنا أول شي يشوفه.
 *
 *   1. «✦ سنة سعيدة ✦ / 2027» يظهر، يرتفع ويختفي، والقسم ينطوي — مرة وحدة بالجلسة
 *      (نفس حركة الرئيسية، app/season.css → .ny-cart-intro / .ny-year).
 *   2. يبقى تحته كارت تهنئة باسمه ولولو بطاقية، طول الموسم.
 * كله مخفي برّا الموسم (`.ny-only`). ما يدّعي شي عن طلبه — تهنئة بس.
 */

import { useEffect, useState } from "react";
import { getUser } from "@/lib/auth";
import { LoloWithHat } from "./LoloWithHat";

const SEEN_KEY = "lolo-ny-cart-intro";

export function CartChristmasIntro() {
  // The cart renders this only after its own data loads (post-hydration), so reading storage in
  // the initializer cannot mismatch the server HTML.
  const [showIntro] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return !sessionStorage.getItem(SEEN_KEY);
    } catch {
      return false;
    }
  });
  const [name, setName] = useState("");

  useEffect(() => {
    const first = (getUser()?.name || "").trim().split(/\s+/)[0] || "";
    setName(first);
    if (showIntro) {
      try {
        sessionStorage.setItem(SEEN_KEY, "1");
      } catch {}
    }
  }, [showIntro]);

  return (
    <div className="ny-only">
      {showIntro && (
        <div className="ny-cart-intro" aria-hidden="true">
          <p className="pt-1 text-[13px] font-extrabold tracking-[0.1em] text-orange-ink">✦ سنة سعيدة ✦</p>
          <p
            className="ny-year font-display text-[84px] font-black leading-none"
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
      )}

      <div
        className="relative flex items-center gap-3 rounded-[16px] border-[1.5px] bg-beige px-4 py-3.5"
        style={{ borderColor: "var(--ny-gold)" }}
      >
        <LoloWithHat emotion="happy" size={56} float className="h-14 w-14" />
        <div className="min-w-0 flex-1">
          <p className="font-display-ar text-[1.15rem] font-bold leading-snug text-ink">
            سنة سعيدة{name ? ` يا ${name}` : ""}
          </p>
          <p className="mt-0.5 text-[13.5px] leading-relaxed text-ink-soft">كل عام وأنتم بخير — وسنة تخرّج حلوة بـ2027</p>
        </div>
        {/* شجرة صغيرة بالزاوية — بالفراغ، مو على الكلام */}
        <svg aria-hidden="true" viewBox="0 0 40 54" className="h-12 w-9 shrink-0">
          <path d="M20 2l1.6 3.4 3.7.4-2.8 2.5.8 3.7-3.3-1.9-3.3 1.9.8-3.7-2.8-2.5 3.7-.4z" fill="#d2a249" />
          <path d="M20 10 L30 24 H25 L34 38 H6 L15 24 H10 Z" fill="#23643f" />
          <circle cx="17" cy="23" r="1.8" fill="#a51e24" />
          <circle cx="24" cy="31" r="2" fill="#d2a249" />
          <circle cx="14" cy="34" r="1.9" fill="#a51e24" />
          <rect x="17" y="38" width="6" height="5" fill="#7a4a2a" />
          <path d="M12 43 H28 L26 52 H14 Z" fill="#a51e24" />
        </svg>
      </div>
    </div>
  );
}
