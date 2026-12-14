/**
 * «اسأل لولو» on the preparer screen — ANSWERS ONLY, and only from numbers the server
 * already computed for this screen (GET /production/queue/view → stage_stats, source_counts,
 * reps). No model call, no guessing.
 *
 * ── WHY NOT THE AI YET ───────────────────────────────────────────────────────
 * The daily «رسالة لولو» told staff «عندك 0 حركات اليوم» on days they worked, because its
 * counter missed shelf / delivery / prep moves (staffPresence.dailyReport work_moves). The
 * per-role plan (2026-12-12) says Lolo shows NO numbers it did not get from a source we
 * trust until those counters are fixed. Every answer here is a count the queue screen
 * itself shows, so it cannot disagree with the list under it.
 * A free-text AI answer needs its own `ai_chat_log.surface` value (a CHECK constraint, so a
 * migration) — left for when the Lolo AI fixes land.
 */

export interface PrepSnapshot {
  preparing: number;
  preparingOverdue: number;
  ready: number;
  readyRetail: number | null;
  readyWholesaler: number | null;
  /** Reps with pieces waiting at «جاهز», most first. */
  repsReady: { name: string; readyCount: number }[];
}

export type LoloQuestion =
  | "preparing"
  | "ready"
  | "reps"
  | "how_deliver"
  | "how_bulk"
  | "how_find";

export const LOLO_QUESTIONS: { key: LoloQuestion; label: string }[] = [
  { key: "preparing", label: "شكد قطعة بالتجهيز هسه؟" },
  { key: "ready", label: "شكد جاهز ينتظر تسليم؟" },
  { key: "reps", label: "أي وكيل عنده أكثر جاهز؟" },
  { key: "how_deliver", label: "شلون أسلّم طلب؟" },
  { key: "how_bulk", label: "شلون أنقل أكثر من قطعة؟" },
  { key: "how_find", label: "وين أدوّر على طلب؟" },
];

export function answerLolo(q: LoloQuestion, s: PrepSnapshot | null): string {
  const needData = q === "preparing" || q === "ready" || q === "reps";
  if (needData && !s) return "بعدني أحمّل الأرقام، اسألني بعد ثانية.";

  switch (q) {
    case "preparing": {
      if (s!.preparing === 0) return "ماكو ولا قطعة بالتجهيز هسه.";
      const late = s!.preparingOverdue
        ? ` منها ${s!.preparingOverdue} عدّى موعدها.`
        : " وماكو بيها شي متأخر.";
      return `بالتجهيز ${s!.preparing} قطعة.${late}`;
    }
    case "ready": {
      if (s!.ready === 0) return "ماكو شي جاهز ينتظر تسليم.";
      const split =
        s!.readyRetail != null && s!.readyWholesaler != null
          ? ` ${s!.readyRetail} مفرد و${s!.readyWholesaler} وكلاء.`
          : "";
      return `جاهز ينتظر تسليم ${s!.ready} قطعة.${split}`;
    }
    case "reps": {
      const top = s!.repsReady.filter((r) => r.readyCount > 0).slice(0, 3);
      if (!top.length) return "ماكو وكيل عنده قطع جاهزة هسه.";
      return top.map((r) => `${r.name}: ${r.readyCount}`).join("، ") + ".";
    }
    case "how_deliver":
      return "بتبويب «خلصت»، دوس «سلّمت» على السطر، اختار استلام أو توصيل، وأكّد اسم المستلم.";
    case "how_bulk":
      return "علّم المربعات جنب القطع، وبعدين دوس الزر اللي يطلع جوّا: «نقل للجاهز» أو «تسليم المحدد».";
    case "how_find":
      return "دوس زر البحث بالقائمة أو Ctrl+K. يدوّر بكل المراحل حتى المسلَّم.";
  }
}
