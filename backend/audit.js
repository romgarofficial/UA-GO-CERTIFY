import { AuditLog } from './models.js';

export async function writeAudit({ actor, action, targetType, targetId, reason }) {
  const cleanReason = typeof reason === 'string' ? reason.replace(/[\r\n]/g, ' ').trim().slice(0, 500) : '';
  if (!actor || !action || !targetType || !targetId || cleanReason.length < 3) return;
  try {
    await AuditLog.create({ actor, action, targetType, targetId: String(targetId), reason: cleanReason });
  } catch (error) {
    console.error('GO CERTIFY audit error:', error.name);
  }
}
