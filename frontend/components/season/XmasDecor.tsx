"use client";

// زينة رأس السنة العشوائية — نفس قاعدة غراند لايان (ny-decor.tsx، المالك 2026-11-30):
// «لا تخليهم بنمط ثابت، ومو فوق الكلام». بكل شاشة يختار 2–5 بطاقات/أزرار عشوائياً
// (وحدة بالأكثر من كل مجموعة) ويحط عليها `data-xmas-*`، والرسم كله CSS بـglobals.css:
// القطعة تقعد على **الحافة العليا** نصها برّا — فما تغطي نص ولا صورة.
//
// ⚠️ صفات data وبس، مو `style`: React ما يمسح صفة ما يعرفها.
// ⚠️ يتخطّى العناصر absolute/fixed/sticky، واللي تقص (overflow)، واللي إلها ::before.

import { useEffect } from "react";
import { usePathname } from "next/navigation";

// ⛔ «مو على الكلام» — بطاقات بس (القطعة على حافتها العليا فوق الصورة/الإطار). الأزرار انشالت:
//    زر 44px والقطعة 18px، فكانت تقعد على الكتابة.
const TARGETS = ".tile-press, .rounded-2xl.border, .rounded-3xl.border";
// ✏️ المالك 2026-11-30: «أريد كريسماس أكثر» + «ضيف أجراس وهدايا وزينة بالأماكن الفاضية».
//    (الأجراس والهدايا **ثابتة** هنا — «لا تطيّح هدايا وأجراس» يخص الثلج.)
const KINDS = ["holly", "bauble", "star", "bow", "gift", "gift2", "bell"] as const;
const ATTRS = ["data-xmas-orn", "data-xmas-side", "data-xmas-pos", "data-xmas-size", "data-xmas-tilt", "data-xmas-delay", "data-xmas-rel"];

const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

function clear() {
  document.querySelectorAll("[data-xmas-orn]").forEach((el) => ATTRS.forEach((a) => el.removeAttribute(a)));
}

function eligible(el: Element): boolean {
  if (el.closest("header, nav, [role='dialog']")) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 60 || r.height < 30) return false;
  const cs = getComputedStyle(el);
  if (cs.position !== "static" && cs.position !== "relative") return false;
  if (cs.overflow !== "visible") return false;
  if (getComputedStyle(el, "::before").content !== "none") return false;
  const p = el.parentElement;
  if (p) {
    const pc = getComputedStyle(p);
    if ((pc.overflowX !== "visible" || pc.overflowY !== "visible") && r.top - p.getBoundingClientRect().top < 14) return false;
  }
  return true;
}

function decorate() {
  if (document.documentElement.dataset.loloSeason !== "newyear") return;
  const app = document.querySelector(".app-chrome main") ?? document.querySelector(".app-chrome");
  if (!app) return;
  const all = Array.from(app.querySelectorAll(TARGETS)).filter(eligible);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  // وحدة على الأقل بالشاشة الأولى — بلاها الزينة كلها ممكن تطيح تحت ومحد يشوفها
  const first = all.findIndex((el) => {
    const t = el.getBoundingClientRect().top;
    return t > 80 && t < window.innerHeight - 140;
  });
  if (first > 0) [all[0], all[first]] = [all[first], all[0]];
  const want = Math.min(5, Math.max(2, Math.round(all.length * 0.3)));
  const parents = new Set<Element | null>();
  let n = 0, lastKind = "";
  for (const el of all) {
    if (n >= want) break;
    if (parents.has(el.parentElement)) continue;
    parents.add(el.parentElement);
    let kind: string = pick(KINDS);
    if (kind === lastKind) kind = pick(KINDS);
    lastKind = kind;
    if (getComputedStyle(el).position === "static") el.setAttribute("data-xmas-rel", "");
    el.setAttribute("data-xmas-orn", kind);
    el.setAttribute("data-xmas-side", Math.random() < 0.5 ? "s" : "e");
    el.setAttribute("data-xmas-pos", pick(["1", "2", "3"]));
    el.setAttribute("data-xmas-size", pick(["1", "2", "2", "3"]));
    el.setAttribute("data-xmas-tilt", pick(["1", "2", "3", "4"]));
    el.setAttribute("data-xmas-delay", pick(["1", "2", "3"]));
    n++;
  }
}

export function XmasDecor() {
  const path = usePathname();

  useEffect(() => {
    clear();
    const t = setTimeout(decorate, 500);
    // شاشات تتبدّل بلا تنقّل (تحميل الكتالوج، الفلاتر): لو الزينة راحت، اختار من جديد
    let deb = 0;
    const mo = new MutationObserver(() => {
      clearTimeout(deb);
      deb = window.setTimeout(() => {
        const live = Array.from(document.querySelectorAll("[data-xmas-orn]")).filter((e) => e.isConnected);
        if (live.length < 2) { clear(); decorate(); }
      }, 700);
    });
    const app = document.querySelector(".app-chrome main");
    if (app) mo.observe(app, { childList: true, subtree: true });
    return () => { clearTimeout(t); clearTimeout(deb); mo.disconnect(); clear(); };
  }, [path]);

  return null;
}
