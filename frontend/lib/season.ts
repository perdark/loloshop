// ثيم رأس السنة 2027 (المالك 2026-11-30) — نفس فكرة غراند لايان وختونة.
// ✏️ بدأ كريسماس أحمر، والمالك اختار من الموكابات بنفس اليوم: رأس السنة بـ«شمباني وذهب»
//    (ثيم واحد)، ثلج يطيح، وبلا هدايا وأجراس طايحة.
//
// المصدر: site_settings 'season_theme' (backend/lib/seasonTheme.js):
//   auto = يشتغل لحاله 15/12 → 7/1 بتوقيت بغداد · on = مفروض · off = مطفي.
//
// ⚠️ سكربت الرأس يحط `data-lolo-season="newyear"` على <html> **قبل أول رسم** حتى الألوان
//    ما تومض برتقالي ثم أحمر. ما يكدر ينتظر fetch، فيقرا آخر وضع انحفظ بالجهاز
//    (`lolo-season-mode`) ولو ماكو يحسب النافذة بنفسه. `SeasonSync` بعدين يسأل
//    الخادم ويصحّح — فزر الإدارة يوصل خلال تحميلة وحدة (+ كاش 60 ث).
// ⚠️ النافذة مكررة بالخادم عمداً — backend/test/seasonTheme.test.js يقفلها.
// ⚠️ زينة بس: الصفة على <html> بكل الصفحات، بس الـCSS محصور بـ`.app-chrome`
//    (متجر الطلاب). الإدارة والموظفين ما يتغيّر عندهم شي.

import { api } from "./api";

export type SeasonMode = "auto" | "on" | "off";
export interface SeasonTheme {
  mode: SeasonMode;
  active: boolean;
  season: "newyear";
}

export { SEASON_STORAGE_KEY, seasonBootScript } from "./season-boot";

export function applySeason(active: boolean) {
  const d = document.documentElement;
  if (active) d.dataset.loloSeason = "newyear";
  else delete d.dataset.loloSeason;
  window.dispatchEvent(new Event("lolo-season"));
}

export function isSeasonOn(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.loloSeason === "newyear";
}

/** Public — no auth. */
export async function getSeasonTheme(): Promise<SeasonTheme> {
  const { data } = await api.get<{ data: SeasonTheme }>("/catalog/season");
  return data.data;
}

/** Admin only. */
export async function updateSeasonTheme(mode: SeasonMode): Promise<SeasonTheme> {
  const { data } = await api.patch<{ data: SeasonTheme }>("/admin/season", { mode });
  return data.data;
}
