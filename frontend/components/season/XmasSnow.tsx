"use client";

// ثلج الموسم — منقول من ختونة (khatuna wt/xmas components/store/season-snow.tsx، 776 v4) على طلب
// المالك 2026-11-30: «أريد ثلج مثل ختونة».
//   • التساقط: canvas واحد ثابت فوق الشاشة. الرئيسية: الشاشة كلها؛ باقي الشاشات: شريط خفيف تحت
//     الترويسة بس. 5 أحجام، البعيدة أصغر وأبطأ وأشفّ، تمايل بموجتين + هبّة ريح ويا السكرول.
//   • التراكم (الرئيسية): بطاقة الموسم (.ny-banner) إلها canvas صغير قبلها بالصفحة (SnowPileSlot)
//     فيتسكرل وياها بالضبط. الكومة خريطة ارتفاعات تلف ويا الزاوية المدوّرة وتخلص بنعومة على الجانبين،
//     والندفة تقعد شوية وتذوب بيها.
// ⚠️ الفرق عن ختونة: هناك الحاوية تتسكرل، هنا **الصفحة** (window) — السكرول يتقرا من scrollY.
// ⛔ المالك: «لا تطيّح هدايا وأجراس» — ندف بس تطيح (الأجراس والهدايا زينة ثابتة، XmasDecor).
// ضد التعليگ على أندرويد الضعيف: 30 إطار/ث، بلا shadowBlur، بلا قياس DOM بكل إطار (قياس كل نص ثانية
// + فرق السكرول)، الكومة تنرسم بس لما تتغير، يوگف لما التطبيق بالخلفية. reduced-motion ← بلا تساقط.

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

type Flake = { x: number; y: number; s: number; z: number; vy: number; a1: number; a2: number; p1: number; p2: number; w1: number; w2: number };
type Settled = { u: number; s: number; age: number; life: number };
type Pile = {
  key: string;
  el: Element;
  wrap: HTMLDivElement;
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  top: number; // أعلى البطاقة بإحداثيات الشاشة (يتحدث بالقياس + فرق السكرول)
  l: number;
  w: number;
  rad: number;
  settled: Settled[];
  dirty: boolean;
};

const CAP_TARGETS = ".ny-banner";
const COLS = 64;
const MAX_H = 13;
const PAD = 4;
const FPS = 30;
const BAND_H = 170;
const SHADE = "120,20,30"; // أحمر الموسم — ظل الندفة والكومة
// يبقى التراكم لما ترجع للرئيسية
const heights = new Map<string, Float32Array>();
const heightsOf = (k: string) => {
  let p = heights.get(k);
  if (!p) {
    p = new Float32Array(COLS);
    const a = Math.random() * 6, b = Math.random() * 6;
    for (let i = 0; i < COLS; i++) p[i] = 3.4 + Math.sin(i * 0.34 + a) * 1 + Math.sin(i * 1.1 + b) * 0.5;
    heights.set(k, p);
  }
  return p;
};

// ندفة: نواة بيضة + هالة ناعمة + ظل أحمر خفيف (مرسومة مرة وحدة)
function sprite(r: number, soft: boolean) {
  const m = Math.ceil(r * 2 + 3);
  const c = document.createElement("canvas");
  c.width = c.height = m * 2;
  const g = c.getContext("2d")!;
  g.fillStyle = `rgba(${SHADE},0.16)`;
  g.beginPath();
  g.arc(m + 0.5, m + 0.8, r * 1.15, 0, Math.PI * 2);
  g.fill();
  const gr = g.createRadialGradient(m, m, 0, m, m, r * 2);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(soft ? 0.25 : 0.45, "rgba(255,255,255,0.95)");
  gr.addColorStop(soft ? 0.6 : 0.62, "rgba(255,255,255,0.45)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.beginPath();
  g.arc(m, m, r * 2, 0, Math.PI * 2);
  g.fill();
  return c;
}

export function XmasSnow({ delay = 0.2 }: { delay?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const path = usePathname();
  const full = path === "/";

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    let W = 0, H = 0;
    const resize = () => {
      W = window.innerWidth;
      H = full ? window.innerHeight : BAND_H;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const radii = [1.3, 1.8, 2.3, 2.9, 3.6];
    const sprites = radii.map((r, i) => sprite(r, i < 2));

    // ── الكومات ──────────────────────────────────────────────────────────────
    const piles: Pile[] = [];
    const sideDepth = (p: Pile) => Math.min(p.rad * 0.8, 16);
    const cvH = (p: Pile) => MAX_H + PAD + sideDepth(p) + 3;
    const edgeY = (p: Pile, x: number) => {
      const e = Math.min(x, p.w - x);
      if (e >= p.rad) return 0;
      const d = p.rad - Math.max(0, e);
      return p.rad - Math.sqrt(Math.max(0, p.rad * p.rad - d * d));
    };
    const cap = (p: Pile, x: number) => {
      const ey = edgeY(p, x);
      const side = Math.max(0, 1 - ey / sideDepth(p));
      const u = x / p.w;
      const mid = 1 - Math.pow(Math.abs(u - 0.5) * 2, 4) * 0.25;
      return MAX_H * mid * Math.pow(side, 0.8);
    };

    const place = (p: Pile) => {
      const wr = p.wrap.getBoundingClientRect();
      const r = p.el.getBoundingClientRect();
      p.top = r.top;
      p.l = r.left;
      const w = Math.round(r.width);
      const h = Math.round(cvH(p));
      if (w !== p.w || p.cv.height !== Math.round(h * dpr)) {
        p.w = w;
        p.cv.width = Math.round(w * dpr);
        p.cv.height = Math.round(h * dpr);
        p.cv.style.width = `${w}px`;
        p.cv.style.height = `${h}px`;
        p.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        p.dirty = true;
      }
      p.cv.style.left = `${r.left - wr.left}px`;
      p.cv.style.top = `${r.top - wr.top - (MAX_H + PAD)}px`;
    };

    // الكومات: canvas مرسوم من React (SnowPileSlot) قبل كل بطاقة — ما نضيف ولا نشيل عناصر من شجرة React
    const collect = () => {
      if (!full) return;
      const found: { el: Element; c: HTMLCanvasElement }[] = [];
      document.querySelectorAll(".ny-snow-pile > canvas").forEach((c) => {
        const el = c.parentElement?.nextElementSibling;
        if (el && el.matches(CAP_TARGETS) && (el as HTMLElement).offsetHeight > 0) found.push({ el, c: c as HTMLCanvasElement });
      });
      for (let i = piles.length - 1; i >= 0; i--) {
        if (!found.some((f) => f.c === piles[i].cv) || !piles[i].cv.isConnected) piles.splice(i, 1);
      }
      for (const { el, c } of found) {
        let p = piles.find((q) => q.cv === c);
        if (!p) {
          c.style.cssText = "position:absolute;pointer-events:none";
          p = { key: "banner", el, wrap: c.parentElement as HTMLDivElement, cv: c, ctx: c.getContext("2d")!, top: 0, l: 0, w: 0, rad: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, settled: [], dirty: true };
          piles.push(p);
          if (reduce) { const hh = heightsOf(p.key); if (hh[0] < MAX_H * 0.5) hh.fill(MAX_H * 0.5); }
        }
        place(p);
        if (p.dirty) drawPile(p);
      }
    };

    const drawPile = (p: Pile) => {
      const g = p.ctx;
      const hh = heightsOf(p.key);
      const h = cvH(p);
      const base = MAX_H + PAD;
      g.clearRect(0, 0, p.w, h);
      const N = 96;
      const xs: number[] = [], top: number[] = [], bot: number[] = [];
      for (let i = 0; i <= N; i++) {
        const x = (i / N) * p.w;
        const u = x / p.w;
        const fi = u * (COLS - 1), i0 = Math.floor(fi), i1 = Math.min(COLS - 1, i0 + 1), t = fi - i0;
        const raw = hh[i0] * (1 - t) + hh[i1] * t;
        const hv = Math.min(raw, cap(p, x));
        const ey = base + edgeY(p, x);
        xs.push(x); bot.push(ey + 0.5); top.push(ey - hv);
      }
      const shape = () => {
        g.beginPath();
        g.moveTo(xs[0], bot[0]);
        for (let i = 1; i <= N; i++) {
          const mx = (xs[i - 1] + xs[i]) / 2, my = (top[i - 1] + top[i]) / 2;
          g.quadraticCurveTo(xs[i - 1], top[i - 1], mx, my);
        }
        g.lineTo(xs[N], top[N]);
        for (let i = N; i >= 0; i--) g.lineTo(xs[i], bot[i]);
        g.closePath();
      };
      // ظل ناعم (مرتين بإزاحة بدل shadowBlur الغالي)
      g.save();
      g.translate(0, 1.6);
      shape();
      g.fillStyle = `rgba(${SHADE},0.13)`;
      g.fill();
      g.translate(0, -0.8);
      shape();
      g.fillStyle = `rgba(${SHADE},0.12)`;
      g.fill();
      g.restore();
      shape();
      const gr = g.createLinearGradient(0, base - MAX_H, 0, base + sideDepth(p));
      gr.addColorStop(0, "#ffffff");
      gr.addColorStop(0.5, "#fbfcff");
      gr.addColorStop(1, "#dde3ee");
      g.fillStyle = gr;
      g.fill();
      g.strokeStyle = `rgba(${SHADE},0.16)`;
      g.lineWidth = 0.7;
      g.stroke();
      for (const st of p.settled) {
        const x = st.u * p.w;
        const fi = st.u * (COLS - 1);
        const hv = Math.min(hh[Math.round(fi)], cap(p, x));
        const k = 1 - st.age / st.life;
        const spr = sprites[st.s];
        const d = (spr.width / 2) * (0.6 + 0.4 * k);
        g.globalAlpha = Math.max(0, Math.min(1, k * 1.4));
        g.drawImage(spr, x - d / 2, base + edgeY(p, x) - hv - d * 0.4, d, d);
      }
      g.globalAlpha = 1;
      p.dirty = false;
    };

    const deposit = (p: Pile, u: number, amt: number) => {
      const hh = heightsOf(p.key);
      const ci = u * (COLS - 1);
      for (let i = Math.max(0, Math.floor(ci - 3)); i <= Math.min(COLS - 1, Math.ceil(ci + 3)); i++) {
        const d = i - ci;
        hh[i] = Math.min(cap(p, (i / (COLS - 1)) * p.w) + 0.5, hh[i] + amt * Math.exp(-(d * d) / 2.4));
      }
      p.dirty = true;
    };
    const relax = (hh: Float32Array) => {
      for (let i = 1; i < COLS - 1; i++) {
        const avg = (hh[i - 1] + hh[i + 1]) / 2;
        if (hh[i] > avg + 1.1) { const m = (hh[i] - avg - 1.1) * 0.5; hh[i] -= m; hh[i - 1] += m / 2; hh[i + 1] += m / 2; }
      }
    };

    collect();
    const ct = window.setInterval(collect, 500);

    if (reduce) {
      return () => window.clearInterval(ct);
    }

    // ── التساقط ──────────────────────────────────────────────────────────────
    const count = full ? Math.min(56, Math.round(W / 7)) : 20;
    const mk = (anyY: boolean): Flake => {
      const z = Math.pow(Math.random(), 1.6); // أغلبها بعيدة، القريبة قليلة
      return {
        x: Math.random() * W,
        y: anyY ? Math.random() * H : -10 - Math.random() * 40,
        s: Math.min(4, Math.floor(z * 5)),
        z,
        vy: 9 + z * 26 + Math.random() * 4,
        a1: 4 + Math.random() * 10 * (0.5 + z),
        a2: 1.5 + Math.random() * 3,
        p1: Math.random() * Math.PI * 2,
        p2: Math.random() * Math.PI * 2,
        w1: 0.35 + Math.random() * 0.5,
        w2: 1.3 + Math.random() * 1.2,
      };
    };
    const flakes: Flake[] = Array.from({ length: count }, () => mk(true));

    // السكرول: الصفحة نفسها (window). الفرق يحرّك الندف والكومات بلا قياس DOM، ويهب ريح.
    let lastY = window.scrollY;
    let shift = 0, wind = 0, scrollQuietAt = 0;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      if (Math.abs(dy) > 400) return; // قفزة (رجوع لمكان محفوظ) مو سحب
      shift += dy;
      for (const p of piles) p.top -= dy;
      wind = Math.max(-40, Math.min(40, wind + dy * 0.5));
      scrollQuietAt = performance.now() + 250;
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    let raf = 0, last = performance.now(), acc = 0, relaxT = 0;
    const t0 = last;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      acc += now - last;
      last = now;
      if (acc < 1000 / FPS - 2) return;
      const dt = Math.min(0.07, acc / 1000);
      acc = 0;
      const tt = (now - t0) / 1000;
      const sh = shift; shift = 0;
      wind *= Math.pow(0.2, dt);
      ctx.clearRect(0, 0, W, H);
      const quiet = now > scrollQuietAt;

      relaxT += dt;
      if (relaxT > 0.3) { relaxT = 0; for (const p of piles) { relax(heightsOf(p.key)); p.dirty = true; } }

      for (const p of piles) {
        for (let i = p.settled.length - 1; i >= 0; i--) {
          const st = p.settled[i];
          st.age += dt;
          p.dirty = true;
          if (st.age >= st.life) { deposit(p, st.u, 0.9 + st.s * 0.25); p.settled.splice(i, 1); }
        }
        if (p.dirty && p.top > -60 && p.top < H + 20) drawPile(p);
      }

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const py = f.y;
        f.y += f.vy * dt - sh * (0.25 + f.z * 0.4);
        f.x += wind * (0.3 + f.z) * dt;
        const x = f.x + Math.sin(tt * f.w1 + f.p1) * f.a1 + Math.sin(tt * f.w2 + f.p2) * f.a2;
        // نزلت على كومة؟ (القريبة بس، ومو وقت السكرول)
        if (full && quiet && f.z > 0.45) {
          let hit = false;
          for (const p of piles) {
            const lx = x - p.l;
            if (lx <= 2 || lx >= p.w - 2) continue;
            const u = lx / p.w;
            const surf = p.top + edgeY(p, lx) - Math.min(heightsOf(p.key)[Math.round(u * (COLS - 1))], cap(p, lx));
            if (py < surf && f.y >= surf && p.top > 50) {
              if (p.settled.length < 10) p.settled.push({ u, s: f.s, age: 0, life: 1.4 + Math.random() * 1.6 });
              Object.assign(f, mk(false));
              hit = true;
              break;
            }
          }
          if (hit) continue;
        }
        if (f.y > H + 10) Object.assign(f, mk(false));
        else if (f.y < -50) f.y += H + 50;
        if (f.x < -20) f.x += W + 40;
        else if (f.x > W + 20) f.x -= W + 40;
        let a = 0.5 + f.z * 0.5;
        if (!full) a *= Math.max(0, 1 - f.y / H) * 1.3;
        if (a <= 0.02) continue;
        ctx.globalAlpha = Math.min(1, a);
        const s = sprites[f.s];
        const d = s.width / 2;
        ctx.drawImage(s, x - d / 2, f.y - d / 2, d, d);
      }
      ctx.globalAlpha = 1;
    };
    const start = () => { if (!raf) { last = performance.now(); acc = 0; raf = requestAnimationFrame(frame); } };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", onVis);
    const onResize = () => { resize(); collect(); };
    window.addEventListener("resize", onResize);
    start();
    return () => {
      stop();
      window.clearInterval(ct);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("resize", onResize);
      for (const p of piles) p.ctx.clearRect(0, 0, p.cv.width, p.cv.height);
    };
  }, [full]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="xmas-snow"
      style={{
        ["--snow-delay" as string]: `${delay}s`,
        // باقي الشاشات: شريط تحت الترويسة بس (مثل ختونة)
        top: full ? 0 : "calc(env(safe-area-inset-top, 0px) + 56px)",
        bottom: "auto",
      }}
    />
  );
}
