"use client";

/**
 * Hand-off of one or more «جاهز» pieces, from the preparer screen.
 *
 * Same fields and rules as the order page's «تأكيد تسليم الطلب» (POST /production/orders/:id/deliver
 * needs method + recipient, and address + phone for توصيل), so a delivery recorded here is
 * indistinguishable from one recorded there. Several pieces share ONE form and are sent one
 * request each: the backend has no bulk deliver on purpose (advance-bulk refuses ready→delivered
 * because it would store the hand-off with NULLs), and one request per piece keeps that rule.
 *
 * Defaults save typing without guessing: «استلام من المحل», and the recipient pre-filled with
 * the rep's name when every piece belongs to one rep, or the student's name for a single retail
 * piece. The preparer sees and can change it before confirming.
 */

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { confirmDelivery } from "@/lib/staff";
import { getApiErrorMessage } from "@/lib/api";
import type { ProductionQueueItem } from "@/lib/staff-types";

const FIELD =
  "w-full rounded-xl border border-line bg-beige px-4 py-2.5 text-base text-ink outline-none transition-colors focus:border-orange-ink focus:ring-2 focus:ring-orange-ink/20";

function defaultRecipient(rows: ProductionQueueItem[]): string {
  if (!rows.length) return "";
  const reps = new Set(rows.map((r) => r.wholesaler_name || ""));
  if (reps.size === 1 && rows[0].wholesaler_name) return rows[0].wholesaler_name;
  if (rows.length === 1) return rows[0].student_name || "";
  return "";
}

export function DeliverDialog({
  rows,
  onClose,
  onDone,
}: {
  /** Empty = closed. */
  rows: ProductionQueueItem[];
  onClose: () => void;
  /** Ids that were delivered (all or some). */
  onDone: (deliveredIds: string[]) => void;
}) {
  const open = rows.length > 0;
  const [method, setMethod] = useState<"pickup" | "delivery">("pickup");
  const [recipient, setRecipient] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  // Fresh form for every new selection.
  const key = rows.map((r) => r.id).join(",");
  useEffect(() => {
    if (!key) return;
    setMethod("pickup");
    setRecipient(defaultRecipient(rows));
    setAddress("");
    setPhone("");
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function submit() {
    const name = recipient.trim();
    if (!name) {
      toast.error("اكتب اسم مستلم الطلب");
      return;
    }
    if (method === "delivery" && (!address.trim() || !phone.trim())) {
      toast.error("عنوان ورقم هاتف التوصيل مطلوبان");
      return;
    }
    setBusy(true);
    const done: string[] = [];
    let firstError: string | null = null;
    for (const r of rows) {
      try {
        await confirmDelivery(r.id, {
          delivery_method: method,
          recipient_name: name,
          delivery_address: method === "delivery" ? address.trim() : undefined,
          delivery_phone: method === "delivery" ? phone.trim() : undefined,
          delivery_notes: note.trim() || undefined,
        });
        done.push(r.id);
      } catch (err) {
        firstError ??= getApiErrorMessage(err, "تعذر تأكيد التسليم");
      }
    }
    setBusy(false);
    if (done.length === rows.length) {
      toast.success(rows.length === 1 ? "تم تأكيد التسليم" : `تم تسليم ${done.length} قطعة`);
    } else if (done.length) {
      toast.warning(`تسلّمت ${done.length} من ${rows.length}. ${firstError ?? ""}`);
    } else {
      toast.error(firstError ?? "تعذر تأكيد التسليم");
    }
    onDone(done);
  }

  const title = rows.length > 1 ? `تسليم ${rows.length} قطعة` : "تأكيد تسليم الطلب";

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            إلغاء
          </Button>
          <Button loading={busy} onClick={submit}>
            تأكيد التسليم
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {rows.length === 1 && (
          <p className="text-sm text-ink-soft">
            {rows[0].student_name} · {rows[0].product_name}
          </p>
        )}
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">طريقة التسليم</p>
          <div className="grid grid-cols-2 gap-2">
            {([
              { v: "pickup", label: "استلام من المحل" },
              { v: "delivery", label: "توصيل (عنوان)" },
            ] as const).map((opt) => (
              <button
                key={opt.v}
                type="button"
                onClick={() => setMethod(opt.v)}
                aria-pressed={method === opt.v}
                className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                  method === opt.v
                    ? "border-orange-ink bg-orange-ink/10 text-orange-ink"
                    : "border-line bg-beige text-ink-soft hover:border-orange-ink/40"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">اسم المستلم</span>
          <input
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder="من استلم الطلب"
            className={FIELD}
            dir="rtl"
          />
        </label>

        {method === "delivery" && (
          <>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-ink">عنوان التوصيل</span>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="المحافظة / المنطقة / أقرب نقطة دالة"
                className={FIELD}
                dir="rtl"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-ink">رقم هاتف التوصيل</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="07XXXXXXXXX"
                inputMode="tel"
                className={FIELD}
                dir="ltr"
              />
            </label>
          </>
        )}

        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink">ملاحظة (اختياري)</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="أي تفاصيل عن التسليم"
            className={`${FIELD} resize-none`}
            dir="rtl"
          />
        </label>
      </div>
    </Modal>
  );
}
