// «الملاحظات» — every note written for one piece, printed the same way on the order page and
// on the station console's student sheet (backend lib/workNotes.js gathers them).
//
// Owner 2026-12-14: «محمد عماد ماتطلعله الملاحظات وهذا خلل لازم يتصلح». The التطريز layout
// hid the order/counter note (it lived inside `intake`, which that layout drops for the phones
// and deposit beside it) and the design note (no design for that layout), and the console card
// printed zones only. Kept loud on purpose: a missed note is a re-stitched piece.

import type { WorkNote } from "@/lib/staff-types";

export function WorkNotesCard({
  notes,
  compact = false,
}: {
  notes: WorkNote[] | null | undefined;
  /** Inside a console sheet card: no outer card chrome, just the rows. */
  compact?: boolean;
}) {
  if (!notes || notes.length === 0) return null;
  const rows = (
    <ul className="space-y-2">
      {notes.map((n, i) => (
        <li key={`${n.kind}-${i}`}>
          <p className="text-xs font-semibold text-orange-ink">{n.label}</p>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-sm font-medium text-ink">{n.text}</p>
        </li>
      ))}
    </ul>
  );
  if (compact) {
    return (
      <div className="border-t border-orange-ink/20 bg-orange-ink/[0.06] px-4 py-3" role="note">
        {rows}
      </div>
    );
  }
  return (
    <article
      role="note"
      className="rounded-2xl border border-orange-ink/30 bg-orange-ink/[0.07] p-5 shadow-[var(--shadow-soft)]"
    >
      <h3 className="mb-2 text-sm font-bold text-ink">الملاحظات</h3>
      {rows}
    </article>
  );
}

/** Small marker on a console row so a note is seen before the sheet is opened. */
export function NoteBadge() {
  return (
    <span className="shrink-0 rounded-full bg-orange-ink/10 px-2 py-0.5 text-[10px] font-bold text-orange-ink">
      ملاحظة
    </span>
  );
}
