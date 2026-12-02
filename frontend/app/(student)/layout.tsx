import Link from "next/link";
import { StudentNav } from "@/components/StudentNav";
import { SplashIntro } from "@/components/SplashIntro";
import { DiscountPopup } from "@/components/DiscountPopup";
import { Onboarding } from "@/components/student/Onboarding";
import { FooterSignature } from "@/components/shop/FooterSignature";
import { SupportChat } from "@/components/shop/SupportChat";
import { SupportChatProvider } from "@/components/shop/SupportChatProvider";
import { SeasonLayer } from "@/components/season/SeasonLayer";

export default function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    /* `app-chrome` (globals.css): no text selection, no iOS long-press callout — the
       storefront is shipped as a WebView app and selectable text is the loudest "this is a
       website" tell. Scoped here, NOT on <body>, so /admin, /staff and /wholesaler keep
       selection: copying an order id or a phone number there is real work. */
    <div dir="rtl" lang="ar" className="app-chrome shop-paper min-h-dvh bg-cream pb-8">
      {/* Rendered outside <main> so fixed overlays anchor to the viewport,
          not to <main>'s transformed (animate-page-in) box. */}
      <SplashIntro />
      <Onboarding />
      <DiscountPopup />
      {/* ثيم الكريسماس: ثلج + زينة عشوائية، بس لمّا الموسم شغّال (lib/season.ts) */}
      <SeasonLayer />
      {/* One assistant conversation for the whole storefront. The provider renders no DOM of
          its own; it has to sit above BOTH the floating panel and <main> because the home
          page's «عندك سؤال؟» section is a second view of the same thread. */}
      <SupportChatProvider>
        {/* Fixed overlay — belongs beside the other fixed children, outside <main>, whose
            animate-page-in transform would otherwise become its containing block. */}
        <SupportChat />
        <StudentNav />
        {/* Phone-first but no longer caged at 512px — editorial grids engage on
            tablet/desktop while mobile stays a single calm column. */}
        <main className="mx-auto w-full max-w-lg px-4 py-6 animate-page-in md:max-w-3xl lg:max-w-6xl md:px-6 lg:px-8">
          {children}
        </main>
      </SupportChatProvider>
      {/* Clears the fixed bottom tab bar (56px + safe area) so the footer and
          any page's last row are never trapped underneath it. */}
      <footer
        className="border-t border-line px-4 py-10 sm:px-6"
        style={{ paddingBottom: "calc(6rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto max-w-2xl text-center">
          {/* الموسم: شجرة صغيرة وكومة هدايا وجرس فوق التوقيع — مخفية برّا الموسم (app/season.css) */}
          <svg aria-hidden="true" viewBox="0 0 200 74" className="ny-only mx-auto mb-4 h-[74px] w-[200px]">
            <path d="M100 4l2 4.3 4.7.5-3.5 3.2 1 4.6-4.2-2.4-4.2 2.4 1-4.6-3.5-3.2 4.7-.5z" fill="#d2a249" />
            <path d="M100 16 L116 38 H108 L122 58 H78 L92 38 H84 Z" fill="#23643f" />
            <circle cx="95" cy="36" r="2.4" fill="#a51e24" /><circle cx="106" cy="46" r="2.6" fill="#d2a249" /><circle cx="92" cy="52" r="2.6" fill="#a51e24" />
            <rect x="96" y="58" width="8" height="6" fill="#7a4a2a" />
            <g transform="translate(46 44)"><rect x="1" y="8" width="26" height="20" rx="2" fill="#a51e24" /><rect x="0" y="5" width="28" height="5" rx="1" fill="#c4262d" /><rect x="12.5" y="5" width="3" height="23" fill="#d2a249" /><path d="M14 5C10 0 5 1.5 6.5 4.5c.6 1 3.5.5 7.5.5zM14 5c4-5 9-3.5 7.5-.5-.6 1-3.5.5-7.5.5z" fill="#d2a249" /></g>
            <g transform="translate(126 50)"><rect x="1" y="6" width="22" height="16" rx="2" fill="#23643f" /><rect x="0" y="3.5" width="24" height="4" rx="1" fill="#3d8a5c" /><rect x="10.5" y="3.5" width="3" height="18.5" fill="#c4262d" /><path d="M12 3.5C9 0 5 1 6 3.4c.5.8 3 .1 6 .1zM12 3.5c3-3.5 7-2.5 6-.1-.5.8-3 .1-6 .1z" fill="#c4262d" /></g>
            <g transform="translate(152 40)"><path d="M12 4.5c-4 0-6 3.2-6 7v3.6L4 17.6h16l-2-2.5v-3.6c0-3.8-2-7-6-7z" fill="#d2a249" /><circle cx="12" cy="3.2" r="2" fill="#a51e24" /><circle cx="12" cy="19.8" r="1.9" fill="#b8862f" /></g>
            <g transform="translate(22 52) scale(.8)"><rect x="1" y="6" width="22" height="16" rx="2" fill="#d2a249" /><rect x="0" y="3.5" width="24" height="4" rx="1" fill="#e0b45e" /><rect x="10.5" y="3.5" width="3" height="18.5" fill="#a51e24" /></g>
            <path d="M10 70 H190" stroke="#d2a249" strokeWidth="1" strokeDasharray="2 3" />
          </svg>
          <p className="font-script text-3xl leading-none text-orange-ink">lolo shop</p>
          <p className="mx-auto mt-4 max-w-[40ch] text-sm leading-relaxed text-ink-soft">
            افضل اللحظات تطرز من اصحاب الخبرة{" "}
            <br />
            <a
              href="https://instagram.com/lolo_shop96"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-orange-ink underline underline-offset-2"
            >
              @lolo_shop96
            </a>
            .
          </p>
          <nav
            aria-label="روابط قانونية"
            className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs font-semibold text-muted"
          >
            <Link className="transition hover:text-orange-ink" href="/privacy">
              سياسة الخصوصية
            </Link>
            <Link className="transition hover:text-orange-ink" href="/terms">
              شروط الاستخدام
            </Link>
          </nav>
          <FooterSignature />
        </div>
      </footer>
    </div>
  );
}
