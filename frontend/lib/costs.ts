import { api } from "./api";

/**
 * «الربح والتكاليف» — typed wrappers for the admin cost model + «الربح لكل بكج».
 *
 * OWNER DECISION 2026-09-27: profit is the number of packages sold × a fixed net per package
 * that the admin sets (retail «المفرد», rep «عادي» full set, rep «ملكي» full set). Rep orders
 * that are not a full set earn 0 but are counted. The backend owns the units
 * (`backend/lib/packageProfit.js`); `/admin/costs/pnl` returns that report.
 *
 * The cost model below (items / recipes / expenses) is still editable, but it NO LONGER feeds
 * the profit — it is kept for the record.
 *
 * Response shapes follow the contract exactly as specified (no `{ data }` envelope on GET,
 * `{ item }` / `{ line }` / `{ expense }` / `{ settings }` / `{ ok }` on mutations) — this
 * differs from some older wrappers in `lib/admin.ts` that unwrap `{ data }`. If the real
 * backend turns out to wrap responses differently, only this file needs to change.
 */

// ─── Shared vocabulary ───────────────────────────────────────────────────────

export type CostCategory =
  | "material"
  | "embroidery"
  | "press"
  | "packaging"
  | "operating"
  | "other";

export type ProductType = "sash" | "robe" | "cap" | "shawl";

export type CostLineAudience = "all" | "retail" | "rep";

export type ExpenseKind = "monthly" | "one_off" | "loss";

export interface CostItem {
  id: string;
  category: CostCategory;
  name_ar: string;
  unit_ar: string;
  unit_cost: number;
  confirmed: boolean;
  note_ar: string | null;
  sort: number;
}

export interface CostLine {
  id: string;
  product_type: ProductType;
  /** null = applies to every product of this type. */
  product_id: string | null;
  audience: CostLineAudience;
  cost_item_id: string;
  qty: number;
  note_ar: string | null;
}

export interface Expense {
  id: string;
  kind: ExpenseKind;
  category: string;
  name_ar: string;
  amount: number;
  starts_on: string;
  ends_on: string | null;
  confirmed: boolean;
  note_ar: string | null;
}

export interface CostSettings {
  usd_iqd: number;
  unsalaried_day_rate: number;
}

export interface CostProduct {
  id: string;
  name_ar: string;
  type: ProductType;
  active: boolean;
  parent_id: string | null;
}

export interface CostModel {
  items: CostItem[];
  lines: CostLine[];
  expenses: Expense[];
  settings: CostSettings;
  products: CostProduct[];
}

// ─── «الربح لكل بكج» ──────────────────────────────────────────────────────────

/** The admin's net per package, in IQD. */
export interface PackageProfitRates {
  /** «المفرد» — a retail student's package (anchored on its sash). */
  retail: number;
  /** A full set through a rep, «عادي» sash. */
  rep_normal: number;
  /** A full set through a rep, «ملكي» sash. */
  rep_royal: number;
}

export interface PackageProfitCounts {
  retail: number;
  rep_normal: number;
  rep_royal: number;
  /** Rep orders that are NOT a full set — counted, never priced («طلبات ممثل ناقصة»). */
  rep_partial: number;
}

export interface PackageProfitMonth {
  /** "YYYY-MM", or "total" for the aggregate row. */
  month: string;
  /** The current, still-running month — its numbers read «لحد اليوم». */
  in_progress: boolean;
  counts: PackageProfitCounts;
  /** count × net, per priced unit. */
  profit: PackageProfitRates;
  total: number;
}

export interface PackageProfit {
  from: string;
  to: string;
  rates: PackageProfitRates;
  months: PackageProfitMonth[];
  total: PackageProfitMonth;
}

export async function getPackageProfit(from: string, to: string): Promise<PackageProfit> {
  const { data } = await api.get<PackageProfit>("/admin/costs/pnl", { params: { from, to } });
  return data;
}

/** All three nets on every save — the server refuses a missing one. */
export async function updatePackageProfitRates(
  rates: PackageProfitRates
): Promise<PackageProfitRates> {
  const { data } = await api.patch<{ rates: PackageProfitRates }>(
    "/admin/costs/package-profit",
    rates
  );
  return data.rates;
}

// ─── Model: read + CRUD ───────────────────────────────────────────────────────

export async function getCostModel(): Promise<CostModel> {
  const { data } = await api.get<CostModel>("/admin/costs/model");
  return data;
}

// ── Cost items (بنود التكلفة) ──

export type CreateCostItemPayload = Omit<CostItem, "id" | "sort"> & { sort?: number };
export type UpdateCostItemPayload = Partial<Omit<CostItem, "id">>;

export async function createCostItem(payload: CreateCostItemPayload): Promise<CostItem> {
  const { data } = await api.post<{ item: CostItem }>("/admin/costs/items", payload);
  return data.item;
}

export async function updateCostItem(
  id: string,
  payload: UpdateCostItemPayload
): Promise<CostItem> {
  const { data } = await api.patch<{ item: CostItem }>(`/admin/costs/items/${id}`, payload);
  return data.item;
}

/** Also deletes every recipe line referencing this item — say so in the confirm dialog. */
export async function deleteCostItem(id: string): Promise<void> {
  await api.delete<{ ok: true }>(`/admin/costs/items/${id}`);
}

// ── Recipe lines (وصفة كل منتج) ──

export type CreateCostLinePayload = Omit<CostLine, "id">;
export type UpdateCostLinePayload = Partial<Omit<CostLine, "id">>;

export async function createCostLine(payload: CreateCostLinePayload): Promise<CostLine> {
  const { data } = await api.post<{ line: CostLine }>("/admin/costs/lines", payload);
  return data.line;
}

export async function updateCostLine(
  id: string,
  payload: UpdateCostLinePayload
): Promise<CostLine> {
  const { data } = await api.patch<{ line: CostLine }>(`/admin/costs/lines/${id}`, payload);
  return data.line;
}

export async function deleteCostLine(id: string): Promise<void> {
  await api.delete<{ ok: true }>(`/admin/costs/lines/${id}`);
}

// ── Expenses / losses (المصاريف والخسائر) ──

export type CreateExpensePayload = Omit<Expense, "id">;
export type UpdateExpensePayload = Partial<Omit<Expense, "id">>;

export async function createExpense(payload: CreateExpensePayload): Promise<Expense> {
  const { data } = await api.post<{ expense: Expense }>("/admin/costs/expenses", payload);
  return data.expense;
}

export async function updateExpense(
  id: string,
  payload: UpdateExpensePayload
): Promise<Expense> {
  const { data } = await api.patch<{ expense: Expense }>(
    `/admin/costs/expenses/${id}`,
    payload
  );
  return data.expense;
}

export async function deleteExpense(id: string): Promise<void> {
  await api.delete<{ ok: true }>(`/admin/costs/expenses/${id}`);
}

// ── Settings ──

export async function updateCostSettings(
  payload: Partial<CostSettings>
): Promise<CostSettings> {
  const { data } = await api.patch<{ settings: CostSettings }>(
    "/admin/costs/settings",
    payload
  );
  return data.settings;
}

// ─── Display helpers ──────────────────────────────────────────────────────────

export const COST_CATEGORY_LABEL: Record<CostCategory, string> = {
  material: "قماش ومواد",
  embroidery: "تطريز",
  press: "كوي وتكبيس وطباعة",
  packaging: "تغليف وبكجات",
  operating: "تشغيل ومستهلكات",
  other: "أخرى",
};

export const PRODUCT_TYPE_LABEL: Record<ProductType, string> = {
  sash: "وشاح",
  robe: "روب",
  cap: "قبعة",
  shawl: "شال",
};

export const COST_LINE_AUDIENCE_LABEL: Record<CostLineAudience, string> = {
  all: "الكل",
  retail: "التجزئة",
  rep: "الممثلين",
};

export const EXPENSE_KIND_LABEL: Record<ExpenseKind, string> = {
  monthly: "شهرية ثابتة",
  one_off: "لمرة واحدة",
  loss: "خسائر",
};

/**
 * Parse a number the admin typed. Accepts Arabic-Indic digits (١٢٣), Persian digits, «٫» or «,»
 * as the decimal point, and thousands separators («١,٠٠٠,٠٠٠» / «1,000,000»). Returns NaN for
 * anything else — including an empty field — so every caller's isFinite check rejects it instead
 * of silently saving 0.
 */
export function parseAmount(raw: string | number): number {
  let s = String(raw ?? "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s\u066C\u00A0]/g, "")
    .replace(/\u066B/g, ".");
  // «1,000,000» is thousands; a single comma followed by 1–2 digits («0,05») is a decimal.
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
