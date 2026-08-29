# بصمة الدخول والخروج والخروج المؤقت — كلها على الجهاز

**Owner decisions, 2026-08-29 (same session the K40 first talked to us):**

1. **دخول / خروج / خروج مؤقت / رجوع all happen at the device.** The ATTLOG line already carries
   a status field we were throwing away — the real K40 sent `1\t2026-08-29 21:39:32\t0\t1\t…`,
   where that third column is the status key the worker pressed.
2. **إذن الادمن is removed from the خروج المؤقت, and الرصيد الشهري becomes the rule.** A break is
   free while the month's allowance lasts and costs `deduction_per_minute` beyond it —
   **whether or not anyone approved it**. The admin stops being a gate.
3. **A break nobody returned from is closed at the day's end, and the admin is told.**

## The status codes

ZKTeco's own numbering, as pressed on the device's function keys:

| status | meaning | what we do |
|---|---|---|
| `0` | دخول | normal attendance derivation (unchanged) |
| `1` | خروج | normal attendance derivation (unchanged) |
| `2` | خروج مؤقت | open a break |
| `3` | رجوع | close the open break |
| `4`/`5` | overtime in/out | normal attendance derivation |
| `null` | firmware sent nothing | normal attendance derivation |

⚠️ **Only 2 and 3 are special. Everything else — including a status we have never seen — falls
through to the existing first-in/last-out derivation**, which is the forgiving path and must stay
the default. A worker who never presses a key still gets a correct day.

## Rules

- **B1.** `status = 2` opens a break: `state='out'`, `left_at = the punch's own time`, against
  the attendance record for that punch's resolved shift.
- **B2.** `status = 3` closes the open break at the punch's time, then re-runs the month.
- **B3.** **Any other punch while a break is open closes it** — at that punch's time, with
  `auto_closed = TRUE` and an admin notification. This is the worker who walked back in and
  pressed nothing, and it is the common case, not the exception.
- **B4.** If that closing punch belongs to a **later** work_date, the break is closed at the
  **shift end of its own day**, never at the new punch's time. Otherwise a forgotten رجوع bills
  fifteen hours the next morning.
- **B5.** `status = 2` with **no attendance record yet** for that shift is NOT a break — it falls
  through to normal derivation and becomes the day's check-in. We never invent a break with no
  day to hang it on (`attendance_id` is `NOT NULL`).
- **B6.** `status = 3` with **no open break** falls through to normal derivation. It is just a
  punch, and treating it as an error would lose it.
- **B7.** A day with `status = 'overridden'` is untouched by any of this, exactly as today.

## The money change

`computeCharge` loses its `approved` argument:

```
free     = min(minutes, remaining_before_this_break)     // was: approved ? … : 0
deducted = minutes - free
amount   = deducted * deduction_per_minute
```

⚠️ **This is retroactive by construction.** `recomputeMonth` re-runs a worker's whole month on
every event, so the first device break of a month also re-prices every earlier break in it —
forgiving deductions that were charged only because nobody approved them. That is the decision,
not a side effect, but it means **the deploy changes existing salary transactions** for the
current month. `approval` stays on the table as history and is read by nothing that computes
money.

## Not in scope

- The phone بصمة stays live. Removing it is still Task 8 of the K40 plan and still waits on a
  full day of watched device punches.
- The device's own screen wording. What a worker sees when they press F2 is firmware text.
