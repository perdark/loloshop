"use client";

/**
 * «الربح لكل بكج» — the profit the owner asked for on 2026-09-27: the number of packages sold
 * × a fixed net per package that the admin sets here. Three nets, three counts, one total.
 *
 *   «المفرد»                   a retail student's package
 *   طقم كامل عن طريق ممثل — عادي
 *   طقم كامل عن طريق ممثل — ملكي
 *
 * Rep orders that are NOT a full set earn nothing, but they are counted and named on the
 * receipt so they never silently vanish. The server owns every unit definition
 * (`backend/lib/packageProfit.js`); this tab only renders what it returns and edits the nets.
 *
 * This replaced the «صافي الربح التقريبي» waterfall (income − the estimated cost model). The
 * other tabs still hold that model, for the record — they no longer feed this number.
 */

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatIQD, toArabicDigits } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/api";
import {
  getPackageProfit,
  parseAmount,
  updatePackageProfitRates,
  type PackageProfit,
  type PackageProfitRates,
} from "@/lib/costs";

type Preset = "this" | "last" | "last3" | "fromStart";
type RateKey = keyof PackageProfitRates;

const FROM_START = "2026-06";

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d);
}

function presetRange(preset: Preset): { from: string; to: string } {
  const now = monthKey(new Date());
  switch (preset) {
    case "this":
      return { from: now, to: now };
    case "last": {
      const last = addMonths(now, -1);
      return { from: last, to: last };
    }
    case "last3":
      return { from: addMonths(now, -2), to: now };
    case "fromStart":
      return { from: FROM_START, to: now };
  }
}

const MONTH_FORMAT = new Intl.DateTimeFormat("ar-IQ", { year: "numeric", month: "long" });

function formatMonthAr(month: string): string {
  if (month === "total") return "الإجمالي";
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return MONTH_FORMAT.format(new Date(y, m - 1, 1));
}

/** The three priced units, in the order the owner names them. */
const UNITS: { key: RateKey; label: string; field: string; unit: string }[] = [
  { key: "retail", label: "بكجات المفرد", field: "المفرد", unit: "بكج" },
  { key: "rep_normal", label: "أطقم الممثلين — عادي", field: "طقم ممثل — عادي", unit: "طقم" },
  { key: "rep_royal", label: "أطقم الممثلين — ملكي", field: "طقم ممثل — ملكي", unit: "طقم" },
];

const isNet = (n: number) => Number.isInteger(n) && n >= 0;

export function PnlTab() {
  const [preset, setPreset] = useState<Preset>("last3");
  const [range, setRange] = useState(() => presetRange("last3"));
  const [report, setReport] = useState<PackageProfit | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getPackageProfit(range.from, range.to)
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch((e) => {
        if (!cancelled) setError(getApiErrorMessage(e, "تعذّر تحميل تقرير الربح"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range, reloadKey]);

  function choosePreset(p: Preset) {
    setPreset(p);
    setRange(presetRange(p));
  }

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  return (
    <div className="space-y-8">
      {/* Month range */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="المدة الزمنية">
        {(
          [
            ["this", "هذا الشهر"],
            ["last", "الشهر الماضي"],
            ["last3", "آخر ٣ أشهر"],
            ["fromStart", "من البداية"],
          ] as [Preset, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => choosePreset(key)}
            aria-pressed={preset === key}
            className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors ${
              preset === key
                ? "border-orange-ink bg-orange-ink text-white"
                : "border-line bg-surface text-ink hover:border-ink/35"
            }`}
          >
            {label}
          </button>
        ))}
        <div className="flex w-full items-center gap-2 text-sm text-ink-soft sm:w-auto" dir="ltr">
          <input
            type="month"
            aria-label="من شهر"
            value={range.from}
            onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-beige px-3 text-sm text-ink outline-none focus:border-orange-ink sm:flex-none"
          />
          <span>إلى</span>
          <input
            type="month"
            aria-label="إلى شهر"
            value={range.to}
            onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-beige px-3 text-sm text-ink outline-none focus:border-orange-ink sm:flex-none"
          />
        </div>
      </div>

      {loading && !report ? (
        <div className="space-y-3">
          <div className="skeleton h-48 rounded-2xl" />
          <div className="skeleton h-40 rounded-2xl" />
        </div>
      ) : error || !report ? (
        <div className="rounded-2xl border border-danger/25 bg-surface px-6 py-12 text-center">
          <p className="font-bold text-ink">{error || "تعذّر تحميل التقرير"}</p>
          <Button className="mt-4" onClick={reload}>
            إعادة المحاولة
          </Button>
        </div>
      ) : (
        <div
          className={`space-y-8 transition-opacity ${loading ? "opacity-60" : ""}`}
          aria-busy={loading}
        >
          <ProfitReceipt report={report} />
          {/* Keyed on the saved nets so the fields reset to what the server now holds. */}
          <RatesEditor key={JSON.stringify(report.rates)} rates={report.rates} onSaved={reload} />
          <MonthsTable report={report} />
        </div>
      )}
    </div>
  );
}

function ProfitReceipt({ report }: { report: PackageProfit }) {
  const { total, rates } = report;
  const partial = total.counts.rep_partial;

  return (
    <section className="max-w-[560px] rounded-2xl border border-line bg-surface p-5 sm:p-7">
      <div className="border-b-2 border-ink pb-3">
        <h2 className="font-display text-xl font-bold text-ink">الربح لكل بكج</h2>
        <p className="mt-1 text-xs text-ink-soft">عدد البكجات × صافي كل بكج</p>
      </div>

      <ul className="mt-3 list-none space-y-1 p-0">
        {UNITS.map((u) => (
          <li key={u.key} className="flex items-baseline justify-between gap-4 py-2">
            <div className="min-w-0">
              <p className="text-[0.92rem] font-semibold text-ink">{u.label}</p>
              <p className="text-xs text-ink-soft">
                {toArabicDigits(total.counts[u.key])} {u.unit} × {formatIQD(rates[u.key])}
              </p>
            </div>
            <span className="shrink-0 font-bold tabular-nums text-ink" dir="ltr">
              {formatIQD(total.profit[u.key])}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex items-center justify-between gap-4 border-t-2 border-ink pt-4">
        <p className="font-display text-lg font-bold text-ink">
          الربح
          {total.in_progress && (
            <span className="ms-1.5 text-xs font-normal text-[var(--shop-muted)]">(لحد اليوم)</span>
          )}
        </p>
        <span className="text-[1.75rem] font-bold tabular-nums text-green-700 sm:text-[1.9rem]" dir="ltr">
          {formatIQD(total.total)}
        </span>
      </div>

      {partial > 0 && (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900">
          {toArabicDigits(partial)} طلبات ممثل ناقصة — ما محسوبة بالربح
          <span className="mt-0.5 block text-xs text-amber-800">
            طلبات عن طريق ممثل مو طقم كامل (قطعة أو قطعتين).
          </span>
        </p>
      )}
    </section>
  );
}

function RatesEditor({ rates, onSaved }: { rates: PackageProfitRates; onSaved: () => void }) {
  const [draft, setDraft] = useState<Record<RateKey, string>>(() => ({
    retail: String(rates.retail),
    rep_normal: String(rates.rep_normal),
    rep_royal: String(rates.rep_royal),
  }));
  const [saving, setSaving] = useState(false);

  // parseAmount accepts Arabic-Indic digits and thousands separators, and returns NaN (never 0)
  // for an empty or garbled field — so a blank box can never save a zero net.
  const parsed: PackageProfitRates = {
    retail: parseAmount(draft.retail),
    rep_normal: parseAmount(draft.rep_normal),
    rep_royal: parseAmount(draft.rep_royal),
  };
  const valid = UNITS.every((u) => isNet(parsed[u.key]));
  const dirty = UNITS.some((u) => parsed[u.key] !== rates[u.key]);

  async function save() {
    if (!valid) {
      toast.error("صافي البكج لازم يكون رقم صحيح موجب بالدينار");
      return;
    }
    setSaving(true);
    try {
      await updatePackageProfitRates(parsed);
      toast.success("تم حفظ صافي البكجات");
      onSaved();
    } catch (e) {
      toast.error(getApiErrorMessage(e, "تعذّر الحفظ"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="max-w-[560px] rounded-2xl border border-line bg-surface-sink p-4 sm:p-5">
      <h3 className="text-base font-bold text-ink">صافي كل بكج (د.ع)</h3>
      <p className="mb-3 mt-1 text-xs leading-relaxed text-ink-soft">
        كم يبقى للمحل من كل بكج. التعديل يغيّر الربح لكل الأشهر.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {UNITS.map((u) => (
          <Input
            key={u.key}
            label={u.field}
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={draft[u.key]}
            onChange={(e) => setDraft((d) => ({ ...d, [u.key]: e.target.value }))}
            error={isNet(parsed[u.key]) ? undefined : "رقم صحيح موجب"}
          />
        ))}
      </div>
      <Button className="mt-3" size="sm" onClick={save} loading={saving} disabled={!dirty || !valid}>
        حفظ صافي البكجات
      </Button>
    </section>
  );
}

function MonthsTable({ report }: { report: PackageProfit }) {
  return (
    <section>
      <h3 className="mb-3 text-base font-bold text-ink">حسب الشهر</h3>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="border-b border-line text-ink-soft">
            <tr className="[&>th]:px-3 [&>th]:py-3 [&>th]:text-start">
              <th>الشهر</th>
              <th>مفرد</th>
              <th>عادي</th>
              <th>ملكي</th>
              <th>ناقصة</th>
              <th>الربح</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {[...report.months, report.total].map((m) => {
              const isTotal = m.month === "total";
              return (
                <tr
                  key={m.month}
                  className={`[&>td]:px-3 [&>td]:py-3 ${isTotal ? "bg-surface-sink font-bold" : ""}`}
                >
                  <td className="font-semibold text-ink">
                    {formatMonthAr(m.month)}
                    {!isTotal && m.in_progress && (
                      <span className="ms-1.5 text-xs font-normal text-[var(--shop-muted)]">
                        (لحد اليوم)
                      </span>
                    )}
                  </td>
                  <td className="tabular-nums">{toArabicDigits(m.counts.retail)}</td>
                  <td className="tabular-nums">{toArabicDigits(m.counts.rep_normal)}</td>
                  <td className="tabular-nums">{toArabicDigits(m.counts.rep_royal)}</td>
                  <td className="tabular-nums text-ink-soft">{toArabicDigits(m.counts.rep_partial)}</td>
                  <td className="font-bold text-green-700" dir="ltr">
                    {formatIQD(m.total)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-soft">
        «ناقصة» = طلبات عن طريق ممثل مو طقم كامل — تنعد بس ما تنحسب بالربح.
      </p>
    </section>
  );
}
