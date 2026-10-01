// Staff management: attendance, shifts, performance report, auto-assign.
const User = require('../models/User');
const Order = require('../models/Order');
const Attendance = require('../models/Attendance');
const Shift = require('../models/Shift');
const Notification = require('../models/Notification');
const { autoAssignOrder } = require('../utils/assign');
const { dateStr, hhmmToMinutes } = require('../utils/time');

module.exports = function registerStaff(router, { guard, log, canManageCatalog }) {
  const g = guard(canManageCatalog);
  const isValidDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const isValidTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');

  /* ---------------------------- Auto-assign ---------------------------- */
  router.post('/orders/:id/auto-assign', g, async (req, res, next) => {
    try {
      const order = await Order.findById(req.params.id);
      if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
      const back = `${res.locals.basePath}/orders/${order._id}`;
      if (order.assignedStaff) { req.flash('error', 'This order is already assigned.'); return res.redirect(back); }
      const staff = await autoAssignOrder(order);
      if (!staff) { req.flash('error', 'No active staff available to assign.'); return res.redirect(back); }
      await log(req, 'order_auto_assigned', `${order.orderNumber} -> ${staff.name}`);
      req.flash('success', `Assigned to ${staff.name} (the staff member with the fewest open orders).`);
      res.redirect(back);
    } catch (err) { next(err); }
  });

  /* ------------------------- Attendance (staff) ------------------------- */
  router.post('/attendance/check-in', async (req, res, next) => {
    try {
      if (req.user.role !== 'staff') return res.status(403).render('errors/403', { title: 'Forbidden' });
      const date = dateStr();
      let row = await Attendance.findOne({ user: req.user._id, date });
      if (row && row.checkIn && !row.checkOut) { req.flash('error', 'You are already checked in.'); return res.redirect(`${res.locals.basePath}/attendance`); }
      if (row && row.checkOut) { req.flash('error', 'You already completed your attendance for today.'); return res.redirect(`${res.locals.basePath}/attendance`); }
      await Attendance.create({ user: req.user._id, date, checkIn: new Date() });
      req.flash('success', 'Checked in. Have a good shift!');
      res.redirect(`${res.locals.basePath}/attendance`);
    } catch (err) { next(err); }
  });

  router.post('/attendance/check-out', async (req, res, next) => {
    try {
      if (req.user.role !== 'staff') return res.status(403).render('errors/403', { title: 'Forbidden' });
      const row = await Attendance.findOne({ user: req.user._id, date: dateStr(), checkIn: { $ne: null }, checkOut: null });
      if (!row) { req.flash('error', 'You are not checked in.'); return res.redirect(`${res.locals.basePath}/attendance`); }
      row.checkOut = new Date();
      await row.save();
      req.flash('success', 'Checked out. See you next time!');
      res.redirect(`${res.locals.basePath}/attendance`);
    } catch (err) { next(err); }
  });

  /* ------------------ Attendance page (staff sees own; admin/manager sees everyone) ------------------ */
  router.get('/attendance', async (req, res, next) => {
    try {
      const today = dateStr();
      if (req.user.role === 'staff') {
        const [todayRow, history, shifts] = await Promise.all([
          Attendance.findOne({ user: req.user._id, date: today }).lean(),
          Attendance.find({ user: req.user._id }).sort({ date: -1 }).limit(30).lean(),
          Shift.find({ user: req.user._id, date: { $gte: today } }).sort({ date: 1, start: 1 }).limit(14).lean()
        ]);
        return res.render('admin/attendance-me', { title: 'My attendance', today, todayRow, history, shifts });
      }
      const date = isValidDate(req.query.date) ? req.query.date : today;
      const [staff, rows, shifts] = await Promise.all([
        User.find({ role: 'staff', isActive: true }).select('name email').sort({ name: 1 }).lean(),
        Attendance.find({ date }).lean(),
        Shift.find({ date: { $gte: today } }).populate('user', 'name').sort({ date: 1, start: 1 }).limit(60).lean()
      ]);
      const byUser = {};
      rows.forEach((r) => { byUser[String(r.user)] = r; });
      const dayShifts = await Shift.find({ date }).lean();
      const shiftOf = {};
      dayShifts.forEach((s) => { (shiftOf[String(s.user)] = shiftOf[String(s.user)] || []).push(s); });
      res.render('admin/attendance', { title: 'Attendance & shifts', date, today, staff, byUser, shiftOf, shifts });
    } catch (err) { next(err); }
  });

  /* ------------------------------- Shifts ------------------------------- */
  router.post('/shifts', g, async (req, res, next) => {
    try {
      const { userId, date, start, end, note } = req.body;
      const back = `${res.locals.basePath}/attendance`;
      const user = await User.findOne({ _id: userId, role: 'staff' });
      if (!user || !isValidDate(date) || !isValidTime(start) || !isValidTime(end)) {
        req.flash('error', 'Choose a staff member, a date and valid start/end times.'); return res.redirect(back);
      }
      if (hhmmToMinutes(end) <= hhmmToMinutes(start)) { req.flash('error', 'Shift end must be after its start.'); return res.redirect(back); }
      await Shift.create({ user: user._id, date, start, end, note: (note || '').trim(), createdBy: req.user._id });
      await Notification.create({ recipient: user._id, type: 'shift', message: `New shift: ${date}, ${start}–${end}${note ? ` (${note})` : ''}.`, link: '/staff/attendance' });
      await log(req, 'shift_created', `${user.name} ${date} ${start}-${end}`);
      req.flash('success', 'Shift added and the staff member was notified.');
      res.redirect(`${back}?date=${date}`);
    } catch (err) { next(err); }
  });

  router.post('/shifts/:id/delete', g, async (req, res, next) => {
    try {
      await Shift.findByIdAndDelete(req.params.id);
      req.flash('success', 'Shift removed.');
      res.redirect(`${res.locals.basePath}/attendance`);
    } catch (err) { next(err); }
  });

  /* --------------------------- Staff performance --------------------------- */
  router.get('/staff-performance', g, async (req, res, next) => {
    try {
      const days = [7, 30, 90, 365].includes(parseInt(req.query.days)) ? parseInt(req.query.days) : 30;
      const since = new Date(Date.now() - days * 86400000);

      const perf = await Order.aggregate([
        { $match: { assignedStaff: { $ne: null } } },
        { $addFields: { assignedTime: { $ifNull: ['$assignedAt', '$createdAt'] }, doneTime: { $ifNull: ['$deliveredAt', '$updatedAt'] } } },
        { $match: { assignedTime: { $gte: since } } },
        { $group: {
          _id: '$assignedStaff',
          assigned: { $sum: 1 },
          delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 1, 0] } },
          open: { $sum: { $cond: [{ $in: ['$status', ['delivered', 'cancelled', 'returned']] }, 0, 1] } },
          revenue: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] } },
          avgMs: { $avg: { $cond: [{ $eq: ['$status', 'delivered'] }, { $subtract: ['$doneTime', '$assignedTime'] }, null] } }
        } }
      ]);
      const perfOf = {};
      perf.forEach((p) => { perfOf[String(p._id)] = p; });

      const att = await Attendance.find({ date: { $gte: dateStr(since) }, checkIn: { $ne: null }, checkOut: { $ne: null } }).lean();
      const hoursOf = {}, daysOf = {};
      att.forEach((a) => {
        const k = String(a.user);
        hoursOf[k] = (hoursOf[k] || 0) + (a.checkOut - a.checkIn) / 3600000;
        daysOf[k] = (daysOf[k] || 0) + 1;
      });

      const staff = await User.find({ role: 'staff' }).select('name email isActive').sort({ name: 1 }).lean();
      const rows = staff.map((s) => {
        const p = perfOf[String(s._id)] || {};
        return {
          _id: s._id, name: s.name, email: s.email, isActive: s.isActive,
          assigned: p.assigned || 0, delivered: p.delivered || 0, cancelled: p.cancelled || 0, open: p.open || 0,
          revenue: p.revenue || 0,
          avgHours: p.avgMs != null ? p.avgMs / 3600000 : null,
          rate: p.assigned ? Math.round((p.delivered / p.assigned) * 100) : null,
          hoursWorked: hoursOf[String(s._id)] || 0,
          daysPresent: daysOf[String(s._id)] || 0
        };
      });
      res.render('admin/staff-performance', { title: 'Staff performance', rows, days });
    } catch (err) { next(err); }
  });
};
