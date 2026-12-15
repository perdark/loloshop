const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { authRequired, requireRole } = require('../middleware/auth');
const c = require('../controllers/adminController');
const orders = require('../controllers/orderController');
const salary = require('../controllers/salaryController');
const staff = require('../controllers/staffController');
const attendance = require('../controllers/attendanceController');
const attendanceBreaks = require('../controllers/attendanceBreakController');
const devices = require('../controllers/attendanceDeviceController');
const customOrders = require('../controllers/adminCustomOrderController');
const payouts = require('../controllers/payoutController');
const { setRetailBookingLock } = require('../lib/retailBookingLock');
const { setSeasonTheme } = require('../lib/seasonTheme');
const discounts = require('../controllers/discountController');
const { imageUpload, imageUploadLimit, validateUploadedImage } = require('../lib/upload');
const { gatewayStatus } = require('../lib/otp');

router.use(authRequired, requireRole('admin'));

router.get('/analytics', c.analytics);
router.get('/accounting', c.accounting);
router.get('/payouts', payouts.adminDashboard);
router.post('/payouts', payouts.recordManualPayout);
router.put('/payout-accounts/:userId', payouts.adminSaveAccount);
router.get('/orders', orders.listOrders);
router.get('/custom-order/config', customOrders.customOrderConfig);
router.post('/custom-order', customOrders.createCustomOrder);
router.post('/custom-order/uploads/image', imageUploadLimit, imageUpload.single('file'), validateUploadedImage, customOrders.uploadImage);
router.get('/custom-order/students-search', require('../controllers/orderEditController').studentsSearch);
router.patch('/orders/:id/cost', c.updateOrderCost);

// «التكاليف والربح الحقيقي» — the cost model (migration 113) and the P&L built on it.
const costs = require('../controllers/costController');
router.get('/costs/model', costs.getModel);
router.get('/costs/pnl', costs.pnl);
router.post('/costs/items', costs.createItem);
router.patch('/costs/items/:id', costs.updateItem);
router.delete('/costs/items/:id', costs.deleteItem);
router.post('/costs/lines', costs.createLine);
router.patch('/costs/lines/:id', costs.updateLine);
router.delete('/costs/lines/:id', costs.deleteLine);
router.post('/costs/expenses', costs.createExpense);
router.patch('/costs/expenses/:id', costs.updateExpense);
router.delete('/costs/expenses/:id', costs.deleteExpense);
router.patch('/costs/settings', costs.updateSettings);
router.delete('/orders/:id', c.deleteOrder);
router.patch('/checkout-groups/:id', c.updateCheckoutGroup);
router.get('/reps-overview', c.repsOverview);
router.get('/visitors', c.visitorsStats);
// «تقرير الموظفين اليومي» — app-opens + بصمة + breaks + production actions, one row per
// employee. The four signals stay SEPARATE columns on purpose; lib/staffPresence.js says why.
router.get('/staff-daily-report', require('../controllers/adminConsoleController').staffDailyReport);

router.get('/wholesalers', c.listWholesalers);
router.post('/wholesalers', c.createWholesaler);
router.patch('/wholesalers/:id', c.updateWholesaler);
router.patch('/wholesalers/:id/deadline', c.updateDeadline);
router.patch('/wholesalers/:id/pricing', c.updatePricing);
router.get('/wholesalers/:id/sash-config', c.getWholesalerSashConfig);
router.put('/wholesalers/:id/sash-config', c.updateWholesalerSashConfig);
router.get('/wholesalers/:id/students', c.wholesalerStudents);
router.get('/wholesalers/:id/orders', staff.wholesalerOrders);
router.get('/wholesalers/:id/archive-preview', c.wholesalerArchivePreview);
router.post('/wholesalers/:id/archive', c.archiveWholesaler);
router.post('/wholesalers/:id/restore', c.restoreWholesaler);
router.delete('/wholesalers/:id', c.deleteWholesaler);
router.post('/students/:id/edit-exception', c.toggleEditException);

// Staff management (admin only)
router.get('/staff', c.listStaff);
router.post('/staff', c.createStaff);
router.patch('/staff/:id/type', c.updateStaffType);
router.patch('/staff/:id/scope', c.updateStaffScope);
router.patch('/staff/:id/password', c.updateStaffPassword);
router.delete('/staff/:id', c.deleteStaff);

// Staff payroll + activity (admin only)
router.get('/staff/:id/salary', salary.getStaffSalary);
router.post('/staff/:id/salary', salary.setStaffSalary);
router.post('/staff/:id/salary/bonus', salary.addBonus);
router.post('/staff/:id/salary/deduction', salary.addDeduction);
router.delete('/staff/:id/salary/transactions/:txnId', salary.removeTransaction);
router.get('/staff/:id/activity', salary.getStaffActivity);
router.get('/staff/:id/goal', salary.getStaffGoal);
router.post('/staff/:id/goal', salary.setStaffGoal);

// Staff attendance / بصمة الموظفين (admin only)
router.get('/attendance/settings', attendance.getSettings);
router.patch('/attendance/settings', attendance.updateSettings);
router.get('/attendance/staff-settings', attendance.listUserSettings);
router.put('/attendance/staff-settings/:userId', attendance.setUserSettings);
router.delete('/attendance/staff-settings/:userId', attendance.deleteUserSettings);
// جدول الدوام الأسبوعي + الإجازات (migration 093). The week is written whole — see
// attendanceController.updateSchedule for why a per-day PATCH is deliberately not offered.
router.get('/attendance/schedule', attendance.getSchedule);
router.put('/attendance/schedule', attendance.updateSchedule);
router.post('/attendance/holidays', attendance.addHoliday);
router.delete('/attendance/holidays/:date', attendance.deleteHoliday);
router.get('/attendance/calendar', attendance.calendar);
router.get('/attendance/records', attendance.listRecords);
router.patch('/attendance/records/:id/override', attendance.overrideRecord);

// الخروج المؤقت — the admin side: who is asking, who is out, who is over their
// monthly allowance. `balances` is declared before `:id` so it isn't shadowed.
router.get('/attendance/breaks/balances', attendanceBreaks.listBalances);
router.get('/attendance/breaks', attendanceBreaks.listBreaks);
router.post('/attendance/breaks/:id/approve', attendanceBreaks.approveBreak);
router.post('/attendance/breaks/:id/reject', attendanceBreaks.rejectBreak);
router.patch('/attendance/breaks/:id', attendanceBreaks.correctBreak);

// جهاز البصمة (ZKTeco K40 عبر ADMS) — migration 094. Registering a serial is a PREREQUISITE:
// routes/iclock.js drops an unregistered serial silently, so nothing lands until this screen
// has been used once. `/unmapped/:pin/assign` is the one that also replays that pin's stored
// punches — see the header of attendanceDeviceController.js.
router.get('/attendance/devices', devices.listDevices);
router.post('/attendance/devices', devices.registerDevice);
router.patch('/attendance/devices/:sn', devices.updateDevice);
router.get('/attendance/pins', devices.listPins);
router.put('/attendance/pins/:userId', devices.setPin);
router.delete('/attendance/pins/:userId', devices.deletePin);
router.get('/attendance/unmapped', devices.listUnmapped);
router.post('/attendance/unmapped/:pin/assign', devices.assignUnmapped);
router.get('/attendance/rejects', devices.listRejects);

// Site settings — discount popup promo config
router.patch('/promo', c.updatePromo);

// «إنهاء الخصومات» — read which products carry a «السعر قبل الخصم» and what it did to their
// price, then put the prices back and clear it. GET writes nothing; POST writes only what the
// caller sends back from that report. Why it is a screen and not a migration: lib/discountRestore.js.
router.get('/discounts', discounts.report);
router.post('/discounts/end', discounts.end);

// «ابدأ الخصومات» — the mirror of the two above: read what a round could touch, then apply it.
// Same read-then-write split, same reason (lib/discountRound.js).
// إحصائيات التطبيق — device_tokens (a FLOOR on installs) and app_opens (real usage since 087)
// side by side. lib/appPresence.js explains why the two are never added together.
router.get('/app-stats', c.appStats);
router.get('/usage', c.usageStats);

// «إرسال إشعار» — a notification a HUMAN wrote. Read the reach first, then send; the send
// writes `notifications` rows and lets lib/pushOutbox.js deliver them.
// ⚠️ A push cannot be recalled. The three guards are in lib/pushBroadcast.js.
const pushSendLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: 'وصلت للحد: ٥ إشعارات بالساعة', code: 'ERR_RATE_LIMIT' },
});
router.get('/push/audience', c.pushAudience);
router.get('/push/history', c.pushHistory);
router.post('/push', pushSendLimit, c.pushSend);

router.get('/discounts/candidates', discounts.candidates);
router.post('/discounts/start', discounts.start);

// Site settings — maintenance mode flag
router.patch('/maintenance', c.updateMaintenance);

// Site settings — «قفل الحجز للمفرد». Gates retail-without-rep order creation only;
// admin/staff custom orders are untouched (see lib/retailBookingLock.js).
router.patch('/retail-booking', async (req, res) => {
  const msg = typeof req.body?.message_ar === 'string' ? req.body.message_ar.trim() : '';
  if (msg.length > 300) {
    return res.status(400).json({ error: 'الرسالة طويلة جداً (الحد 300 حرف)', code: 'ERR_VALIDATION' });
  }
  res.json({ data: await setRetailBookingLock({ active: req.body?.active, message_ar: msg }) });
});

// Site settings — ثيم رأس السنة: mode auto (15/12→7/1) · on · off (lib/seasonTheme.js).
router.patch('/season', async (req, res) => {
  try {
    res.json({ data: await setSeasonTheme({ mode: req.body?.mode }) });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message, code: 'ERR_VALIDATION' });
    throw e;
  }
});

// Money gate — reveal secret for TV/dashboard IQD amounts (hidden by default).
router.get('/money-gate', c.getMoneyGate);
router.post('/money-gate/verify', c.verifyMoneyGate);
router.put('/money-gate', c.setMoneyGateSecret);

// Order-approval override (T5) — admin can approve/reject any bundle regardless of rep ownership.
// POST verb, suffix /approve|/reject — does NOT shadow PATCH /orders/:id/cost (different verb + suffix).
router.post('/orders/:checkoutGroupId/approve', c.approveOrderAdmin);
router.post('/orders/:checkoutGroupId/reject', c.rejectOrderAdmin);

// Dashboard pending-approval count (T7).
router.get('/orders-pending-count', c.pendingApprovalCount);

// WhatsApp OTP sender-device status (which device is active, has one been cooled down after
// a ban) — read-only, admin-only, so an outage is visible from the dashboard instead of only
// from `pm2 logs` on the box. Does not change lib/otp.js's return shape — see its own comment.
router.get('/otp-gateway', (req, res) => res.json({ data: gatewayStatus() }));

module.exports = router;
