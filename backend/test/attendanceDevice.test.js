'use strict';
// Raw K40 punches → staff_attendance_records. Runs against the LAPTOP-LOCAL dev PG.
// Self-cleaning, house pattern (see test/attendanceBreaks.test.js / optionGroupAudience.test.js).
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { query, tx } = require('../lib/db');
const { zonedToUtc } = require('../lib/iclockProtocol');
const device = require('../lib/attendanceDevice');
// The admin half — «أرقام جهاز بلا اسم» and «اربط بموظف» are driven directly (they are plain
// controller functions), so test 8b exercises the REAL queries rather than a copy of them.
const devices = require('../controllers/attendanceDeviceController');

function mockRes() {
  const res = {
    statusCode: 200, body: null,
    status(c) { res.statusCode = c; return res; },
    json(b) { res.body = b; return res; },
  };
  return res;
}

// ingestPunches runs each punch inside a SAVEPOINT so one bad row can't poison the whole
// batch's Postgres transaction — that only makes sense inside a transaction the CALLER owns
// (backend/lib/attendanceDevice.js's own header comment spells this out). Task 5's Express
// route will wrap it in `tx()`; these tests do the same instead of passing a bare `{ query }`.
async function ingest(punches, rejects = []) {
  return tx((client) => device.ingestPunches(client, DEVICE_SN, punches, rejects));
}

/**
 * Derive punches AT THE TIMES THEY CARRY, bypassing ingestPunches' server-clock stamp.
 *
 * ⚠️ Why this helper exists, 2026-08-30: `ingestPunches` now stamps `punched_at` with the
 * moment the batch ARRIVED, not the device's reading (owner decision — the K40's wall clock
 * was wrong on site; see the function's header). That makes it useless for testing the SHIFT
 * MATH, which is about a punch landing at 09:04 or 23:40 or five past midnight — every one of
 * those tests would otherwise be asserting against "now".
 *
 * So the two concerns are tested apart: test 1 pins the ingest contract (the stamp is the
 * arrival), and everything below pins `applyPunch`'s resolution against a chosen instant.
 * This mirrors the real replay path — `assignUnmapped` also applies STORED punches rather
 * than freshly-arrived ones — so it is not a synthetic shortcut.
 */
async function replay(punches) {
  return tx(async (client) => {
    const actions = [];
    for (const p of punches) {
      const { rows } = await client.query(
        `INSERT INTO punch_raw
           (device_sn, device_pin, device_ts, punched_at, raw_status, raw_verify, raw_line)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (device_sn, device_pin, device_ts, raw_status) DO NOTHING
         RETURNING id`,
        [DEVICE_SN, p.device_pin, p.device_ts, p.punched_at, p.raw_status, p.raw_verify, p.raw_line]
      );
      if (rows.length) actions.push(await device.applyPunch(client, { ...p, id: rows[0].id }));
    }
    return { stored: actions.length, actions };
  });
}

const TAG = `ZZTEST-adev-${crypto.randomUUID().slice(0, 8)}`;
const DEVICE_SN = `${TAG}-SN`;
const fx = { users: [], pins: [], holidays: [] };

function freshPhone() {
  return '077' + String(crypto.randomInt(0, 1e8)).padStart(8, '0');
}

/**
 * A staff member with a deterministic per-user attendance override.
 * `override: false` skips the staff_attendance_user_settings row entirely, so the user
 * inherits the SHOP-WIDE weekday schedule (staff_schedule_days) instead — required for any
 * test that needs الجمعة's real midnight-crossing shift, since shiftForDate documents that a
 * personal override replaces the shop's hours on every day of the week, Friday included.
 */
async function mkStaff({ start = '09:00', end = '22:00', grace = 0, rate = 100, required = true, override = true } = {}) {
  const { rows } = await query(
    `INSERT INTO users (name, phone, password_hash, role)
     VALUES ($1, $2, 'x', 'staff') RETURNING id`,
    [`${TAG}-staff`, freshPhone()]
  );
  const userId = rows[0].id;
  fx.users.push(userId);
  if (override) {
    await query(
      `INSERT INTO staff_attendance_user_settings
         (user_id, start_time, end_time, grace_minutes, deduction_per_minute, attendance_required)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, start, end, grace, rate, required]
    );
  }
  return userId;
}

async function mkPin(userId) {
  const pin = await device.allocatePin({ query });
  await query(
    `INSERT INTO staff_device_pins (user_id, pin, push_state) VALUES ($1, $2, 'confirmed')`,
    [userId, pin]
  );
  fx.pins.push(pin);
  return pin;
}

/** Build a Punch the way parseAttlog would, from a Baghdad-local 'YYYY-MM-DD HH:MM:SS'. */
function mkPunch(pin, localStr, { status = 0, verify = 1 } = {}) {
  return {
    device_pin: String(pin),
    device_ts: localStr,
    punched_at: zonedToUtc(localStr, 'Asia/Baghdad'),
    raw_status: status,
    raw_verify: verify,
    raw_line: `${pin}\t${localStr}\t${status}\t${verify}`,
  };
}

/** The next Friday (weekday 5) at least `daysOut` days from now, as 'YYYY-MM-DD'. */
function nextFriday(daysOut = 21) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysOut);
  while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

test.after(async () => {
  await query(`DELETE FROM punch_raw WHERE device_sn = $1`, [DEVICE_SN]);
  await query(`DELETE FROM staff_attendance_records WHERE user_id = ANY($1::uuid[])`, [fx.users]);
  await query(`DELETE FROM staff_device_pins WHERE pin = ANY($1::int[])`, [fx.pins]);
  await query(`DELETE FROM staff_attendance_user_settings WHERE user_id = ANY($1::uuid[])`, [fx.users]);
  await query(`DELETE FROM staff_holidays WHERE work_date = ANY($1::date[])`, [fx.holidays]);
  await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [fx.users]);
  const left = await query(`SELECT count(*)::int n FROM users WHERE name LIKE $1`, [`${TAG}%`]);
  assert.equal(left.rows[0].n, 0, 'fixture rows left behind');
});

/**
 * ⚠️ THIS TEST WAS INVERTED ON 2026-08-30 AND THAT IS THE POINT OF IT.
 *
 * It used to be «lateness from the PUNCH time, not now()», and it drove the whole ingest
 * design: a batch buffered through an internet outage replayed at the times the fingers
 * actually touched the sensor. The owner overruled that after the K40's own clock was found
 * wrong on site — a wrong clock silently mis-marks every تأخير, and there is no way for
 * anyone to notice from the screen. Baghdad time now comes from OUR server.
 *
 * The cost is stated plainly in `ingestPunches`' header and is not hypothetical: punches that
 * arrive in one batch after an outage all get that batch's arrival time. If this test is ever
 * flipped back, flip the header comment and the HANDOFF landmine with it — do not leave the
 * code claiming one rule and the suite asserting the other.
 */
test('1. the stamp is the ARRIVAL time, not the device\'s clock — and lateness follows it', async () => {
  const userId = await mkStaff({ start: '09:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);

  // A device whose clock is ten minutes slow. Under the old rule this punch would have been
  // filed ten minutes ago; under the arrival rule the device's opinion changes nothing.
  // ⚠️ It must stay UNDER BUFFERED_AFTER_MS (30 min): anything older is read as a buffered
  // backlog and keeps its finger time (tests 1b/1c) — three hours was the value until 2026-10-05.
  const nowLocal = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date()).reduce((a, p) => { a[p.type] = p.value; return a; }, {});
  const wrongClock = new Date(Date.now() - 10 * 60 * 1000);
  const wrongLocal = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(wrongClock).reduce((a, p) => { a[p.type] = p.value; return a; }, {});
  const localStr = `${wrongLocal.year}-${wrongLocal.month}-${wrongLocal.day} ${wrongLocal.hour}:${wrongLocal.minute}:${wrongLocal.second}`;

  // Lateness is measured from NOW against the 09:00 start — the device's three-hour error
  // must not appear in it.
  const expectedLate = Math.max(0, Number(nowLocal.hour) * 60 + Number(nowLocal.minute) - 9 * 60);

  const before = Date.now();
  const punch = mkPunch(pin, localStr);
  const result = await ingest([punch]);
  const after = Date.now();
  assert.equal(result.stored, 1);
  assert.equal(result.duplicate, 0);

  const { rows } = await query(
    `SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId]
  );
  assert.equal(rows.length, 1);
  const rec = rows[0];
  const stamped = new Date(rec.check_in_at).getTime();
  assert.ok(stamped >= before && stamped <= after,
    `check_in_at must be the arrival instant, got ${rec.check_in_at}`);
  assert.notEqual(stamped, punch.punched_at.getTime(), 'the device clock must not have been used');
  assert.ok(Math.abs(rec.late_minutes - expectedLate) <= 1,
    `expected ~${expectedLate} late minutes (arrival vs 09:00), got ${rec.late_minutes}`);

  // The device's own reading survives as evidence — it is what an admin overriding a record
  // after an outage has to work from, and it is still the dedupe key.
  // `device_ts` is a timestamp column, not text, so it comes back as a Date — read it back
  // formatted in Baghdad, which is the zone it was written in.
  const { rows: raw } = await query(
    `SELECT to_char(device_ts AT TIME ZONE 'Asia/Baghdad', 'YYYY-MM-DD HH24:MI:SS') AS ts
       FROM punch_raw WHERE device_sn = $1 AND device_pin = $2`,
    [DEVICE_SN, String(pin)]
  );
  assert.equal(raw.length, 1);
  assert.equal(raw[0].ts, localStr);
});

/** 'YYYY-MM-DD HH:MM:SS' in Baghdad for an instant. */
function baghdadStr(date) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date).reduce((a, x) => { a[x.type] = x.value; return a; }, {});
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}`;
}

/**
 * 2026-10-05: the K40 came back from a 28h outage and uploaded everything at 17:40, so six
 * people who walked in at 09:08–09:15 were stamped 17:40 and charged 505 minutes. A punch that
 * ARRIVES old is a buffered punch, and its device reading is the only evidence of the finger.
 */
test('1b. a BUFFERED punch (arrives hours late) keeps its finger time, not the arrival', async () => {
  const userId = await mkStaff({ start: '00:00', end: '23:59', grace: 0, rate: 100 });
  const pin = await mkPin(userId);
  const fingerAt = new Date(Date.now() - 5 * 60 * 60 * 1000);   // 5h ago, in the device's memory
  const punch = mkPunch(pin, baghdadStr(fingerAt));

  const result = await ingest([punch]);
  assert.equal(result.stored, 1);
  assert.equal(result.buffered, 1);

  const { rows } = await query(
    `SELECT check_in_at FROM staff_attendance_records WHERE user_id = $1`, [userId]);
  assert.equal(rows.length, 1);
  assert.equal(new Date(rows[0].check_in_at).getTime(), punch.punched_at.getTime(),
    'a buffered punch must be filed at its device reading');
  const { rows: raw } = await query(
    `SELECT punched_at FROM punch_raw WHERE device_sn = $1 AND device_pin = $2`,
    [DEVICE_SN, String(pin)]);
  assert.equal(new Date(raw[0].punched_at).getTime(), punch.punched_at.getTime());
});

test('1c. a punch older than the 72h ceiling is NOT trusted — arrival time is used', async () => {
  const userId = await mkStaff({ start: '00:00', end: '23:59', grace: 0, rate: 100 });
  const pin = await mkPin(userId);
  const punch = mkPunch(pin, baghdadStr(new Date(Date.now() - 100 * 60 * 60 * 1000)));
  const before = Date.now();
  const result = await ingest([punch]);
  assert.equal(result.buffered, 0);
  const { rows } = await query(
    `SELECT check_in_at FROM staff_attendance_records WHERE user_id = $1`, [userId]);
  const stamped = new Date(rows[0].check_in_at).getTime();
  assert.ok(stamped >= before, 'a reading that implausibly old must fall back to arrival');
});

test('2. re-ingesting the identical batch stores 0 and duplicates N', async () => {
  const userId = await mkStaff();
  const pin = await mkPin(userId);
  const punches = [mkPunch(pin, '2027-01-11 09:04:00'), mkPunch(pin, '2027-01-11 12:00:00')];

  const first = await ingest(punches);
  assert.equal(first.stored, 2);
  assert.equal(first.duplicate, 0);

  const second = await ingest(punches);
  assert.equal(second.stored, 0);
  assert.equal(second.duplicate, 2);
});

// ⚠️ The second punch is at 22:00, the shift's own end, NOT mid-afternoon as it was until
// 2026-08-30. Under the sequence rule a punch while the shop is still open opens a خروج مؤقت;
// only one at or after the end time closes the day. Moving this time is the behaviour change,
// not a test convenience — test «S» below asserts the mid-shift half.
test('3. two punches in one shift produce one record, check_out_at = the later punch', async () => {
  const userId = await mkStaff();
  const pin = await mkPin(userId);
  const p1 = mkPunch(pin, '2027-01-12 09:04:00');
  const p2 = mkPunch(pin, '2027-01-12 22:00:00');

  await replay([p1, p2]);

  const { rows } = await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId]);
  assert.equal(rows.length, 1);
  assert.equal(new Date(rows[0].check_in_at).getTime(), p1.punched_at.getTime());
  assert.equal(new Date(rows[0].check_out_at).getTime(), p2.punched_at.getTime());
});

test('4. a third punch BETWEEN check-in and check-out changes nothing', async () => {
  const userId = await mkStaff();
  const pin = await mkPin(userId);
  const p1 = mkPunch(pin, '2027-01-13 09:04:00');
  const p2 = mkPunch(pin, '2027-01-13 18:10:00');
  const p3 = mkPunch(pin, '2027-01-13 13:00:00');

  await replay([p1, p2]);
  const before = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];

  const result = await replay([p3]);
  assert.equal(result.stored, 1);

  const after = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.equal(new Date(after.check_in_at).getTime(), new Date(before.check_in_at).getTime());
  assert.equal(new Date(after.check_out_at).getTime(), new Date(before.check_out_at).getTime());
  assert.equal(after.late_minutes, before.late_minutes);

  const raw = (await query(
    `SELECT ignored_reason, attendance_id FROM punch_raw WHERE device_sn = $1 AND device_ts = $2`,
    [DEVICE_SN, p3.device_ts]
  )).rows[0];
  assert.ok(raw.ignored_reason, 'the in-between punch should carry an ignored_reason');
  assert.equal(raw.attendance_id, before.id);
});

test('5. a punch earlier than check_in_at moves check-in back and recomputes late_minutes downward', async () => {
  const userId = await mkStaff({ start: '09:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);
  const late = mkPunch(pin, '2027-01-14 10:00:00'); // 60 min late
  const earlier = mkPunch(pin, '2027-01-14 09:10:00'); // 10 min late

  await replay([late]);
  const before = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.ok(Math.abs(before.late_minutes - 60) <= 1);

  await replay([earlier]);
  const after = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.equal(new Date(after.check_in_at).getTime(), earlier.punched_at.getTime());
  assert.ok(Math.abs(after.late_minutes - 10) <= 1, `expected ~10 late minutes, got ${after.late_minutes}`);
  // The old (later) check-in becomes the checkout, since it is later than the current one (none yet).
  assert.equal(new Date(after.check_out_at).getTime(), late.punched_at.getTime());
});

// ⚠️ The plan draft's scenario 6 (as written) asserts the OPPOSITE of the codebase's own
// documented, deliberate design and is factually wrong — verified against a real
// resolveStamp() call before writing this test, not assumed. HANDOFF.md's own landmine says
// it explicitly: "الجمعة ends at EXACTLY 00:00, so it has no after-midnight window, and that
// is correct — a 00:10 stamp is a new السبت shift." Mechanically: resolveStamp only files a
// stamp under the PREVIOUS day when `local.minutes < timeToMinutes(prev.end_time)`, and for a
// shift ending at exactly 00:00 that bound is 0 — no non-negative minute value can ever be
// less than 0, so the "belongs to previous day" branch is structurally unreachable for a
// midnight-ending shift. Do NOT "fix" lib/staffSchedule.js to make a 00:10 stamp roll back to
// الجمعة — that would contradict migration 093's own accepted behaviour and its landmine.
test('6a. a punch on الجمعة\'s own calendar date files under that date (no rollover needed)', async () => {
  // No personal override: this user must inherit the SHOP's Friday row (15:00 → 00:00) so the
  // real shop schedule — not a synthetic one — is what is under test.
  const userId = await mkStaff({ override: false });
  const pin = await mkPin(userId);
  const friday = nextFriday();
  const punch = mkPunch(pin, `${friday} 23:40:00`);
  await replay([punch]);

  const { rows } = await query(
    `SELECT to_char(work_date, 'YYYY-MM-DD') AS d FROM staff_attendance_records WHERE user_id = $1`,
    [userId]
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].d, friday);
});

test('6b. a stamp just after midnight on الجمعة\'s OWN calendar date is a new Saturday shift', async () => {
  const userId = await mkStaff({ override: false });
  const pin = await mkPin(userId);
  const friday = nextFriday();
  const saturdayCalendarDate = new Date(`${friday}T00:00:00Z`);
  saturdayCalendarDate.setUTCDate(saturdayCalendarDate.getUTCDate() + 1);
  const saturdayStr = saturdayCalendarDate.toISOString().slice(0, 10);
  const rollover = mkPunch(pin, `${saturdayStr} 00:10:00`);
  await replay([rollover]);

  const { rows } = await query(
    `SELECT to_char(work_date, 'YYYY-MM-DD') AS d FROM staff_attendance_records WHERE user_id = $1`,
    [userId]
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].d, saturdayStr, 'الجمعة ending at exactly 00:00 has no after-midnight window');
});

// The rollover mechanism DOES exist and DOES work — it just cannot be demonstrated against the
// real shop Friday (which ends at exactly 00:00, see 6a/6b above). A shift that genuinely
// extends past midnight (a per-user override, isolated from other tests/agents sharing this
// DB) exercises the actual belongs_to_previous_day branch in lib/staffSchedule.js.
test('6c. a shift that genuinely crosses midnight (22:00→02:00) rolls a post-midnight punch back to the previous day', async () => {
  const userId = await mkStaff({ start: '22:00', end: '02:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);
  const day1 = '2027-02-04'; // arbitrary Thursday-ish date, isolated by TAG-scoped fixtures
  const day2Date = new Date(`${day1}T00:00:00Z`);
  day2Date.setUTCDate(day2Date.getUTCDate() + 1);
  const day2 = day2Date.toISOString().slice(0, 10);

  const checkIn = mkPunch(pin, `${day1} 22:10:00`);
  const postMidnight = mkPunch(pin, `${day2} 01:00:00`); // before the 02:00 end — still "tonight"
  await replay([checkIn]);
  await replay([postMidnight]);

  const { rows } = await query(
    `SELECT to_char(work_date, 'YYYY-MM-DD') AS d, check_in_at, check_out_at
       FROM staff_attendance_records WHERE user_id = $1`,
    [userId]
  );
  assert.equal(rows.length, 1, 'both punches belong to the SAME overnight shift');
  assert.equal(rows[0].d, day1, 'a genuinely midnight-crossing shift files under the day it STARTED');

  // ⚠️ The 01:00 punch is INSIDE the shift, so under the sequence rule it is a خروج مؤقت, not
  // the خروج — this assertion changed on 2026-08-30 and the day being still open is correct.
  // Which punch closes a crossing shift is test 6d's problem, and the answer is "none of
  // them": see closeStaleOpenDay.
  assert.equal(rows[0].check_out_at, null);
  const brk = (await query(`SELECT attendance_id FROM staff_attendance_breaks WHERE user_id = $1`, [userId])).rows;
  assert.equal(brk.length, 1);
  assert.equal(brk[0].attendance_id, (await query(
    `SELECT id FROM staff_attendance_records WHERE user_id = $1`, [userId]
  )).rows[0].id, 'the break belongs to the shift that started yesterday');
});

/**
 * ⚠️ THE CASE THE SEQUENCE RULE CANNOT HANDLE ON ITS OWN, and مضر محمد is living it on prod
 * with a 22:16 → 10:15 shift. "A punch at or after the end closes the day" can never fire for
 * a midnight-crossing shift: resolveStamp files a stamp under the previous day only while it
 * is STRICTLY BEFORE that end, so the closing instant is already the next shift's دخول. The
 * next day's first punch is what closes the previous one, at its own scheduled end.
 */
test('6d. on a crossing shift the NEXT day\'s first punch closes the previous day and its open break', async () => {
  const userId = await mkStaff({ start: '22:00', end: '02:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);

  await replay([mkPunch(pin, '2027-02-11 22:10:00')]); // دخول
  await replay([mkPunch(pin, '2027-02-12 00:30:00')]); // خروج مؤقت, never returned from
  await replay([mkPunch(pin, '2027-02-12 22:05:00')]); // the NEXT night's دخول

  const recs = (await query(
    `SELECT to_char(work_date,'YYYY-MM-DD') d, check_out_at FROM staff_attendance_records
      WHERE user_id = $1 ORDER BY work_date`, [userId]
  )).rows;
  assert.equal(recs.length, 2);
  assert.equal(recs[0].d, '2027-02-11');
  assert.ok(recs[0].check_out_at, 'the stale night must have been closed');
  // Closed at the shift's own end (02:00 the following morning), not at the new punch's time.
  assert.equal(new Date(recs[0].check_out_at).getTime(),
    zonedToUtc('2027-02-12 02:00:00', 'Asia/Baghdad').getTime());
  assert.equal(recs[1].check_out_at, null, 'tonight is still open');

  const brk = (await query(
    `SELECT state, auto_closed, returned_at FROM staff_attendance_breaks WHERE user_id = $1`, [userId]
  )).rows;
  assert.equal(brk.length, 1);
  assert.equal(brk[0].state, 'returned');
  assert.equal(brk[0].auto_closed, true, 'an auto-closed break must be distinguishable from a real عودة');
});

test('7. a punch on a date in staff_holidays records late_minutes = 0', async () => {
  const userId = await mkStaff({ start: '09:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);
  const holidayDate = '2027-03-15';
  fx.holidays.push(holidayDate);
  await query(
    `INSERT INTO staff_holidays (work_date, label_ar) VALUES ($1, $2)`,
    [holidayDate, `${TAG}-عيد`]
  );

  const punch = mkPunch(pin, `${holidayDate} 14:00:00`); // hours after 09:00, would normally be late
  await replay([punch]);

  const { rows } = await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].late_minutes, 0);
});

test('8. a punch from an unmapped PIN stores user_id NULL and creates no record', async () => {
  const orphanPin = 60000 + Math.floor(Math.random() * 5000);
  const punch = mkPunch(orphanPin, '2027-01-16 09:04:00');

  const result = await ingest([punch]);
  assert.equal(result.stored, 1);

  const raw = (await query(
    `SELECT user_id, attendance_id FROM punch_raw WHERE device_sn = $1 AND device_pin = $2`,
    [DEVICE_SN, String(orphanPin)]
  )).rows[0];
  assert.equal(raw.user_id, null);
  assert.equal(raw.attendance_id, null);

  const recs = await query(
    `SELECT count(*)::int n FROM staff_attendance_records sar
      JOIN punch_raw pr ON pr.attendance_id = sar.id
     WHERE pr.device_sn = $2 AND pr.device_pin = $1`,
    [String(orphanPin), DEVICE_SN]
  );
  assert.equal(recs.rows[0].n, 0);
});

// ⚠️ REGRESSION GUARD, added 2026-08-31 after a filter shipped to production that emptied this
// screen. «تجاهل» hides a dismissed number by writing `ignored_reason = 'unmapped_dismissed'`,
// and the obvious way to filter that — `ignored_reason IS NULL` — is WRONG, because applyPunch
// already stamps every unclaimed punch with REASON_UNMAPPED. Filtering on NULL therefore hides
// EVERY unclaimed number and, worse, empties assignUnmapped's replay so naming a worker
// recovers none of the punches they already made. Both halves are asserted here.
test('8b. an unclaimed punch still LISTS and still REPLAYS — it carries REASON_UNMAPPED, not NULL', async () => {
  const orphanPin = 60000 + Math.floor(Math.random() * 5000);
  await ingest([mkPunch(orphanPin, '2027-02-10 09:05:00')]);

  // It really does carry a reason — this is the fact the broken filter tripped over.
  const raw = (await query(
    `SELECT ignored_reason FROM punch_raw WHERE device_sn = $1 AND device_pin = $2`,
    [DEVICE_SN, String(orphanPin)]
  )).rows[0];
  assert.ok(raw.ignored_reason, 'applyPunch stamps an unmapped punch with a reason');
  assert.notEqual(raw.ignored_reason, 'unmapped_dismissed');

  // 1. It must appear on «أرقام جهاز بلا اسم».
  const res = mockRes();
  await devices.listUnmapped({ query: {} }, res);
  assert.ok(
    res.body.data.some((r) => String(r.device_pin) === String(orphanPin)),
    'an unclaimed number vanished from the list — the filter is matching the wrong reason'
  );

  // 2. And naming a worker must still recover its punches. This is the whole reason raw
  //    punches are stored before they are understood.
  const userId = await mkStaff();
  const assignRes = mockRes();
  await devices.assignUnmapped(
    { params: { pin: String(orphanPin) }, body: { user_id: userId } },
    assignRes
  );
  assert.ok(assignRes.body.meta, `assign failed: ${JSON.stringify(assignRes.body)}`);
  assert.ok(
    assignRes.body.meta.replayed >= 1,
    `the replay recovered nothing (replayed=${assignRes.body.meta.replayed})`
  );
  // ⚠️ Park it immediately. `linkPin` leaves a new pin at push_state='pending', and
  // iclockRoute.test.js's self-healing push is shop-wide BY DESIGN — `node --test` runs the two
  // files in parallel, so a pending pin born here is a legitimate candidate over there and
  // steals the poll its fixture was asserting on.
  await query(`UPDATE staff_device_pins SET push_state = 'confirmed' WHERE pin = $1`, [orphanPin]);
  fx.pins.push(orphanPin);
});

/**
 * RULE 5 — what an `overridden` day does and does not accept.
 *
 * The day is frozen against derivation with exactly one hole in it: the worker going home.
 * Before that hole existed, repairing a day's check-in froze it so hard that NOBODY could
 * check out of it — measured on prod 2026-09-01, seven workers, zero checkouts. Each test
 * below pins one edge of the hole, and 9a is the original "never touched" assertion kept
 * intact for the mid-shift case it still covers.
 *
 * ⚠️ These use replay(), not ingest(): ingest stamps punched_at with NOW, so «is the shift
 * over» would be decided by the wall clock the suite happens to run at.
 */
async function overriddenDay(punchLocal, { checkOut = null } = {}) {
  const userId = await mkStaff();               // 09:00 → 22:00, grace 0
  const pin = await mkPin(userId);
  await replay([mkPunch(pin, '2027-01-17 09:04:00')]);
  await query(
    `UPDATE staff_attendance_records
        SET status = 'overridden', check_out_at = $3, admin_note_ar = $2
      WHERE user_id = $1`,
    [userId, `${TAG}-admin ruled on this day`, checkOut]
  );
  const before = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  const actions = (await replay([mkPunch(pin, punchLocal)])).actions;
  const after = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  return { userId, pin, before, after, actions };
}

test('9a. an overridden day ignores a punch while the shop is still open (no break is invented)', async () => {
  const { userId, before, after, actions } = await overriddenDay('2027-01-17 20:00:00');
  assert.deepEqual(after, before, 'an overridden row must not be written to mid-shift');
  assert.deepEqual(actions, ['ignored']);
  const { rows } = await query(`SELECT count(*)::int AS n FROM staff_attendance_breaks WHERE user_id = $1`, [userId]);
  assert.equal(rows[0].n, 0, 'break minutes post to salary — an override must never grow one');
});

test('9b. an overridden day with no checkout DOES accept the departure punch', async () => {
  const { before, after, actions } = await overriddenDay('2027-01-17 22:10:00');
  assert.deepEqual(actions, ['extended']);
  assert.equal(
    new Date(after.check_out_at).toISOString(),
    zonedToUtc('2027-01-17 22:10:00', 'Asia/Baghdad').toISOString(),
    'the departure punch must land as the checkout'
  );
  // Everything the admin ruled on is still theirs.
  assert.equal(new Date(after.check_in_at).getTime(), new Date(before.check_in_at).getTime());
  assert.equal(after.late_minutes, before.late_minutes);
  assert.equal(after.deduction_amount, before.deduction_amount);
  assert.equal(after.status, 'overridden');
  assert.equal(after.admin_note_ar, before.admin_note_ar);
});

test('9c. an overridden day that already has a checkout is never moved', async () => {
  const { before, after, actions } = await overriddenDay('2027-01-17 23:30:00', {
    checkOut: zonedToUtc('2027-01-17 22:05:00', 'Asia/Baghdad'),
  });
  assert.deepEqual(after, before, "an admin's own checkout must not be overwritten");
  assert.deepEqual(actions, ['ignored']);
});

test('9d. the NEXT day closes an overridden open day at its own scheduled end', async () => {
  const userId = await mkStaff();               // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([mkPunch(pin, '2027-01-17 09:04:00')]);
  await query(
    `UPDATE staff_attendance_records SET status = 'overridden', check_out_at = NULL WHERE user_id = $1`,
    [userId]
  );

  await replay([mkPunch(pin, '2027-01-18 09:04:00')]);

  const { rows } = await query(
    `SELECT work_date, check_out_at, status FROM staff_attendance_records
      WHERE user_id = $1 AND work_date = '2027-01-17'`,
    [userId]
  );
  assert.equal(
    new Date(rows[0].check_out_at).toISOString(),
    zonedToUtc('2027-01-17 22:00:00', 'Asia/Baghdad').toISOString(),
    'a repaired day nobody punched out of must still close at the shift end, not stay open forever'
  );
  assert.equal(rows[0].status, 'overridden', 'closing it must not clear the admin ruling');
});

/**
 * THE SEQUENCE RULE — owner decision 2026-08-30.
 *   بصمة ١ دخول · ٢ خروج مؤقت · ٣ عودة · ٤ خروج
 * with the clock, not the count, deciding whether a punch is a break edge or the end of the
 * day: at/after the shift's end_time it closes the day, before it the punches alternate.
 */
test('S1. four punches read as دخول / خروج مؤقت / عودة / خروج, and the break is 32 minutes', async () => {
  const userId = await mkStaff({ start: '10:00', end: '22:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);

  // The owner's own example: out at 9:30 PM, back at 10:02 PM → 32 minutes.
  await replay([mkPunch(pin, '2027-03-08 10:05:00')]);
  await replay([mkPunch(pin, '2027-03-08 21:30:00')]);
  await replay([mkPunch(pin, '2027-03-08 22:02:00')]);
  await replay([mkPunch(pin, '2027-03-08 22:50:00')]);

  const rec = (await query(
    `SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId]
  )).rows;
  assert.equal(rec.length, 1);
  assert.equal(new Date(rec[0].check_in_at).getTime(),
    zonedToUtc('2027-03-08 10:05:00', 'Asia/Baghdad').getTime(), 'punch 1 is the دخول');
  assert.equal(new Date(rec[0].check_out_at).getTime(),
    zonedToUtc('2027-03-08 22:50:00', 'Asia/Baghdad').getTime(), 'punch 4 is the خروج');

  const brk = (await query(
    `SELECT * FROM staff_attendance_breaks WHERE user_id = $1`, [userId]
  )).rows;
  assert.equal(brk.length, 1, 'punches 2 and 3 are ONE break, not two');
  assert.equal(brk[0].state, 'returned');
  assert.equal(brk[0].minutes, 32, '21:30 → 22:02 is 32 minutes');
  // ⚠️ Money: an unapproved break is charged for EVERY minute (computeCharge), so a device
  // break must be born approved or the shop silently starts billing every worker.
  assert.equal(brk[0].approval, 'approved');
});

test('S2. a punch while the shop is still open opens a break — it is NOT the خروج', async () => {
  const userId = await mkStaff({ start: '10:00', end: '22:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);

  await replay([mkPunch(pin, '2027-03-09 10:05:00')]);
  await replay([mkPunch(pin, '2027-03-09 14:00:00')]);

  const rec = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.equal(rec.check_out_at, null, 'the day must still be open');
  const brk = (await query(`SELECT * FROM staff_attendance_breaks WHERE user_id = $1`, [userId])).rows;
  assert.equal(brk.length, 1);
  assert.equal(brk[0].state, 'out', 'the worker is still out');
});

test('S3. a second trip out the same day is its own break', async () => {
  const userId = await mkStaff({ start: '10:00', end: '22:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);

  await replay([mkPunch(pin, '2027-03-10 10:05:00')]);
  await replay([mkPunch(pin, '2027-03-10 13:00:00')]); // break 1 out
  await replay([mkPunch(pin, '2027-03-10 13:20:00')]); // break 1 back  → 20 min
  await replay([mkPunch(pin, '2027-03-10 17:00:00')]); // break 2 out
  await replay([mkPunch(pin, '2027-03-10 17:15:00')]); // break 2 back  → 15 min
  await replay([mkPunch(pin, '2027-03-10 22:30:00')]); // خروج

  const brk = (await query(
    `SELECT minutes, state FROM staff_attendance_breaks WHERE user_id = $1 ORDER BY left_at`,
    [userId]
  )).rows;
  assert.equal(brk.length, 2);
  assert.deepEqual(brk.map((b) => b.minutes), [20, 15]);
  assert.ok(brk.every((b) => b.state === 'returned'));

  const rec = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.equal(new Date(rec.check_out_at).getTime(),
    zonedToUtc('2027-03-10 22:30:00', 'Asia/Baghdad').getTime());
});

/**
 * THE PER-WORKER COOLDOWN — owner decision 2026-08-30. A finger resting on the sensor reads
 * twice, and under the sequence rule a stray second read would open a break nobody took.
 */
test('C1. the same worker punching again within 5 minutes is ignored — the owner\'s 10:15/10:16/10:17 case', async () => {
  const userId = await mkStaff({ start: '10:00', end: '22:00', grace: 0, rate: 100 });
  const pin = await mkPin(userId);

  await replay([mkPunch(pin, '2027-03-11 10:15:00')]);
  await replay([mkPunch(pin, '2027-03-11 10:16:00')]);
  await replay([mkPunch(pin, '2027-03-11 10:17:00')]);

  const rec = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows;
  assert.equal(rec.length, 1);
  assert.equal(rec[0].check_out_at, null, 'the repeats must not have become a خروج');
  const brk = (await query(`SELECT * FROM staff_attendance_breaks WHERE user_id = $1`, [userId])).rows;
  assert.equal(brk.length, 0, 'and must not have opened a خروج مؤقت either');

  // ⚠️ The cooldown runs from the last ACCEPTED punch (10:15), never from the last rejected
  // one — otherwise a worker tapping every four minutes locks themselves out all day.
  await replay([mkPunch(pin, '2027-03-11 10:21:00')]);
  const brkAfter = (await query(`SELECT * FROM staff_attendance_breaks WHERE user_id = $1`, [userId])).rows;
  assert.equal(brkAfter.length, 1, '10:21 is >5 min after 10:15 and must count');
});

test('C2. the cooldown is per WORKER — two people a minute apart both count', async () => {
  const a = await mkStaff({ start: '10:00', end: '22:00', grace: 0, rate: 100 });
  const b = await mkStaff({ start: '10:00', end: '22:00', grace: 0, rate: 100 });
  const pinA = await mkPin(a);
  const pinB = await mkPin(b);

  await replay([mkPunch(pinA, '2027-03-12 10:15:00')]);
  await replay([mkPunch(pinB, '2027-03-12 10:16:00')]);

  for (const [userId, who] of [[a, 'A'], [b, 'B']]) {
    const rec = (await query(`SELECT * FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows;
    assert.equal(rec.length, 1, `worker ${who} must have their own دخول`);
  }
});

test('10. allocatePin returns the lowest free number, skipping taken ones', async () => {
  const a = await mkStaff();
  const b = await mkStaff();
  const c = await mkStaff();
  const pinA = await mkPin(a); // e.g. 1
  const pinB = await mkPin(b); // e.g. 2
  await query(`DELETE FROM staff_device_pins WHERE pin = $1`, [pinB]);
  fx.pins = fx.pins.filter((p) => p !== pinB);

  const next = await device.allocatePin({ query });
  assert.equal(next, pinB, 'the freed pin must be reused before a brand-new higher number');

  const pinC = await mkPin(c);
  assert.equal(pinC, pinB);
  assert.notEqual(pinC, pinA);
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * THE PUNCH STATE KEYS — 2026-09-06.
 *
 * Until this date every punch the shop had ever taken carried `raw_status = 0`, because the
 * K40's «Punch State» feature was off, and the server guessed a punch's meaning from the
 * clock. The owner enabled it and mapped four keys; these values were MEASURED against a
 * real finger, not read from a manual (see PUNCH_STATE in lib/attendanceDevice.js):
 *
 *   255 nobody pressed · 0 ▲ دخول · 1 ▼ خروج نهائي · 4 ← أطلع مؤقت · 5 → رجعت
 *
 * ⚠️ 4/5 are INVERTED from the device's own English labels, on the owner's instruction.
 * Every test below states the Arabic meaning, which is what the sticker on the device says.
 */
const IN = 0, OUT = 1, BREAK_START = 4, BREAK_END = 5, NO_STATE = 255;

test('P1. → «أطلع مؤقت» opens a break even AFTER the shift end — the clock could never do that', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-08 09:04:00', { status: IN }),
    // 22:40 is past the shift end. Under the clock rule this HAD to be «خروج نهائي»; the
    // worker pressing → says otherwise, and the worker wins.
    mkPunch(pin, '2027-03-08 22:40:00', { status: BREAK_START }),
  ]);
  const { rows } = await query(
    `SELECT state, left_at FROM staff_attendance_breaks WHERE user_id = $1`, [userId]
  );
  assert.equal(rows.length, 1, 'the key must open a break regardless of the hour');
  assert.equal(rows[0].state, 'out');
  const rec = (await query(`SELECT check_out_at FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.equal(rec.check_out_at, null, 'and it must NOT have closed the day');
});

test('P2. ← «رجعت» closes the break at the punch, to the exact minute', async () => {
  const userId = await mkStaff();
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-09 09:04:00', { status: IN }),
    mkPunch(pin, '2027-03-09 13:00:00', { status: BREAK_START }),
    mkPunch(pin, '2027-03-09 13:37:00', { status: BREAK_END }),
  ]);
  const { rows } = await query(
    `SELECT state, minutes, auto_closed FROM staff_attendance_breaks WHERE user_id = $1`, [userId]
  );
  assert.equal(rows[0].state, 'returned');
  assert.equal(rows[0].minutes, 37, '13:00 → 13:37 is 37 minutes, not a rounded guess');
  assert.equal(rows[0].auto_closed, false, 'the worker named the minute — nothing was auto-closed');
});

test('P3. ▼ «خروج نهائي» before the shift ends closes the DAY — the accepted flaw is gone', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-10 09:04:00', { status: IN }),
    // 19:00 — three hours before closing. The clock rule opened a خروج مؤقت here and the
    // worker's day stayed open all night; that was documented as "the accepted flaw".
    mkPunch(pin, '2027-03-10 19:00:00', { status: OUT }),
  ]);
  const rec = (await query(
    `SELECT check_out_at FROM staff_attendance_records WHERE user_id = $1`, [userId]
  )).rows[0];
  assert.equal(
    new Date(rec.check_out_at).toISOString(),
    zonedToUtc('2027-03-10 19:00:00', 'Asia/Baghdad').toISOString(),
    'going home early must be a checkout, not a break'
  );
  const brk = await query(`SELECT count(*)::int n FROM staff_attendance_breaks WHERE user_id = $1`, [userId]);
  assert.equal(brk.rows[0].n, 0, 'and no break may be invented');
});

test('P4. ▼ with a break still running closes that break at the SHIFT END, flagged auto_closed', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-11 09:04:00', { status: IN }),
    mkPunch(pin, '2027-03-11 11:22:00', { status: BREAK_START }),
    // He forgot ←. This is علي اديب's shape (prod 2026-09-02): the departure punch found a
    // break that had been open since 11:22.
    mkPunch(pin, '2027-03-11 22:02:00', { status: OUT }),
  ]);
  const { rows } = await query(
    `SELECT state, minutes, auto_closed, returned_at FROM staff_attendance_breaks WHERE user_id = $1`,
    [userId]
  );
  assert.equal(rows[0].state, 'returned');
  assert.equal(
    new Date(rows[0].returned_at).toISOString(),
    zonedToUtc('2027-03-11 22:00:00', 'Asia/Baghdad').toISOString(),
    'the shift end, not the departure punch'
  );
  assert.equal(rows[0].auto_closed, true, 'the shop closed it, not the worker — the admin must see that');
  const rec = (await query(`SELECT check_out_at FROM staff_attendance_records WHERE user_id = $1`, [userId])).rows[0];
  assert.equal(
    new Date(rec.check_out_at).toISOString(),
    zonedToUtc('2027-03-11 22:02:00', 'Asia/Baghdad').toISOString(),
    'and the same punch still closes the day at its own time'
  );
});

test('P5. 255 — nobody pressed a key — falls back to the clock rule, unchanged', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-12 09:04:00', { status: NO_STATE }),
    // Mid-shift with no key: the old rule says this is a break edge, and it must stay that way
    // or every punch taken before 2026-09-06 changes meaning retroactively.
    mkPunch(pin, '2027-03-12 14:00:00', { status: NO_STATE }),
  ]);
  const { rows } = await query(
    `SELECT state FROM staff_attendance_breaks WHERE user_id = $1`, [userId]
  );
  assert.equal(rows.length, 1, 'an unknown state must derive exactly as it did before');
  assert.equal(rows[0].state, 'out');
});

test('P6. the 5-minute cooldown drops a repeat of the SAME key, never two different ones', async () => {
  const userId = await mkStaff();
  const pin = await mkPin(userId);
  const { actions } = await replay([
    mkPunch(pin, '2027-03-13 09:04:00', { status: IN }),
    mkPunch(pin, '2027-03-13 13:00:00', { status: BREAK_START }),
    // Six seconds later, the other key. This is the owner's own acceptance test on the real
    // device (16:36:35 then 16:36:39) — a deliberate pair, not one finger read twice.
    mkPunch(pin, '2027-03-13 13:00:06', { status: BREAK_END }),
    // And now the same key twice inside the window: that IS one touch.
    mkPunch(pin, '2027-03-13 13:00:20', { status: BREAK_END }),
  ]);
  assert.deepEqual(actions, ['created', 'break_start', 'break_end', 'ignored']);
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * THE NIGHT SHIFT — the +24h wrap must follow `belongs_to_previous_day`, not the clock.
 */
test('N1. a night-shift worker arriving in the MORNING is early, not 742 minutes late', async () => {
  // مضر محمد's shift as it stands on prod: 22:16 → 10:15.
  const userId = await mkStaff({ start: '22:16', end: '10:15' });
  const pin = await mkPin(userId);
  // 10:53 — after his shift's end, so it is tonight's arrival, eleven hours EARLY.
  await replay([mkPunch(pin, '2027-03-14 10:53:00', { status: IN })]);
  const rec = (await query(
    `SELECT late_minutes, deduction_amount, status FROM staff_attendance_records WHERE user_id = $1`,
    [userId]
  )).rows[0];
  assert.equal(rec.late_minutes, 0, 'prod recorded 742 here, five days running');
  assert.equal(Number(rec.deduction_amount), 0);
  assert.equal(rec.status, 'present');
});

test('N2. but a night-shift stamp AFTER midnight is still late — the wrap has to survive', async () => {
  const userId = await mkStaff({ start: '22:16', end: '10:15' });
  const pin = await mkPin(userId);
  // 00:10 is inside the after-midnight window, so it belongs to the PREVIOUS day's shift and
  // is genuinely 1h54 late. Deleting the wrap entirely would forgive this.
  // ⚠️ April, not March: test 7 above makes 2027-03-15 a shop holiday, and a holiday scores
  // 0 lateness by design — this test would then pass for the wrong reason.
  await replay([mkPunch(pin, '2027-04-16 00:10:00', { status: IN })]);
  const rec = (await query(
    `SELECT work_date, late_minutes FROM staff_attendance_records WHERE user_id = $1`, [userId]
  )).rows[0];
  assert.equal(rec.late_minutes, 114, '22:16 → 00:10 is 114 minutes');
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * AFTER MIDNIGHT — the shop shuts at 22:00 and people punch out at 00:17.
 */
test('M1. a خروج after midnight closes YESTERDAY — it must not open a phantom day', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00, does not cross midnight
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-17 09:04:00', { status: IN }),
    mkPunch(pin, '2027-03-18 00:17:00', { status: NO_STATE }),
  ]);
  const { rows } = await query(
    `SELECT work_date, check_in_at, check_out_at FROM staff_attendance_records
      WHERE user_id = $1 ORDER BY work_date`,
    [userId]
  );
  assert.equal(rows.length, 1, 'prod grew a second record here and called 00:17 a check-IN');
  assert.equal(
    new Date(rows[0].check_out_at).toISOString(),
    zonedToUtc('2027-03-18 00:17:00', 'Asia/Baghdad').toISOString(),
    'the real punch, not a 22:00 fabricated by closeStaleOpenDay'
  );
});

test('M2. an early ARRIVAL the next morning still opens a new day', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-19 09:04:00', { status: IN }),
    // 08:40 the next morning is past the window AND past the 08:00 cutoff. Reading it as
    // yesterday's departure would eat the worker's whole day.
    mkPunch(pin, '2027-03-20 08:40:00', { status: NO_STATE }),
  ]);
  const { rows } = await query(
    `SELECT work_date, check_out_at FROM staff_attendance_records WHERE user_id = $1 ORDER BY work_date`,
    [userId]
  );
  assert.equal(rows.length, 2);
  assert.equal(
    new Date(rows[0].check_out_at).toISOString(),
    zonedToUtc('2027-03-19 22:00:00', 'Asia/Baghdad').toISOString(),
    'yesterday still closes at its own scheduled end'
  );
});

test('M3. an explicit ▼ skips the 08:00 cutoff — a night shift really does end in the morning', async () => {
  const userId = await mkStaff({ start: '16:00', end: '04:00' });
  const pin = await mkPin(userId);
  await replay([
    mkPunch(pin, '2027-03-21 16:04:00', { status: IN }),
    // 09:00 is past the cutoff but only five hours past a 04:00 shift end. Without the key
    // this opens a new day; with ▼ the worker has said what it is.
    mkPunch(pin, '2027-03-22 09:00:00', { status: OUT }),
  ]);
  const { rows } = await query(
    `SELECT work_date, check_out_at FROM staff_attendance_records WHERE user_id = $1 ORDER BY work_date`,
    [userId]
  );
  assert.equal(rows.length, 1);
  assert.equal(
    new Date(rows[0].check_out_at).toISOString(),
    zonedToUtc('2027-03-22 09:00:00', 'Asia/Baghdad').toISOString()
  );
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * «إلغاء مبلغ التأخير» WAIVES MONEY WITHOUT FREEZING THE DAY (see overrideRecord's freeze_day).
 */
test('F1. a waived تأخير leaves the rest of the day live — breaks and the checkout still land', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00
  const pin = await mkPin(userId);
  await replay([mkPunch(pin, '2027-03-23 09:40:00', { status: IN })]);
  // Exactly what the button does now: zero the money, stamp overridden_at, leave `status`.
  await query(
    `UPDATE staff_attendance_records
        SET late_minutes = 0, deduction_amount = 0, overridden_at = NOW(),
            admin_note_ar = 'إلغاء مبلغ التأخير من الأدمن'
      WHERE user_id = $1`,
    [userId]
  );
  const { actions } = await replay([
    mkPunch(pin, '2027-03-23 18:21:00', { status: BREAK_START }),
    mkPunch(pin, '2027-03-23 18:32:00', { status: BREAK_END }),
    mkPunch(pin, '2027-03-23 23:02:00', { status: OUT }),
  ]);
  assert.deepEqual(actions, ['break_start', 'break_end', 'extended'],
    'prod dropped all three of these as «ما ينلمس» and fabricated a midnight checkout');
  const rec = (await query(
    `SELECT check_out_at, late_minutes FROM staff_attendance_records WHERE user_id = $1`, [userId]
  )).rows[0];
  assert.equal(
    new Date(rec.check_out_at).toISOString(),
    zonedToUtc('2027-03-23 23:02:00', 'Asia/Baghdad').toISOString()
  );
  assert.equal(rec.late_minutes, 0, 'and the waiver still stands');
});

test('F2. an EARLIER punch never re-charges a تأخير the admin already cancelled', async () => {
  const userId = await mkStaff();                       // 09:00 → 22:00, grace 0, rate 100
  const pin = await mkPin(userId);
  await replay([mkPunch(pin, '2027-03-24 11:00:00', { status: IN })]);
  await query(
    `UPDATE staff_attendance_records
        SET late_minutes = 0, deduction_amount = 0, overridden_at = NOW() WHERE user_id = $1`,
    [userId]
  );
  // A punch from 10:00 arrives late (a replay, or a PIN mapped after the fact). Rule 3 moves
  // the check-in back — and used to recompute 60 minutes of تأخير on top of the waiver.
  await replay([mkPunch(pin, '2027-03-24 10:00:00', { status: IN })]);
  const rec = (await query(
    `SELECT check_in_at, late_minutes, deduction_amount FROM staff_attendance_records WHERE user_id = $1`,
    [userId]
  )).rows[0];
  assert.equal(
    new Date(rec.check_in_at).toISOString(),
    zonedToUtc('2027-03-24 10:00:00', 'Asia/Baghdad').toISOString(),
    'the earlier punch is still the truth about when he arrived'
  );
  assert.equal(rec.late_minutes, 0, "but the admin's ruling on the money is untouchable");
  assert.equal(Number(rec.deduction_amount), 0);
});
