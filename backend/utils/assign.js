const User = require('../models/User');
const Order = require('../models/Order');
const Attendance = require('../models/Attendance');
const Notification = require('../models/Notification');
const { dateStr } = require('./time');

const CLOSED = ['delivered', 'cancelled', 'returned'];

/**
 * Picks the active staff member with the fewest open orders. If anyone is currently checked in
 * (attendance), only those on duty are considered; otherwise all active staff are.
 */
async function pickStaffForOrder() {
  let staff = await User.find({ role: 'staff', isActive: true }).select('_id name').lean();
  if (staff.length === 0) return null;

  const onDutyRows = await Attendance.find({
    date: dateStr(),
    checkIn: { $ne: null },
    checkOut: null,
    user: { $in: staff.map((s) => s._id) }
  }).lean();
  if (onDutyRows.length > 0) {
    const onDuty = new Set(onDutyRows.map((r) => String(r.user)));
    staff = staff.filter((s) => onDuty.has(String(s._id)));
  }

  const counts = await Order.aggregate([
    { $match: { assignedStaff: { $in: staff.map((s) => s._id) }, status: { $nin: CLOSED } } },
    { $group: { _id: '$assignedStaff', n: { $sum: 1 } } }
  ]);
  const countOf = {};
  counts.forEach((c) => { countOf[String(c._id)] = c.n; });

  staff.sort((a, b) => (countOf[String(a._id)] || 0) - (countOf[String(b._id)] || 0));
  return staff[0];
}

/** Assigns an unassigned order to the least-busy staff member and notifies them. Returns the staff doc or null. */
async function autoAssignOrder(order) {
  if (order.assignedStaff) return null;
  const staff = await pickStaffForOrder();
  if (!staff) return null;
  order.assignedStaff = staff._id;
  order.assignedAt = new Date();
  await order.save();
  await Notification.create({
    recipient: staff._id,
    type: 'order_assigned',
    message: `New order ${order.orderNumber} was assigned to you.`,
    link: `/staff/orders/${order._id}`
  });
  return staff;
}

module.exports = { pickStaffForOrder, autoAssignOrder };
