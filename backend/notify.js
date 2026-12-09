import { Classroom, Notification, User } from './models.js';

export async function notifyUser(userId, { message, path, kind, dedupeKey }) {
  if (!userId || typeof message !== 'string' || !message || message.length > 300) return;
  try {
    await Notification.create({
      userId, message, path, kind,
      ...(dedupeKey ? { dedupeKey } : {}),
    });
  } catch (error) {
    if (error.code !== 11000) console.error('GO CERTIFY notification error:', error.name);
  }
}

export async function notifyUserByEmail(email, payload) {
  const user = await User.findOne({ email, suspended: { $ne: true } }).select('_id').lean();
  if (user) await notifyUser(user._id, payload);
}

export async function notifyClassStaff(classId, payload, exceptUserId) {
  const classroom = await Classroom.findById(classId).select('createdBy teachers').lean();
  if (!classroom) return;
  const ids = [classroom.createdBy, ...(classroom.teachers || [])]
    .map((id) => String(id))
    .filter((id, index, all) => all.indexOf(id) === index && id !== String(exceptUserId || ''));
  await Promise.all(ids.map((id) => notifyUser(id, payload)));
}

export async function notifyAdmins(payload) {
  const admins = await User.find({ role: 'admin', suspended: { $ne: true } }).select('_id').lean();
  await Promise.all(admins.map((admin) => notifyUser(admin._id, payload)));
}
