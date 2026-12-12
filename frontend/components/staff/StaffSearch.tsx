"use client";

/**
 * «وين الطلب؟» — one search box for the whole production line, reachable from every staff screen.
 *
 * ── WHY ──────────────────────────────────────────────────────────────────────
 * Dark, 2026-12-12: «البحث عن طلب يطول». Before this, finding a piece meant guessing its stage:
 * /staff filters only the ~500 rows it loaded, inside the current tab, and /staff/queue hides
 * delivered rows unless that stage is picked. Prod usage for the 30 days before showed about
 * 29k order-page opens against 14k moves — most opens are lookups, so the lookup is the thing
 * to make fast.
 *
 * ── HOW ──────────────────────────────────────────────────────────────────────
 * · GET /production/search (backend/lib/queueView.js → buildSearchHits): every stage the caller
 *   may see, delivered included, same matcher as the queue box, capped at 20 with the true total.
 *   Access is still the backend's call — this component never filters by role.
 * · Opened by the button in the sidebar / mobile header, by Ctrl+K (⌘K), or by "/" when the
 *   focus is not already in a field. Buttons talk to the one mounted panel through the
 *   `lolo:staff-search` window event, so there is never a second copy of the state.
 * · 250 ms debounce + AbortController: a slow answer for "مح" can never overwrite the answer for
 *   "محمد" that came back first.
 * · Phone numbers are NOT searchable: queue rows carry no phone. Adding it means widening the
 *   queue projection, which every staff type receives — a separate decision.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { SearchField } from "@/components/ui/SearchField";
import { ORDER_STATUS_LABELS } from "@/lib/constants";
import { searchLine, type LineSearchHit } from "@/lib/staff";

export const STAFF_SEARCH_EVENT = "lolo:staff-search";

export function openStaffSearch() {
  window.dispatchEvent(new Event(STAFF_SEARCH_EVENT));
}

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "done"; hits: LineSearchHit[]; total: number };

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/** Where the piece belongs: the rep's batch, or the student's university and department. */
function placeLine(h: LineSearchHit): string {
  if (h.wholesaler_name) {
    return h.batch_name ? `${h.wholesaler_name} · ${h.batch_name}` : h.wholesaler_name;
  }
  return [h.university_name, h.department].filter(Boolean).join(" · ");
}

export function StaffSearch() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    abortRef.current?.abort();
  }, []);

  // Openers: the buttons' window event, Ctrl/⌘+K anywhere, "/" outside a field.
  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
        return;
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener(STAFF_SEARCH_EVENT, onOpen);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(STAFF_SEARCH_EVENT, onOpen);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  // Navigating away (a result was tapped, or the back swipe) closes the panel.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    abortRef.current?.abort();
    const term = q.trim();
    if (!open || term.length < MIN_CHARS) {
      setState({ kind: "idle" });
      return;
    }
    setState({ kind: "loading" });
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const t = window.setTimeout(() => {
      searchLine(term, ctrl.signal)
        .then((r) => {
          if (!ctrl.signal.aborted) setState({ kind: "done", hits: r.data, total: r.total });
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setState({ kind: "error" });
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [q, open]);

  const from = encodeURIComponent(pathname || "/staff");

  return (
    <Modal open={open} onClose={close} title="وين الطلب؟">
      <SearchField
        value={q}
        onChange={setQ}
        placeholder="اسم الطالب، المنتج، الجامعة، القسم أو الوكيل"
        ariaLabel="بحث عن طلب في كل المراحل"
        autoFocus
      />

      <div className="mt-3" aria-live="polite">
        {state.kind === "idle" && (
          <p className="py-6 text-center text-sm text-muted">
            {q.trim().length > 0
              ? "اكتب حرفين أو أكثر"
              : "يدوّر بكل المراحل، حتى المسلَّمة. اختصار: Ctrl+K"}
          </p>
        )}

        {state.kind === "loading" && (
          <p className="py-6 text-center text-sm text-muted">جاري البحث…</p>
        )}

        {state.kind === "error" && (
          <p className="py-6 text-center text-sm text-danger">
            ما كدرنا نبحث هسه. جرّب مرة ثانية.
          </p>
        )}

        {state.kind === "done" && state.hits.length === 0 && (
          <p className="py-6 text-center text-sm text-muted">ماكو طلب يطابق «{q.trim()}»</p>
        )}

        {state.kind === "done" && state.hits.length > 0 && (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {state.hits.map((h) => (
                <li key={h.id}>
                  <Link
                    href={`/staff/orders/${h.id}?from=${from}`}
                    onClick={close}
                    className="flex min-h-14 items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-sink focus:bg-surface-sink focus:outline-none"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">
                        {h.student_name || "بدون اسم"}
                      </p>
                      {/* Product and place on their own lines, and the place may wrap to two:
                          on a phone one joined line cut the university and department off with
                          «…» (seen in the 2026-12-12 preview), which is the part that tells two
                          students with the same name apart. */}
                      {h.product_name && (
                        <p className="mt-0.5 truncate text-xs text-ink-soft">{h.product_name}</p>
                      )}
                      {placeLine(h) && (
                        <p className="mt-0.5 line-clamp-2 break-words text-xs text-ink-soft">
                          {placeLine(h)}
                        </p>
                      )}
                      {h.working_staff_name && (
                        <p className="mt-0.5 truncate text-xs text-muted">
                          يشتغل عليه: {h.working_staff_name}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 rounded-full border border-orange-ink/25 bg-orange-ink/8 px-2.5 py-1 text-xs font-semibold text-orange-ink">
                      {ORDER_STATUS_LABELS[h.status] ?? h.status}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {state.total > state.hits.length && (
              <p className="mt-2 text-center text-xs text-muted">
                يظهر {state.hits.length} من {state.total}. اكتب كلمة ثانية حتى تضيّق.
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Opens the panel. `bar` sits in the sidebar; `icon` fits the 44px mobile header. */
export function StaffSearchButton({ variant }: { variant: "bar" | "icon" }) {
  const icon = (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
      <circle cx="11" cy="11" r="7" strokeWidth={2} />
      <path strokeLinecap="round" strokeWidth={2} d="m20 20-3.5-3.5" />
    </svg>
  );

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={openStaffSearch}
        aria-label="بحث عن طلب"
        className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-soft)] transition-colors hover:border-orange-ink/40 hover:text-orange-ink"
      >
        {icon}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={openStaffSearch}
      className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-line bg-beige px-3 py-2 text-sm text-muted shadow-[var(--shadow-soft)] transition-colors hover:border-orange-ink/40 hover:text-ink"
    >
      {icon}
      <span className="flex-1 text-start">وين الطلب؟</span>
      <kbd className="hidden rounded-md border border-line bg-surface px-1.5 text-[10px] font-medium text-ink-soft lg:inline">
        Ctrl K
      </kbd>
    </button>
  );
}
