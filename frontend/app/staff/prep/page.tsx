"use client";

/**
 * «التجهيز» — the preparer's own screen, step 2 of the per-role plan (2026-12-12).
 *
 * ── WHY A NEW SCREEN ─────────────────────────────────────────────────────────
 * 30 days of prod use: انس (مجهّز) opened order pages ~10.1k times for ~3.4k moves, 187 min a
 * day — the most of anyone on the line. Most of those opens were to do one of two things that
 * this screen now does from the list itself: move a packed piece to «جاهز», and record a
 * hand-off. The old /staff home also downloads the WHOLE line (8–12 MB, see getQueueScoped)
 * to show one station; this screen reads only its own stages, 30 rows a page, from
 * GET /production/queue/view, which shares one cached read between screens.
 *
 * ── WHAT IT DOES ─────────────────────────────────────────────────────────────
 * · Two tabs (UI SDK Tabs): «بالتجهيز» and «خلصت». «خلصت» is the done column: pieces at
 *   «جاهز» first, each with its own «سلّمت» button, then the latest «تم التسليم».
 * · Multi-select (UI SDK Checkbox): several «بالتجهيز» pieces → «جاهز» in one call
 *   (POST /production/advance-bulk, which re-checks every piece server-side and skips the
 *   ones this person may not move), or several «جاهز» pieces → one hand-off form.
 * · «اسأل لولو»: answers only, from this screen's own numbers (lib/prep-lolo.ts).
 * · Live: production events reload the open tab, like /staff/queue.
 *
 * Access is the backend's call, as everywhere on the line: the queue view scopes the rows,
 * advance-bulk and deliver re-check the role. The old screens are untouched.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { SearchField } from "@/components/ui/SearchField";
import { DeliverDialog } from "@/components/staff/prep/DeliverDialog";
import { LoloAsk } from "@/components/staff/prep/LoloAsk";
import { advanceBulk, getQueueView, type QueueView } from "@/lib/staff";
import { getApiErrorMessage } from "@/lib/api";
import { ORDER_STATUS_LABELS } from "@/lib/constants";
import { useProductionEvents, type ProductionEvent } from "@/hooks/useProductionEvents";
import type { PrepSnapshot } from "@/lib/prep-lolo";
import type { ProductionQueueItem } from "@/lib/staff-types";
import type { OrderStatus } from "@/lib/types";

type TabKey = "preparing" | "done";
type ListStage = "preparing" | "ready" | "delivered";

interface ListState {
  rows: ProductionQueueItem[];
  total: number;
  page: number;
  perPage: number;
  loading: boolean;
  error: boolean;
}

const EMPTY_LIST: ListState = { rows: [], total: 0, page: 0, perPage: 30, loading: true, error: false };
const PREP_STAGES: OrderStatus[] = ["preparing", "ready", "delivered"];
const FROM = encodeURIComponent("/staff/prep");

function isOverdue(r: ProductionQueueItem): boolean {
  if (!r.deadline || r.status === "delivered") return false;
  const d = new Date(r.deadline);
  if (Number.isNaN(d.getTime())) return false;
  d.setHours(23, 59, 59, 999);
  return d.getTime() < Date.now();
}

function placeLine(r: ProductionQueueItem): string {
  if (r.wholesaler_name) return r.batch_name ? `${r.wholesaler_name} · ${r.batch_name}` : r.wholesaler_name;
  return [r.university_name, r.department].filter(Boolean).join(" · ");
}

// ─── Row ──────────────────────────────────────────────────────────────────────

function PrepRow({
  row,
  selectable,
  selected,
  onSelect,
  action,
}: {
  row: ProductionQueueItem;
  selectable: boolean;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  action?: React.ReactNode;
}) {
  const late = isOverdue(row);
  return (
    <li
      className={`flex items-stretch gap-1 border-b border-line last:border-b-0 ${
        selected ? "bg-orange-ink/[0.06]" : ""
      }`}
    >
      {selectable && (
        // The whole 48px column is the tap target, not just the 22px box: on the iPad at the
        // counter this is pressed with a thumb, between other things.
        <label className="flex w-12 shrink-0 cursor-pointer items-center justify-center">
          <Checkbox
            checked={selected}
            onCheckedChange={(next) => onSelect(next === true)}
            aria-label={`تحديد ${row.student_name}`}
            className="flex h-6 w-6 items-center justify-center rounded-md border-2 border-line bg-surface text-white transition-colors data-[checked]:border-orange-ink data-[checked]:bg-orange-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-ink/40"
          >
            <CheckboxIndicator aria-hidden className="text-sm leading-none">
              ✓
            </CheckboxIndicator>
          </Checkbox>
        </label>
      )}
      <Link
        href={`/staff/orders/${row.id}?from=${FROM}`}
        className={`min-w-0 flex-1 py-3 ${selectable ? "" : "ps-4"} pe-2 transition-colors hover:bg-surface-sink`}
      >
        <p className="truncate font-semibold text-ink">{row.student_name || "بدون اسم"}</p>
        <p className="mt-0.5 truncate text-xs text-ink-soft">{row.product_name}</p>
        {placeLine(row) && (
          <p className="mt-0.5 line-clamp-2 break-words text-xs text-ink-soft">{placeLine(row)}</p>
        )}
        {late && (
          <span className="mt-1 inline-block rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-semibold text-danger">
            عدّى الموعد
          </span>
        )}
      </Link>
      {action && <div className="flex shrink-0 items-center pe-3">{action}</div>}
    </li>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function PrepPage() {
  const [tab, setTab] = useState<TabKey>("preparing");
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [lists, setLists] = useState<Record<ListStage, ListState>>({
    preparing: EMPTY_LIST,
    ready: EMPTY_LIST,
    delivered: EMPTY_LIST,
  });
  const [view, setView] = useState<Pick<QueueView, "stage_stats" | "reps"> | null>(null);
  const [readySources, setReadySources] = useState<QueueView["source_counts"] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deliverRows, setDeliverRows] = useState<ProductionQueueItem[]>([]);
  const [moving, setMoving] = useState(false);
  const seq = useRef<Record<ListStage, number>>({ preparing: 0, ready: 0, delivered: 0 });

  // Debounce the search box; every list reloads from page 1 on a new term.
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const load = useCallback(
    async (stage: ListStage, page = 1) => {
      const mine = ++seq.current[stage];
      setLists((l) => ({ ...l, [stage]: { ...l[stage], loading: true, error: false } }));
      try {
        const v = await getQueueView({ stage, q: term, page });
        if (mine !== seq.current[stage]) return; // a newer load for this list won
        setView({ stage_stats: v.stage_stats, reps: v.reps });
        if (stage === "ready") setReadySources(v.source_counts);
        setLists((l) => ({
          ...l,
          [stage]: {
            rows: page > 1 ? [...l[stage].rows, ...v.data] : v.data,
            total: v.total,
            page: v.page,
            perPage: v.per_page,
            loading: false,
            error: false,
          },
        }));
      } catch {
        if (mine !== seq.current[stage]) return;
        setLists((l) => ({ ...l, [stage]: { ...l[stage], loading: false, error: true } }));
      }
    },
    [term]
  );

  const reloadTab = useCallback(
    (t: TabKey) => {
      if (t === "preparing") void load("preparing");
      else {
        void load("ready");
        void load("delivered");
      }
    },
    [load]
  );

  useEffect(() => {
    reloadTab(tab);
  }, [tab, reloadTab]);

  // Live: any move on this station's stages reloads the open tab, at most once per 1.5 s.
  const pending = useRef<number | null>(null);
  const scheduleReload = useCallback(() => {
    if (pending.current) return;
    pending.current = window.setTimeout(() => {
      pending.current = null;
      reloadTab(tab);
    }, 1500);
  }, [reloadTab, tab]);
  useEffect(() => () => {
    if (pending.current) window.clearTimeout(pending.current);
  }, []);
  useProductionEvents(
    (e: ProductionEvent) => {
      if (e.type === "presence") return;
      if (e.type === "order" && e.status && !PREP_STAGES.includes(e.status as OrderStatus)) {
        // A move between two earlier stations changes nothing here — except a piece that just
        // LEFT التجهيز, which the event reports by its new status (ready/delivered, covered).
        return;
      }
      scheduleReload();
    },
    true,
    () => reloadTab(tab)
  );

  function switchTab(next: TabKey | null) {
    if (!next || next === tab) return;
    setSelected(new Set());
    setTab(next);
  }

  function toggle(id: string, on: boolean) {
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  const selectableRows = tab === "preparing" ? lists.preparing.rows : lists.ready.rows;
  const selectedRows = useMemo(
    () => selectableRows.filter((r) => selected.has(r.id)),
    [selectableRows, selected]
  );
  const allChecked =
    selectableRows.length > 0 && selectableRows.every((r) => selected.has(r.id))
      ? true
      : selectedRows.length > 0
        ? ("indeterminate" as const)
        : false;

  async function moveToReady(ids: string[]) {
    if (!ids.length) return;
    setMoving(true);
    try {
      const r = await advanceBulk(ids);
      if (r.advanced) toast.success(r.advanced === 1 ? "انتقلت للجاهز" : `انتقلت ${r.advanced} قطعة للجاهز`);
      if (r.skipped) toast.warning(`${r.skipped} ما انتقلت. افتحها وشوف السبب.`);
      setSelected(new Set());
      void load("preparing");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "تعذر النقل"));
    } finally {
      setMoving(false);
    }
  }

  const stats = view?.stage_stats ?? {};
  const snapshot: PrepSnapshot | null = view
    ? {
        preparing: stats.preparing?.count ?? 0,
        preparingOverdue: stats.preparing?.overdue ?? 0,
        ready: stats.ready?.count ?? 0,
        readyRetail: readySources?.retail ?? null,
        readyWholesaler: readySources?.wholesaler ?? null,
        repsReady: [...(view.reps ?? [])]
          .map((r) => ({ name: r.name, readyCount: r.readyCount }))
          .sort((a, b) => b.readyCount - a.readyCount),
      }
    : null;

  const tabClass =
    "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold text-ink-soft transition-colors data-[selected]:bg-surface data-[selected]:text-ink data-[selected]:shadow-[var(--shadow-soft)]";
  const count = (n: number | undefined) => (
    <span className="rounded-full bg-ink/[0.07] px-2 py-0.5 text-xs tabular-nums">{n ?? "…"}</span>
  );

  function moreButton(stage: ListStage) {
    const l = lists[stage];
    if (l.rows.length >= l.total) return null;
    return (
      <div className="border-t border-line p-3">
        <Button variant="ghost" fullWidth loading={l.loading} onClick={() => void load(stage, l.page + 1)}>
          عرض المزيد ({l.total - l.rows.length})
        </Button>
      </div>
    );
  }

  function listBody(stage: ListStage, selectable: boolean, emptyText: string, rowAction?: (r: ProductionQueueItem) => React.ReactNode) {
    const l = lists[stage];
    if (l.error && !l.rows.length) {
      return (
        <div className="p-6 text-center text-sm text-danger">
          ما گدرنا نحمّل القائمة.{" "}
          <button type="button" className="font-semibold underline" onClick={() => void load(stage)}>
            جرّب مرة ثانية
          </button>
        </div>
      );
    }
    if (l.loading && !l.rows.length) {
      return <p className="p-6 text-center text-sm text-muted">جاري التحميل…</p>;
    }
    if (!l.rows.length) {
      return <EmptyState message={term ? `ماكو نتيجة لـ «${term}»` : emptyText} />;
    }
    return (
      <>
        <ul>
          {l.rows.map((r) => (
            <PrepRow
              key={r.id}
              row={r}
              selectable={selectable}
              selected={selected.has(r.id)}
              onSelect={(on) => toggle(r.id, on)}
              action={rowAction?.(r)}
            />
          ))}
        </ul>
        {moreButton(stage)}
      </>
    );
  }

  function selectAllBar(label: string) {
    if (!selectableRows.length) return null;
    return (
      <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line bg-surface-sink px-3 text-xs font-semibold text-ink-soft">
        <Checkbox
          checked={allChecked}
          onCheckedChange={(next) =>
            setSelected(next === true ? new Set(selectableRows.map((r) => r.id)) : new Set())
          }
          aria-label={label}
          className="flex h-6 w-6 items-center justify-center rounded-md border-2 border-line bg-surface text-white transition-colors data-[checked]:border-orange-ink data-[checked]:bg-orange-ink data-[indeterminate]:border-orange-ink data-[indeterminate]:bg-orange-ink"
        >
          <CheckboxIndicator aria-hidden className="text-sm leading-none">
            {(state: { indeterminate?: boolean }) => (state.indeterminate ? "–" : "✓")}
          </CheckboxIndicator>
        </Checkbox>
        {label}
      </label>
    );
  }

  return (
    <div className="mx-auto max-w-3xl pb-40">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink">التجهيز</h1>
          <p className="mt-1 text-sm text-ink-soft">علّم أكثر من قطعة وانقلها مرة وحدة، وسلّم من القائمة.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => reloadTab(tab)}>
          تحديث
        </Button>
      </div>

      <SearchField
        value={q}
        onChange={setQ}
        placeholder="فلتر هالشاشة: اسم، منتج، جامعة أو وكيل"
        className="mb-3"
      />

      <Tabs value={tab} onValueChange={(v) => switchTab(v as TabKey | null)}>
        <TabsList aria-label="مراحل التجهيز" className="mb-3 flex gap-1 rounded-2xl border border-line bg-surface-sink p-1">
          <TabsTab value="preparing" className={tabClass}>
            بالتجهيز {count(stats.preparing?.count)}
          </TabsTab>
          <TabsTab value="done" className={tabClass}>
            خلصت {count(view ? (stats.ready?.count ?? 0) + (stats.delivered?.count ?? 0) : undefined)}
          </TabsTab>
        </TabsList>

        <TabsPanel value="preparing" className="overflow-hidden rounded-2xl border border-line bg-surface">
          {selectAllBar("تحديد كل الظاهر")}
          {listBody("preparing", true, "ماكو شي بالتجهيز هسه.", (r) => (
            <Button size="sm" variant="ghost" disabled={moving} onClick={() => void moveToReady([r.id])}>
              جاهز
            </Button>
          ))}
        </TabsPanel>

        <TabsPanel value="done" className="space-y-4">
          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <h2 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-bold text-ink">
              {ORDER_STATUS_LABELS.ready} {count(stats.ready?.count)}
            </h2>
            {selectAllBar("تحديد كل الجاهز الظاهر")}
            {listBody("ready", true, "ماكو شي جاهز ينتظر تسليم.", (r) => (
              <Button size="sm" onClick={() => setDeliverRows([r])}>
                سلّمت
              </Button>
            ))}
          </section>

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <h2 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-bold text-ink">
              {ORDER_STATUS_LABELS.delivered} {count(stats.delivered?.count)}
            </h2>
            {listBody("delivered", false, "بعد ماكو شي مسلَّم.", () => (
              <span className="rounded-full bg-ink/[0.06] px-2.5 py-1 text-xs font-semibold text-ink-soft">
                ✓ تسلّم
              </span>
            ))}
          </section>
        </TabsPanel>
      </Tabs>

      {/* Bulk bar — sits above the bottom safe area and clear of Lolo's corner button. */}
      {selectedRows.length > 0 && (
        <div className="safe-bottom fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 lg:bottom-8 lg:ps-64">
          <div className="flex w-full max-w-xl items-center gap-2 rounded-2xl border border-line bg-ink px-3 py-2 text-cream shadow-[var(--shadow-pop)]">
            <span className="flex-1 text-sm font-semibold">{selectedRows.length} محددة</span>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="min-h-11 rounded-xl px-3 text-sm text-cream/80 hover:text-cream"
            >
              إلغاء
            </button>
            {tab === "preparing" ? (
              <Button size="sm" loading={moving} onClick={() => void moveToReady(selectedRows.map((r) => r.id))}>
                نقل للجاهز
              </Button>
            ) : (
              <Button size="sm" onClick={() => setDeliverRows(selectedRows)}>
                تسليم المحدد
              </Button>
            )}
          </div>
        </div>
      )}

      <DeliverDialog
        rows={deliverRows}
        onClose={() => setDeliverRows([])}
        onDone={(ids) => {
          setDeliverRows([]);
          if (ids.length) {
            setSelected((s) => {
              const n = new Set(s);
              ids.forEach((id) => n.delete(id));
              return n;
            });
            void load("ready");
            void load("delivered");
          }
        }}
      />

      <LoloAsk snapshot={snapshot} />
    </div>
  );
}
