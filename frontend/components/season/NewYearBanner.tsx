import Link from "next/link";

/**
 * بانر الكريسماس ورأس السنة بالرئيسية (الموكاب ٣ «شمباني وذهب»، والمالك: «أريد كريسماس أكثر»).
 * شجرة كريسماس مرسومة بكرات حمراء وذهبية، هولي بالزاوية، وإطار ذهبي مزدوج مثل بطاقة معايدة.
 *
 * ⚠️ المالك 2026-11-30: الكلام «سنة سعيدة» مو «ميري كريسماس» (الزينة تبقى كريسماس).
 * WORLD FACT (L-02): the copy only claims what the storefront already says — name and college
 * embroidered in thread — and the button goes to the sashes. Hidden outside the season by CSS
 * (`.ny-only`, app/season.css), so server and client paint the same tree.
 */
export function NewYearBanner() {
  return (
    <section
      aria-label="سنة سعيدة"
      className="ny-only ny-banner relative mt-4 rounded-[18px] border-[1.5px] p-1.5"
      style={{ borderColor: "var(--ny-gold)" }}
    >
      <div className="relative flex items-center gap-3 overflow-hidden rounded-[13px] bg-beige ps-4">
        {/* هولي بالزاوية */}
        <svg aria-hidden viewBox="0 0 28 20" className="absolute -top-1 start-2 h-7 w-10 -rotate-12">
          <path d="M14 11C10 4 4 4 1.5 7c2 .3 2.5 1.6 1.6 2.8 1.6-.1 2.5 1 2 2.4C8 12.6 11 12.4 14 11z" fill="#23643f" />
          <path d="M14 11c4-7 10-7 12.5-4-2 .3-2.5 1.6-1.6 2.8-1.6-.1-2.5 1-2 2.4C20 12.6 17 12.4 14 11z" fill="#3d8a5c" />
          <circle cx="12.4" cy="12.6" r="2.3" fill="#c4262d" />
          <circle cx="15.8" cy="12.8" r="2.3" fill="#a51e24" />
          <circle cx="14" cy="15.6" r="2.3" fill="#c4262d" />
        </svg>

        <div className="min-w-0 flex-1 py-5 pt-7">
          <h2 className="font-display-ar text-[1.65rem] font-bold leading-[1.3] text-ink">
            سنة سعيدة
            <br />
            ودفعة 2027 أحلى
          </h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink-soft">
            وشاحك يتطرّز باسمك وكليتك بالخيط — مو طباعة.
          </p>
          <Link
            href="/shop?type=sash"
            className="btn-press mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-pill bg-orange-ink px-5 text-[14px] font-extrabold text-white"
          >
            صمّم وشاح دفعتك
          </Link>
        </div>

        {/* شجرة كريسماس */}
        <svg aria-hidden viewBox="0 0 110 160" className="h-[170px] w-[116px] shrink-0 self-end">
          <path d="M55 6l2.6 5.6 6.1.7-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.6-4.1 6.1-.7z" fill="#d2a249" />
          <path d="M55 24 L80 58 H66 L90 92 H74 L100 130 H10 L36 92 H20 L44 58 H30 Z" fill="#23643f" />
          <path d="M55 24 L80 58 H66 L90 92 H74 L100 130 H55 Z" fill="#1b5233" />
          {/* garland */}
          <path d="M38 62 Q56 72 74 58 M28 98 Q55 110 84 94" fill="none" stroke="#d2a249" strokeWidth="1.6" strokeDasharray="2 2.5" strokeLinecap="round" />
          {/* baubles */}
          <circle cx="46" cy="70" r="4.2" fill="#a51e24" />
          <circle cx="66" cy="64" r="3.4" fill="#d2a249" />
          <circle cx="38" cy="104" r="4.4" fill="#d2a249" />
          <circle cx="60" cy="108" r="4.6" fill="#a51e24" />
          <circle cx="80" cy="100" r="3.6" fill="#a51e24" />
          <circle cx="54" cy="86" r="3.2" fill="#c4262d" />
          <circle cx="44.6" cy="68.6" r="1.2" fill="#fff" opacity=".5" />
          <circle cx="58.6" cy="106.4" r="1.3" fill="#fff" opacity=".5" />
          {/* trunk + pot */}
          <rect x="49" y="130" width="12" height="10" fill="#7a4a2a" />
          <path d="M40 140 H70 L66 156 H44 Z" fill="#a51e24" />
          <rect x="40" y="140" width="30" height="3" fill="#d2a249" />
        </svg>
      </div>
    </section>
  );
}
