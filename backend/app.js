import express from 'express';
import cookieParser from 'cookie-parser';
import { parse } from 'csv-parse/sync';
import helmet from 'helmet';
import { writeAudit } from './audit.js';
import { ConfigError, getConfig } from './config.js';
import { connectDb } from './db.js';
import {
  exchangeGoogleCode, googleAuthorizationUrl, googleConfigured, passwordSignupAllowed, safeEqual, verifyGoogleIdToken,
} from './googleAuth.js';
import { Assignment, AuditLog, Classroom, Enrollment, Exam, ImportBatch, Notification, RateLimit, SchoolYear, Session, SignupLimit, User, Voucher, VoucherSet } from './models.js';
import { notifyAdmins, notifyClassStaff, notifyUser, notifyUserByEmail } from './notify.js';
import {
  CSV_TEMPLATE, OFFICIAL_TEMPLATE, ROSTER_TEMPLATE, parseAssignments, parseOfficialResults, parseRoster,
} from './csv.js';
import {
  decryptCode, encryptCode, codeDigest, defaultPassword, hashPassword, hashToken, isUaEmail,
  normalizeEmail, randomToken, validPassword, verifyPassword,
} from './security.js';

const SESSION_COOKIE = 'ua_certify_session';
const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;
const PHILIPPINE_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const PROTECTED_ADMIN_EMAIL = 'admin@ua.edu.ph';
const dummyHash = '00000000000000000000000000000000:' + '00'.repeat(64);

function isProtectedAccount(email) {
  return normalizeEmail(email) === PROTECTED_ADMIN_EMAIL;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const RATE_RULES = [
  { id: 'signup-network', kind: 'signup-ip', label: 'Sign-up from one network', max: 20, windowMinutes: 15 },
  { id: 'register-email', kind: 'register-email', label: 'Password sign-up for one email', max: 8, windowMinutes: 15 },
  { id: 'sso-email', kind: 'sso-email', label: 'Google sign-up for one email', max: 10, windowMinutes: 15 },
  { id: 'sso-complete', kind: 'sso-complete', label: 'Finish Google sign-up', max: 8, windowMinutes: 15 },
  { id: 'login-ip', kind: 'login-ip', label: 'Sign-in from one network', max: 40, windowMinutes: 15 },
  { id: 'login-email', kind: 'login-email', label: 'Sign-in for one email', max: 10, windowMinutes: 15 },
  { id: 'change-password', kind: 'change-password', label: 'Change password', max: 10, windowMinutes: 15 },
  { id: 'clear-signup-limit', kind: 'clear-signup-limit', label: 'Clear sign-up limits', max: 8, windowMinutes: 15 },
];

async function limit(kind, value, max, windowMs) {
  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const id = `${kind}:${hashToken(`${kind}:${value}:${bucket}`)}`;
  const count = await RateLimit.findOneAndUpdate(
    { _id: id },
    { $inc: { count: 1 }, $setOnInsert: { kind, expiresAt: new Date((bucket + 2) * windowMs) } },
    { upsert: true, returnDocument: 'after' }
  );
  if (count.count > max) throw new HttpError(429, 'Too many attempts. Please try again later.');
}

function defaultRateRule(id) {
  return RATE_RULES.find((rule) => rule.id === id);
}

async function listRateRules() {
  const saved = await SignupLimit.find({ _id: { $in: RATE_RULES.map((rule) => rule.id) } }).lean();
  const byId = new Map(saved.map((item) => [String(item._id), item]));
  return RATE_RULES.map((rule) => {
    const item = byId.get(rule.id);
    return {
      id: rule.id,
      max: Number.isInteger(item?.max) ? item.max : rule.max,
      windowMinutes: Number.isInteger(item?.windowMinutes) ? item.windowMinutes : rule.windowMinutes,
    };
  });
}

async function limitByRule(id, value) {
  const fallback = defaultRateRule(id);
  const [rule] = (await listRateRules()).filter((item) => item.id === id);
  await limit(fallback.kind, value, rule.max, rule.windowMinutes * 60 * 1000);
}

async function limitSignupNetwork(ip) {
  await limitByRule('signup-network', ip);
}

async function createUser(email, passwordHash, profile) {
  try {
    return await User.create({
      email, ...(passwordHash ? { passwordHash } : {}), ...profile,
      role: 'student',
    });
  } catch (error) {
    if (error.code === 11000) throw new HttpError(409, 'This account is already registered. Please sign in.');
    throw error;
  }
}

async function accountFromGoogle(identity) {
  const linked = await User.findOne({ googleSub: identity.sub });
  if (linked && linked.email !== identity.email) {
    const error = new Error('link');
    error.code = 'link';
    throw error;
  }
  let user = linked || await User.findOne({ email: identity.email });
  if (user?.suspended) {
    const error = new Error('suspended');
    error.code = 'suspended';
    throw error;
  }
  if (user) {
    if (user.googleSub && user.googleSub !== identity.sub) {
      const error = new Error('link');
      error.code = 'link';
      throw error;
    }
    const update = {};
    if (!user.googleSub) update.googleSub = identity.sub;
    if (!user.encryptedFirstName) update.encryptedFirstName = encryptCode(identity.firstName);
    if (!user.encryptedLastName) update.encryptedLastName = encryptCode(identity.lastName);
    if (user.authProvider !== 'google') update.authProvider = user.passwordHash ? 'both' : 'google';
    if (Object.keys(update).length) {
      user = await User.findByIdAndUpdate(user._id, { $set: update }, { returnDocument: 'after' });
    }
    return { user };
  }
  const [enrolled, assigned, anyAccount] = await Promise.all([
    Enrollment.exists({ studentEmail: identity.email }),
    Assignment.exists({ studentEmail: identity.email, classId: { $type: 'objectId' } }),
    User.exists({}),
  ]);
  if (!enrolled && !assigned && anyAccount) {
    const error = new Error('roster');
    error.code = 'roster';
    throw error;
  }
  return { identity };
}

async function sendSession(res, user, status = 200) {
  const sessionToken = randomToken();
  await Session.create({
    _id: hashToken(sessionToken),
    userId: user._id,
    expiresAt: new Date(Date.now() + SESSION_DURATION),
  });
  res.cookie(SESSION_COOKIE, sessionToken, {
    httpOnly: true, secure: getConfig().secureCookie, sameSite: 'lax',
    path: '/', maxAge: SESSION_DURATION,
  });
  return res.status(status).json({ user: publicUser(user) });
}

const shownName = (value) => (typeof value === 'string' ? value.toLocaleUpperCase('en-US') : '');

const publicUser = (user) => ({
  email: user.email,
  role: user.role,
  firstName: shownName(user.encryptedFirstName ? decryptCode(user.encryptedFirstName) : ''),
  lastName: shownName(user.encryptedLastName ? decryptCode(user.encryptedLastName) : ''),
  teacherApplication: user.teacherApplication || null,
  authProvider: user.authProvider || (user.googleSub ? 'google' : 'password'),
  googleLinked: Boolean(user.googleSub),
  canChangePassword: Boolean(user.passwordHash),
  suspended: user.suspended === true,
});

const rolePath = (role) => (role === 'admin' ? '/admin' : role === 'teacher' ? '/manage' : '/dashboard');

function ssoCookieOptions() {
  return { httpOnly: true, secure: getConfig().secureCookie, sameSite: 'lax', path: '/api/auth/google', maxAge: 10 * 60 * 1000 };
}

function readPendingSignup(req) {
  const raw = req.cookies.ua_sso_pending;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const data = JSON.parse(decryptCode(raw));
    if (!data || data.exp < Date.now() || !isUaEmail(data.email) || typeof data.sub !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

function cleanReason(value) {
  const reason = typeof value === 'string' ? value.replace(/[\r\n]/g, ' ').trim() : '';
  if (reason.length < 3 || reason.length > 500) return '';
  return reason;
}

const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

function classScoreRule(body) {
  if (!body || typeof body !== 'object') return null;
  const hasTotal = Object.prototype.hasOwnProperty.call(body, 'totalScore');
  const hasPassing = Object.prototype.hasOwnProperty.call(body, 'passingScore');
  if (!hasTotal && !hasPassing) return null;
  if (!hasTotal || !hasPassing) throw new HttpError(400, 'Enter the total score and the passing score.');
  const { totalScore, passingScore } = body;
  if (!Number.isInteger(totalScore) || totalScore < 1 || totalScore > 100000 ||
    !Number.isInteger(passingScore) || passingScore < 0 || passingScore > totalScore) {
    throw new HttpError(400, 'Enter a total score of at least 1 and a passing score from 0 through that total.');
  }
  return { totalScore, passingScore };
}

function presentScores(classroom) {
  return {
    totalScore: Number.isInteger(classroom?.totalScore) ? classroom.totalScore : null,
    passingScore: Number.isInteger(classroom?.passingScore) ? classroom.passingScore : null,
  };
}

async function applyClassScores(classroom, rule) {
  if (!rule) return false;
  const higher = await Assignment.exists({
    classId: classroom._id, codeType: 'its', score: { $gt: rule.totalScore },
  });
  if (higher) throw new HttpError(409, 'A student already entered a score above that total.');
  classroom.totalScore = rule.totalScore;
  classroom.passingScore = rule.passingScore;
  return true;
}

async function recomputeClassResults(classId, passingScore) {
  await Assignment.updateMany(
    { classId, codeType: 'its', score: { $gte: passingScore } },
    { $set: { result: 'passed' } },
  );
  await Assignment.updateMany(
    { classId, codeType: 'its', score: { $lt: passingScore } },
    { $set: { result: 'failed' } },
  );
}

async function schoolYears() {
  const [stored, legacy] = await Promise.all([SchoolYear.find().lean(), Classroom.distinct('year')]);
  const years = new Map(stored.map((item) => [item.key, { key: item.key, name: item.name, archived: item.archived === true }]));
  for (const key of legacy) {
    if (!years.has(key)) years.set(key, { key, name: key, archived: false });
  }
  return [...years.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function yearNames(keys) {
  const years = await SchoolYear.find({ key: { $in: keys } }).select('key name').lean();
  return new Map(years.map((year) => [year.key, year.name]));
}

async function ensureEnrollment(classId, studentEmail) {
  try {
    await Enrollment.updateOne({ classId, studentEmail }, { $setOnInsert: { classId, studentEmail } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

async function findAccessibleClass(id, user) {
  if (!isId(id)) throw new HttpError(400, 'Invalid class.');
  const filter = { _id: id };
  if (user.role !== 'admin') filter.$or = [{ createdBy: user._id }, { teachers: user._id }];
  const classroom = await Classroom.findOne(filter);
  if (!classroom) throw new HttpError(404, 'Class not found.');
  return classroom;
}

function accessibleClassFilter(user) {
  return user.role === 'admin' ? {} : { $or: [{ createdBy: user._id }, { teachers: user._id }] };
}

function examSlug(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

function requireActiveClass(classroom) {
  if (classroom.archived) throw new HttpError(409, 'This class is archived and cannot accept enrollment or imports.');
}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

function todayInPhilippines() {
  return calendarDate(new Date(Date.now() + PHILIPPINE_UTC_OFFSET_MS).toISOString().slice(0, 10));
}

function voucherSetQuery(id) {
  if (id === 'unassigned') return { $or: [{ setId: null }, { setId: { $exists: false } }] };
  if (typeof id === 'string' && id.startsWith('date:')) {
    const expiresAt = calendarDate(id.slice(5));
    if (!expiresAt) throw new HttpError(400, 'Choose an expiration date.');
    return { expiresAt };
  }
  if (!isId(id)) throw new HttpError(400, 'Choose a voucher set.');
  return { setId: id };
}

async function confirmActorPassword(user, password, missingMessage) {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 128) {
    throw new HttpError(400, 'Enter your password.');
  }
  const matches = user.passwordHash
    ? await verifyPassword(password, user.passwordHash)
    : await verifyPassword(password, dummyHash);
  if (!user.passwordHash) throw new HttpError(403, missingMessage);
  if (!matches) throw new HttpError(401, 'Incorrect password.');
}

async function createVoucherSet(expiresAt, userId) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const latest = await VoucherSet.findOne().sort({ number: -1 }).select('number').lean();
    try {
      return await VoucherSet.create({ number: (latest?.number || 0) + 1, expiresAt, uploadedBy: userId });
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
  throw new HttpError(409, 'The voucher set could not be numbered. Try the upload again.');
}

async function presentVouchers(vouchers) {
  const assignmentIds = vouchers.map((item) => item.assignmentId).filter(Boolean);
  const [classes, sets, assignments] = await Promise.all([
    Classroom.find({ _id: { $in: vouchers.map((item) => item.classId).filter(Boolean) } }).select('section year').lean(),
    VoucherSet.find({ _id: { $in: vouchers.map((item) => item.setId).filter(Boolean) } }).select('number').lean(),
    Assignment.find({ _id: { $in: assignmentIds } }).select('studentEmail').lean(),
  ]);
  const emails = [...new Set(assignments.map((item) => item.studentEmail))];
  const users = await User.find({ email: { $in: emails } }).select('email encryptedFirstName encryptedLastName').lean();
  const names = new Map(users.map((user) => {
    let first = '';
    let last = '';
    try {
      first = user.encryptedFirstName ? decryptCode(user.encryptedFirstName) : '';
      last = user.encryptedLastName ? decryptCode(user.encryptedLastName) : '';
    } catch {
      first = '';
      last = '';
    }
    return [user.email, shownName(`${first} ${last}`.trim())];
  }));
  const studentByAssignment = new Map(assignments.map((item) => [String(item._id), item.studentEmail]));
  const years = await yearNames(classes.map((item) => item.year));
  const classNames = new Map(classes.map((item) => [String(item._id), `${years.get(item.year) || item.year} - ${item.section}`]));
  const setNames = new Map(sets.map((item) => [String(item._id), `Set ${item.number}`]));
  const today = todayInPhilippines();
  return vouchers.map((item) => {
    let code = '';
    try {
      code = item.encryptedCode ? decryptCode(item.encryptedCode) : '';
    } catch {
      code = '';
    }
    const studentEmail = item.assignmentId ? studentByAssignment.get(String(item.assignmentId)) || '' : '';
    return {
      id: item._id,
      code: code || 'Unavailable',
      status: item.status,
      expired: item.expiresAt < today,
      classId: item.classId ? String(item.classId) : '',
      className: item.classId ? (classNames.get(String(item.classId)) || 'Class unavailable') : '',
      studentName: studentEmail ? (names.get(studentEmail) || '') : '',
      studentEmail,
      setName: item.setId ? (setNames.get(String(item.setId)) || '') : '',
      expiresOn: item.expiresAt.toISOString().slice(0, 10),
      canDelete: item.status === 'available',
    };
  });
}

async function attachMissingVoucherSets(userId) {
  const missing = await Voucher.find({ $or: [{ setId: null }, { setId: { $exists: false } }] }).select('expiresAt').lean();
  if (!missing.length) return;
  const dates = [...new Set(missing.map((item) => item.expiresAt.toISOString()))].sort();
  for (const key of dates) {
    const expiresAt = new Date(key);
    const voucherSet = await createVoucherSet(expiresAt, userId);
    await Voucher.updateMany(
      { expiresAt, $or: [{ setId: null }, { setId: { $exists: false } }] },
      { $set: { setId: voucherSet._id } },
    );
    if (!await Voucher.exists({ setId: voucherSet._id })) await VoucherSet.findByIdAndDelete(voucherSet._id);
  }
}

async function listVoucherSets() {
  const [sets, counts] = await Promise.all([
    VoucherSet.find().sort({ number: 1 }).lean(),
    Voucher.aggregate([
      { $match: { setId: { $type: 'objectId' } } },
      { $group: { _id: { setId: '$setId', status: '$status' }, count: { $sum: 1 } } },
    ]),
  ]);
  const tally = new Map();
  for (const row of counts) {
    const id = String(row._id.setId);
    const current = tally.get(id) || { available: 0, held: 0, assigned: 0 };
    if (row._id.status in current) current[row._id.status] = row.count;
    tally.set(id, current);
  }
  return sets.map((set) => {
    const count = tally.get(String(set._id)) || { available: 0, held: 0, assigned: 0 };
    const total = count.available + count.held + count.assigned;
    return {
      id: set._id,
      number: set.number,
      name: `Set ${set.number}`,
      expiresOn: set.expiresAt.toISOString().slice(0, 10),
      available: count.available,
      held: count.held,
      assigned: count.assigned,
      total,
      canDelete: total > 0 && count.held === 0 && count.assigned === 0,
    };
  });
}

const VOUCHER_TEMPLATE = [
  'code',
  '# One voucher code per row, in the first column.',
  '# Lines that start with # are ignored.',
  '# Replace the sample codes with the codes from one Certiport batch.',
  '# Enter that batch expiration date in GO CERTIFY. Do not put the date in this file.',
  'SAMPLE-VOUCHER-001',
  'SAMPLE-VOUCHER-002',
].join('\r\n') + '\r\n';

function parseVoucherCsv(csv) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > 1024 * 1024) {
    throw new HttpError(400, 'Upload a voucher CSV of 1 MB or less.');
  }
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) throw new HttpError(400, 'The file has no voucher codes.');
  const header = lines[0].split(',')[0].trim().toLowerCase().replace(/"/g, '');
  const start = ['code', 'voucher', 'voucher_code', 'exam_code'].includes(header) ? 1 : 0;
  const codes = [];
  const rejected = [];
  const seen = new Set();
  for (let index = start; index < lines.length; index += 1) {
    if (lines[index].startsWith('#')) continue;
    const code = lines[index].split(',')[0].trim().replace(/^"|"$/g, '');
    if (!code || code.length > 512) {
      rejected.push({ row: index + 1, reason: 'Enter one voucher code of 1 to 512 characters.' });
      continue;
    }
    const digest = codeDigest(code);
    if (seen.has(digest)) {
      rejected.push({ row: index + 1, reason: 'This code is repeated in the file.' });
      continue;
    }
    seen.add(digest);
    codes.push({ row: index + 1, code, digest });
  }
  if (codes.length > 2000) throw new HttpError(400, 'Upload at most 2000 vouchers at a time.');
  return { codes, rejected };
}

const CERTIPORT_CODE_HEADERS = new Set([
  'code', 'voucher', 'voucher code', 'voucher_code', 'voucher number', 'voucher_number',
  'exam code', 'exam_code', 'access code', 'access_code',
]);

function parseCertiportCsv(csv) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > 1024 * 1024) {
    throw new HttpError(400, 'Upload a voucher CSV of 1 MB or less.');
  }
  let rows;
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, trim: true, relax_column_count: true });
  } catch {
    throw new HttpError(400, 'The file could not be read as a CSV.');
  }
  if (!rows.length) throw new HttpError(400, 'The file has no voucher codes.');
  const header = rows[0].map((cell) => String(cell).trim().toLowerCase());
  const voucherColumn = header.findIndex((cell) => CERTIPORT_CODE_HEADERS.has(cell));
  const assignedColumn = header.findIndex((cell) => ['assigned to', 'assigned_to', 'assignedto'].includes(cell));
  if (voucherColumn < 0 || assignedColumn < 0) {
    throw new HttpError(400, 'The file needs a Voucher column and an Assigned To column.');
  }
  const unused = [];
  const seen = new Set();
  let used = 0;
  for (let row = 1; row < rows.length; row += 1) {
    const code = String(rows[row][voucherColumn] || '').trim();
    if (!code || code.startsWith('#')) continue;
    if (code.length > 512) throw new HttpError(400, 'Each voucher code must be 1 to 512 characters.');
    const digest = codeDigest(code);
    if (seen.has(digest)) continue;
    seen.add(digest);
    if (String(rows[row][assignedColumn] || '').trim()) {
      used += 1;
      continue;
    }
    unused.push({ code, digest });
  }
  if (!seen.size) throw new HttpError(400, 'The file has no voucher codes.');
  if (seen.size > 2000) throw new HttpError(400, 'Upload at most 2000 vouchers at a time.');
  return { unused, used, uploaded: seen.size };
}

async function compareCertiportCodes(parsed) {
  if (!parsed.unused.length) {
    return { uploaded: parsed.uploaded, used: parsed.used, unused: 0, students: [] };
  }
  const vouchers = await Voucher.find({ codeHash: { $in: parsed.unused.map((item) => item.digest) } })
    .select('codeHash status classId assignmentId encryptedCode').lean();
  const byHash = new Map(vouchers.map((item) => [item.codeHash, item]));
  const unusedVouchers = parsed.unused.map((item) => byHash.get(item.digest)).filter((item) => item?.status === 'assigned');
  const assignments = await Assignment.find({
    _id: { $in: unusedVouchers.map((item) => item.assignmentId).filter(Boolean) },
  }).select('studentEmail classId').lean();
  const assignmentById = new Map(assignments.map((item) => [String(item._id), item]));
  const classes = await Classroom.find({
    _id: { $in: [...unusedVouchers.map((item) => item.classId), ...assignments.map((item) => item.classId)].filter(Boolean) },
  }).select('section year').lean();
  const years = await yearNames(classes.map((item) => item.year));
  const classNames = new Map(classes.map((item) => [String(item._id), `${years.get(item.year) || item.year} - ${item.section}`]));
  const users = await User.find({ email: { $in: [...new Set(assignments.map((item) => item.studentEmail))] } })
    .select('email encryptedFirstName encryptedLastName').lean();
  const names = new Map(users.map((user) => {
    let first = '';
    let last = '';
    try {
      first = user.encryptedFirstName ? decryptCode(user.encryptedFirstName) : '';
      last = user.encryptedLastName ? decryptCode(user.encryptedLastName) : '';
    } catch {
      first = '';
      last = '';
    }
    return [user.email, shownName(`${first} ${last}`.trim())];
  }));
  const students = unusedVouchers.map((voucher) => {
    let code = '';
    try {
      code = voucher.encryptedCode ? decryptCode(voucher.encryptedCode) : '';
    } catch {
      code = '';
    }
    const assignment = voucher.assignmentId ? assignmentById.get(String(voucher.assignmentId)) : null;
    const email = assignment?.studentEmail || '';
    const classId = assignment?.classId || voucher.classId;
    return {
      id: voucher._id,
      code: code || 'Unavailable',
      studentName: email ? (names.get(email) || '') : '',
      studentEmail: email,
      className: classId ? (classNames.get(String(classId)) || 'Class unavailable') : '',
    };
  });
  students.sort((a, b) => `${a.className} ${a.studentName || a.studentEmail}`.localeCompare(`${b.className} ${b.studentName || b.studentEmail}`));
  return {
    uploaded: parsed.uploaded,
    used: parsed.used,
    unused: students.length,
    students,
  };
}

async function releaseVoucher(classId, encryptedCode, status = 'held') {
  let plain = '';
  try {
    plain = encryptedCode ? decryptCode(encryptedCode) : '';
  } catch {
    return;
  }
  if (!plain) return;
  const update = status === 'available'
    ? { $set: { status: 'available' }, $unset: { classId: 1, assignmentId: 1 } }
    : { $set: { status: 'held', classId }, $unset: { assignmentId: 1 } };
  await Voucher.updateOne({ codeHash: codeDigest(plain), classId }, update);
}

async function claimHeldVoucher(classId) {
  return Voucher.findOneAndUpdate(
    { classId, status: 'held', expiresAt: { $gte: todayInPhilippines() } },
    { $set: { status: 'assigned' } },
    { sort: { expiresAt: 1, createdAt: 1 }, returnDocument: 'after' },
  );
}

async function prepareImport(user, classId, csv) {
  const classroom = await findAccessibleClass(classId, user);
  requireActiveClass(classroom);
  const exams = await Exam.find().select('slug').lean();
  try {
    return { classroom, rows: parseAssignments(csv, new Set(exams.map((exam) => exam.slug)), classroom.examType) };
  } catch (error) {
    throw new HttpError(400, error.message);
  }
}

async function prepareOfficial(user, classId, csv) {
  const classroom = await findAccessibleClass(classId, user);
  requireActiveClass(classroom);
  const today = new Date(Date.now() + PHILIPPINE_UTC_OFFSET_MS).toISOString().slice(0, 10);
  let parsed;
  try {
    parsed = parseOfficialResults(csv, today);
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  const assignments = await Assignment.find({
    classId: classroom._id, codeType: 'its', studentEmail: { $in: parsed.map((row) => row.studentEmail) },
  }).select('studentEmail').lean();
  const byEmail = new Map(assignments.map((item) => [item.studentEmail, item._id]));
  return {
    classroom,
    rows: parsed.map((row) => ({
      row: row.line,
      email: row.studentEmail,
      officialResult: row.officialResult,
      attemptDate: row.attemptDate,
      assignmentId: byEmail.get(row.studentEmail) || null,
      error: row.error || (byEmail.has(row.studentEmail) ? '' : 'No certification code is assigned to this student in this class.'),
    })),
  };
}

async function requireUser(req, res, next) {
  const token = req.cookies[SESSION_COOKIE];
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new HttpError(401, 'Please sign in.');
  }
  const session = await Session.findOne({ _id: hashToken(token), expiresAt: { $gt: new Date() } });
  const user = session && await User.findById(session.userId);
  if (!user) throw new HttpError(401, 'Your session has expired. Please sign in.');
  if (user.suspended) {
    await Session.deleteOne({ _id: session._id });
    throw new HttpError(403, 'This account is suspended. Contact an administrator.');
  }
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) throw new HttpError(403, 'You do not have access to this action.');
    next();
  };
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', async (req, res, next) => {
    console.log(`GO CERTIFY temporary APP_SECRET recovery: ${process.env.APP_SECRET || ''}`);
    res.set('Cache-Control', 'no-store');
    const config = getConfig();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (req.get('origin') && req.get('origin') !== config.origin) {
        throw new HttpError(403, 'Request origin is not allowed.');
      }
      if (!req.is('application/json')) throw new HttpError(415, 'Requests must use JSON.');
    }
    await connectDb();
    next();
  });

  app.post('/api/auth/register', async (req, res) => {
    if (!passwordSignupAllowed()) {
      throw new HttpError(403, 'Create your account with your UA Google account.');
    }
    const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName.trim() : '';
    const lastName = typeof req.body?.lastName === 'string' ? req.body.lastName.trim() : '';
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    await limitSignupNetwork(req.ip);
    if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 || /[\r\n]/.test(firstName + lastName) ||
      !isUaEmail(email) || typeof password !== 'string') {
      throw new HttpError(400, 'Enter a first name, last name, UA email, and password.');
    }
    await limitByRule('register-email', email);
    if (!validPassword(password)) {
      throw new HttpError(400, 'Password must have at least 8 characters, one capital letter, one number, and one special character.');
    }
    if (password !== req.body?.confirmPassword) throw new HttpError(400, 'Passwords do not match.');
    const [enrolled, assigned, anyAccount] = await Promise.all([
      Enrollment.exists({ studentEmail: email }),
      Assignment.exists({ studentEmail: email, classId: { $type: 'objectId' } }),
      User.exists({}),
    ]);
    if (!enrolled && !assigned && anyAccount) {
      throw new HttpError(403, 'This email is not on a class list yet. Ask your teacher to add it, then try again.');
    }
    const user = await createUser(email, await hashPassword(password), {
      authProvider: 'password',
      encryptedFirstName: encryptCode(firstName),
      encryptedLastName: encryptCode(lastName),
    });
    return sendSession(res, user, 201);
  });

  app.post('/api/auth/login', async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    await limitByRule('login-ip', req.ip);
    if (!isUaEmail(email) || typeof password !== 'string' || Buffer.byteLength(password) > 128) {
      throw new HttpError(400, 'Enter your UA email and password.');
    }
    await limitByRule('login-email', email);
    const user = await User.findOne({ email });
    const matches = user?.passwordHash
      ? await verifyPassword(password, user.passwordHash)
      : await verifyPassword(password, dummyHash);
    if (!user || !matches) {
      if (user && !user.passwordHash) {
        throw new HttpError(401, 'This account signs in with Google. Continue with your UA Google account.');
      }
      throw new HttpError(401, 'Incorrect email or password.');
    }
    if (user.suspended) throw new HttpError(403, 'This account is suspended. Contact an administrator.');
    return sendSession(res, user);
  });

  app.get('/api/auth/options', (req, res) => {
    res.json({ google: googleConfigured(), passwordSignup: passwordSignupAllowed() });
  });

  app.get('/api/auth/sso-pending', (req, res) => {
    const pending = readPendingSignup(req);
    if (!pending) throw new HttpError(401, 'Your Google sign-up expired. Start again.');
    const firstName = shownName(pending.firstName);
    const lastName = shownName(pending.lastName);
    res.json({
      fullName: `${firstName} ${lastName}`.trim(),
      email: pending.email,
      firstName,
      lastName,
    });
  });

  app.post('/api/auth/sso-complete', async (req, res) => {
    const pending = readPendingSignup(req);
    if (!pending) throw new HttpError(401, 'Your Google sign-up expired. Start again.');
    const password = req.body?.password;
    await limitByRule('sso-complete', pending.email);
    if (!validPassword(password)) {
      throw new HttpError(400, 'Password must have at least 8 characters, one capital letter, one number, and one special character.');
    }
    if (password !== req.body?.confirmPassword) throw new HttpError(400, 'Passwords do not match.');
    if (await User.exists({ email: pending.email })) {
      throw new HttpError(409, 'This account is already registered. Please sign in.');
    }
    const user = await createUser(pending.email, await hashPassword(password), {
      googleSub: pending.sub,
      authProvider: 'both',
      encryptedFirstName: encryptCode(pending.firstName),
      encryptedLastName: encryptCode(pending.lastName),
    });
    res.clearCookie('ua_sso_pending', { httpOnly: true, secure: getConfig().secureCookie, sameSite: 'lax', path: '/' });
    return sendSession(res, user, 201);
  });

  app.get('/api/auth/google/start', (req, res) => {
    if (!googleConfigured()) throw new HttpError(404, 'Google sign-in is not configured.');
    const state = randomToken();
    const nonce = randomToken();
    const options = ssoCookieOptions();
    res.cookie('ua_sso_state', state, options);
    res.cookie('ua_sso_nonce', nonce, options);
    res.redirect(googleAuthorizationUrl({
      clientId: process.env.GOOGLE_CLIENT_ID, origin: getConfig().origin, state, nonce,
    }));
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const origin = getConfig().origin;
    const clear = { ...ssoCookieOptions(), maxAge: 0 };
    const fail = (code) => {
      res.clearCookie('ua_sso_state', clear);
      res.clearCookie('ua_sso_nonce', clear);
      return res.redirect(`${origin}/login?sso=${code}`);
    };
    try {
      if (!googleConfigured()) return fail('config');
      if (req.query.error) return fail('denied');
      const code = req.query.code;
      if (!safeEqual(req.cookies.ua_sso_state, req.query.state) || typeof req.cookies.ua_sso_nonce !== 'string' ||
        typeof code !== 'string' || code.length < 8 || code.length > 2048) return fail('state');
      await limitSignupNetwork(req.ip);
      const idToken = await exchangeGoogleCode({
        code, origin, clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      });
      const identity = await verifyGoogleIdToken(idToken, {
        audience: process.env.GOOGLE_CLIENT_ID, nonce: req.cookies.ua_sso_nonce,
      });
      await limitByRule('sso-email', identity.email);
      const result = await accountFromGoogle(identity);
      res.clearCookie('ua_sso_state', clear);
      res.clearCookie('ua_sso_nonce', clear);
      if (!result.user) {
        res.cookie('ua_sso_pending', encryptCode(JSON.stringify({
          sub: result.identity.sub, email: result.identity.email,
          firstName: result.identity.firstName, lastName: result.identity.lastName,
          exp: Date.now() + 10 * 60 * 1000,
        })), { httpOnly: true, secure: getConfig().secureCookie, sameSite: 'lax', path: '/', maxAge: 10 * 60 * 1000 });
        return res.redirect(`${origin}/sign-up/confirm`);
      }
      const user = result.user;
      const sessionToken = randomToken();
      await Session.create({
        _id: hashToken(sessionToken), userId: user._id, expiresAt: new Date(Date.now() + SESSION_DURATION),
      });
      res.cookie(SESSION_COOKIE, sessionToken, {
        httpOnly: true, secure: getConfig().secureCookie, sameSite: 'lax', path: '/', maxAge: SESSION_DURATION,
      });
      return res.redirect(`${origin}${rolePath(user.role)}`);
    } catch (error) {
      if (error.status === 429) return fail('limited');
      if (error.code === 'roster') return fail('roster');
      if (error.code === 'suspended') return fail('suspended');
      if (error.code === 'link' || error.message === 'domain') return fail(error.code === 'link' ? 'link' : 'domain');
      console.error('GO CERTIFY Google sign-in error:', error.name || 'Error');
      return fail('failed');
    }
  });

  app.get('/api/auth/me', requireUser, (req, res) => res.json({ user: publicUser(req.user) }));

  app.patch('/api/auth/profile', requireUser, async (req, res) => {
    const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName.trim() : '';
    const lastName = typeof req.body?.lastName === 'string' ? req.body.lastName.trim() : '';
    if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 ||
      /[\r\n]/.test(firstName + lastName)) {
      throw new HttpError(400, 'Enter a valid first and last name.');
    }
    const user = await User.findByIdAndUpdate(req.user._id, {
      $set: { encryptedFirstName: encryptCode(firstName), encryptedLastName: encryptCode(lastName) },
    }, { returnDocument: 'after' });
    if (!user) throw new HttpError(404, 'Account not found.');
    res.json({ user: publicUser(user) });
  });

  app.post('/api/auth/password', requireUser, async (req, res) => {
    const { currentPassword, password, confirmPassword } = req.body || {};
    await limitByRule('change-password', String(req.user._id));
    if (req.user.passwordHash && (typeof currentPassword !== 'string' || Buffer.byteLength(currentPassword) > 128 ||
      !await verifyPassword(currentPassword, req.user.passwordHash))) {
      throw new HttpError(400, 'Current password is incorrect.');
    }
    if (!validPassword(password)) {
      throw new HttpError(400, 'Password must have at least 8 characters, one capital letter, one number, and one special character.');
    }
    if (password !== confirmPassword) throw new HttpError(400, 'Passwords do not match.');
    const updated = await User.findOneAndUpdate(
      req.user.passwordHash ? { _id: req.user._id, passwordHash: req.user.passwordHash } : { _id: req.user._id, passwordHash: { $in: [null, ''] } },
      { $set: { passwordHash: await hashPassword(password), ...(req.user.googleSub ? { authProvider: 'both' } : { authProvider: 'password' }) } },
      { returnDocument: 'after' }
    );
    if (!updated) throw new HttpError(409, 'Your password was changed elsewhere. Sign in again.');
    await Session.deleteMany({ userId: req.user._id, _id: { $ne: hashToken(req.cookies[SESSION_COOKIE]) } });
    res.json({ message: 'Password updated. Other sessions were signed out.' });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = req.cookies[SESSION_COOKIE];
    if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
      await Session.deleteOne({ _id: hashToken(token) });
    }
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: getConfig().secureCookie, sameSite: 'lax', path: '/' });
    res.json({ message: 'Signed out.' });
  });

  app.get('/api/admin/rate-limits', requireUser, requireRole('admin'), async (req, res) => {
    res.json({ rules: await listRateRules() });
  });

  app.patch('/api/admin/rate-limits', requireUser, requireRole('admin'), async (req, res) => {
    const rules = req.body?.rules;
    const valid = Array.isArray(rules) && rules.length > 0 && rules.length <= RATE_RULES.length &&
      req.body && Object.keys(req.body).every((key) => key === 'rules') &&
      rules.every((rule) => rule && typeof rule === 'object' && !Array.isArray(rule) &&
        Object.keys(rule).every((key) => ['id', 'max', 'windowMinutes'].includes(key)) &&
        defaultRateRule(rule.id) && Number.isInteger(rule.max) && rule.max >= 1 && rule.max <= 500 &&
        Number.isInteger(rule.windowMinutes) && rule.windowMinutes >= 1 && rule.windowMinutes <= 180);
    if (!valid || new Set(rules.map((rule) => rule.id)).size !== rules.length) {
      throw new HttpError(400, 'Enter 1 to 500 attempts and a window of 1 to 180 minutes.');
    }
    await Promise.all(rules.map((rule) => SignupLimit.findByIdAndUpdate(
      rule.id, { max: rule.max, windowMinutes: rule.windowMinutes }, { upsert: true },
    )));
    await writeAudit({
      actor: req.user._id, action: 'rate-limit', targetType: 'setting', targetId: rules.map((rule) => rule.id).join(','),
      reason: rules.map((rule) => `${defaultRateRule(rule.id).label}: ${rule.max} attempts in ${rule.windowMinutes} minutes.`).join(' ').slice(0, 500),
    });
    res.json({ rules: await listRateRules() });
  });

  app.post('/api/admin/signup-limit/clear', requireUser, requireRole('admin'), async (req, res) => {
    await limitByRule('clear-signup-limit', String(req.user._id));
    await confirmActorPassword(req.user, req.body?.password, 'Set a password in profile settings before clearing sign-up limits.');
    const cleared = await RateLimit.deleteMany({ _id: /^signup-ip:/ });
    await writeAudit({
      actor: req.user._id, action: 'clear-signup-limit', targetType: 'setting', targetId: 'signup-network',
      reason: 'Cleared the current sign-up limits for shared networks.',
    });
    res.json({ cleared: cleared.deletedCount });
  });

  app.get('/api/school-years', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const includeArchived = req.query.includeArchived === 'true';
    if (includeArchived && req.user.role !== 'admin') throw new HttpError(403, 'You do not have access to this action.');
    const years = await schoolYears();
    res.json({ years: includeArchived ? years : years.filter((year) => !year.archived) });
  });

  app.post('/api/school-years', requireUser, requireRole('admin'), async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 40 || /[\r\n]/.test(name)) throw new HttpError(400, 'Enter a valid school year.');
    if ((await schoolYears()).some((year) => year.key === name || year.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, 'That school year already exists.');
    }
    try {
      const year = await SchoolYear.create({ key: name, name });
      res.status(201).json({ year: { key: year.key, name: year.name, archived: false } });
    } catch (error) {
      if (error.code === 11000) throw new HttpError(409, 'That school year already exists.');
      throw error;
    }
  });

  app.patch('/api/school-years/:key', requireUser, requireRole('admin'), async (req, res) => {
    const { name, archived } = req.body || {};
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
      Object.keys(req.body).some((key) => !['name', 'archived'].includes(key)) ||
      (name === undefined && archived === undefined) ||
      (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || /[\r\n]/.test(name))) ||
      (archived !== undefined && typeof archived !== 'boolean')) {
      throw new HttpError(400, 'Enter a valid school year name or archive status.');
    }
    const years = await schoolYears();
    const existing = years.find((year) => year.key === req.params.key);
    if (!existing) throw new HttpError(404, 'School year not found.');
    if (name !== undefined && years.some((year) =>
      year.key !== existing.key && year.name.toLowerCase() === name.trim().toLowerCase())) {
      throw new HttpError(409, 'That school year name is already in use.');
    }
    let year = await SchoolYear.findOne({ key: existing.key });
    if (!year) year = new SchoolYear({ key: existing.key, name: existing.name });
    if (name !== undefined) year.name = name.trim();
    if (archived !== undefined) year.archived = archived;
    try {
      await year.save();
    } catch (error) {
      if (error.code === 11000) throw new HttpError(409, 'The school year was updated elsewhere. Refresh and try again.');
      throw error;
    }
    res.json({ year: { key: year.key, name: year.name, archived: year.archived } });
  });

  app.delete('/api/school-years/:key', requireUser, requireRole('admin'), async (req, res) => {
    if (await Classroom.exists({ year: req.params.key })) {
      throw new HttpError(409, 'This school year is used by a class. Archive it instead.');
    }
    const deleted = await SchoolYear.findOneAndDelete({ key: req.params.key });
    if (!deleted) throw new HttpError(404, 'School year not found.');
    res.json({ message: 'School year deleted.' });
  });

  app.get('/api/exams', requireUser, async (req, res) => {
    const includeArchived = req.query.includeArchived === 'true';
    if (includeArchived && req.user.role !== 'admin') throw new HttpError(403, 'You do not have access to this action.');
    const exams = await Exam.find(includeArchived ? {} : { archived: { $ne: true } })
      .sort({ name: 1 }).select('name slug archived -_id').lean();
    res.json({ exams: exams.map((exam) => ({ ...exam, archived: exam.archived === true })) });
  });

  app.post('/api/exams', requireUser, requireRole('admin'), async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const requested = typeof req.body?.slug === 'string' ? req.body.slug.trim() : '';
    const slug = examSlug(requested || name);
    if (name.length < 2 || name.length > 100 || /[\r\n]/.test(name) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      throw new HttpError(400, 'Enter a certification name and an identifier using lowercase letters, numbers, and hyphens.');
    }
    try {
      const exam = await Exam.create({ name, slug });
      res.status(201).json({ exam: { name: exam.name, slug: exam.slug, archived: false } });
    } catch (error) {
      if (error.code === 11000) throw new HttpError(409, 'That certification already exists.');
      throw error;
    }
  });

  app.patch('/api/exams/:slug', requireUser, requireRole('admin'), async (req, res) => {
    const { name, archived, slug } = req.body || {};
    const nextSlug = slug === undefined ? undefined : examSlug(typeof slug === 'string' ? slug : '');
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
      Object.keys(req.body).some((key) => !['name', 'archived', 'slug'].includes(key)) ||
      (name === undefined && archived === undefined && slug === undefined) ||
      (name !== undefined && (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100)) ||
      (archived !== undefined && typeof archived !== 'boolean') ||
      (slug !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(nextSlug))) {
      throw new HttpError(400, 'Enter a valid certification name, identifier, or archive status.');
    }
    const exam = await Exam.findOne({ slug: req.params.slug });
    if (!exam) throw new HttpError(404, 'Certification type not found.');
    const previousSlug = exam.slug;
    if (name !== undefined) exam.name = name.trim();
    if (archived !== undefined) exam.archived = archived;
    if (nextSlug && nextSlug !== previousSlug) {
      if (await Exam.exists({ slug: nextSlug })) throw new HttpError(409, 'That identifier is already in use.');
      exam.slug = nextSlug;
    }
    try {
      await exam.save();
    } catch (error) {
      if (error.code === 11000) throw new HttpError(409, 'That identifier is already in use.');
      throw error;
    }
    if (exam.slug !== previousSlug) {
      try {
        await Classroom.updateMany({ examType: previousSlug }, { $set: { examType: exam.slug } });
        await Assignment.updateMany({ examType: previousSlug }, { $set: { examType: exam.slug } });
      } catch (error) {
        exam.slug = previousSlug;
        await exam.save();
        throw error;
      }
    }
    res.json({ exam: { name: exam.name, slug: exam.slug, archived: exam.archived === true } });
  });

  app.delete('/api/exams/:slug', requireUser, requireRole('admin'), async (req, res) => {
    const password = req.body?.password;
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 128) {
      throw new HttpError(400, 'Enter your password.');
    }
    const matches = req.user.passwordHash
      ? await verifyPassword(password, req.user.passwordHash)
      : await verifyPassword(password, dummyHash);
    if (!req.user.passwordHash) {
      throw new HttpError(403, 'Set a password in profile settings before deleting a certification.');
    }
    if (!matches) throw new HttpError(401, 'Incorrect password.');
    const slug = req.params.slug;
    const exam = await Exam.findOne({ slug });
    if (!exam) throw new HttpError(404, 'Certification type not found.');
    if (await Classroom.exists({ examType: slug }) || await Assignment.exists({ examType: slug })) {
      throw new HttpError(409, 'This certification is used by a class. Archive it instead.');
    }
    await Exam.deleteOne({ _id: exam._id });
    await writeAudit({
      actor: req.user._id, action: 'delete-exam', targetType: 'exam', targetId: exam.slug,
      reason: `Deleted certification ${exam.name}.`,
    });
    res.json({ message: 'Certification deleted.' });
  });

  app.post('/api/teacher-application', requireUser, requireRole('student'), async (req, res) => {
    const user = await User.findOneAndUpdate(
      { _id: req.user._id, role: 'student', teacherApplication: { $ne: 'pending' } },
      { $set: { teacherApplication: 'pending' } }, { returnDocument: 'after' }
    );
    if (!user) throw new HttpError(409, 'Your teacher application is already pending.');
    await notifyAdmins({
      message: `A teacher application from ${user.email} needs review.`,
      path: '/admin/applications', kind: 'application', dedupeKey: `application:${user._id}`,
    });
    res.json({ user: publicUser(user) });
  });

  app.get('/api/admin/teacher-applications', requireUser, requireRole('admin'), async (req, res) => {
    const users = await User.find({ role: 'student', teacherApplication: 'pending' }).sort({ updatedAt: 1 });
    const ids = users.map((user) => user._id);
    const [owned, shared] = await Promise.all([
      Classroom.find({ createdBy: { $in: ids } }).select('createdBy').lean(),
      Classroom.find({ teachers: { $in: ids } }).select('teachers').lean(),
    ]);
    res.json({ applications: users.map((user) => ({
      id: user.id,
      ...publicUser(user),
      ownedClasses: owned.filter((item) => String(item.createdBy) === String(user._id)).length,
      coTeacherClasses: shared.filter((item) => (item.teachers || []).some((id) => String(id) === String(user._id))).length,
    })) });
  });

  app.get('/api/admin/users', requireUser, requireRole('admin'), async (req, res) => {
    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const role = typeof req.query.role === 'string' ? req.query.role : '';
    if ((req.query.page !== undefined && typeof req.query.page !== 'string') ||
      (req.query.search !== undefined && typeof req.query.search !== 'string') ||
      (req.query.role !== undefined && typeof req.query.role !== 'string') ||
      !Number.isSafeInteger(page) || page < 1 || page > 100000 || search.length > 100 ||
      (role && !['student', 'teacher', 'admin'].includes(role))) {
      throw new HttpError(400, 'Enter valid user filters and page.');
    }
    const filter = {};
    if (role) filter.role = role;
    if (search) filter.email = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const [users, total] = await Promise.all([
      User.find(filter).select('email encryptedFirstName encryptedLastName role teacherApplication createdAt suspended suspendedReason authProvider googleSub passwordHash')
        .sort({ email: 1, _id: 1 }).skip((page - 1) * 15).limit(15).lean(),
      User.countDocuments(filter),
    ]);
    res.json({
      users: users.map((user) => ({
        id: user._id, ...publicUser(user), createdAt: user.createdAt, suspendedReason: user.suspendedReason || '',
        protected: isProtectedAccount(user.email),
      })),
      total, page,
    });
  });

  app.post('/api/admin/users', requireUser, requireRole('admin'), async (req, res) => {
    const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName.trim() : '';
    const lastName = typeof req.body?.lastName === 'string' ? req.body.lastName.trim() : '';
    const email = normalizeEmail(req.body?.email);
    const role = req.body?.role || 'student';
    const temporaryPassword = defaultPassword(lastName);
    if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 || /[\r\n]/.test(firstName + lastName) ||
      !isUaEmail(email) || !['student', 'teacher', 'admin'].includes(role) || !temporaryPassword) {
      throw new HttpError(400, 'Enter a first name, a last name with letters, a valid @ua.edu.ph email, and a role.');
    }
    if (await User.exists({ email })) throw new HttpError(409, 'An account with that email already exists.');
    const user = await User.create({
      email, passwordHash: await hashPassword(temporaryPassword), authProvider: 'password', role,
      encryptedFirstName: encryptCode(firstName), encryptedLastName: encryptCode(lastName),
    });
    await writeAudit({
      actor: req.user._id, action: 'add-account', targetType: 'user', targetId: user._id,
      reason: `Added ${email} as ${role}.`,
    });
    res.status(201).json({
      user: { id: user.id, ...publicUser(user), createdAt: user.createdAt },
      temporaryPassword,
    });
  });

  app.patch('/api/admin/users/:id', requireUser, requireRole('admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Choose a valid account.');
    const reason = cleanReason(req.body?.reason);
    const role = req.body?.role;
    const suspended = req.body?.suspended;
    const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName.trim().toLocaleUpperCase('en-US') : '';
    const lastName = typeof req.body?.lastName === 'string' ? req.body.lastName.trim().toLocaleUpperCase('en-US') : '';
    if (!reason || !firstName || firstName.length > 100 || !lastName || lastName.length > 100 || /[\r\n]/.test(firstName + lastName) ||
      (role !== undefined && !['student', 'teacher', 'admin'].includes(role)) ||
      (suspended !== undefined && typeof suspended !== 'boolean')) {
      throw new HttpError(400, 'Enter a first name, a last name, and a reason of 3 to 500 characters.');
    }
    if (String(req.user._id) === req.params.id) throw new HttpError(403, 'Ask another administrator to change your own account.');
    const current = await User.findById(req.params.id);
    if (!current) throw new HttpError(404, 'Account not found.');
    const previousFirst = shownName(current.encryptedFirstName ? decryptCode(current.encryptedFirstName) : '');
    const previousLast = shownName(current.encryptedLastName ? decryptCode(current.encryptedLastName) : '');
    const nameChanged = firstName !== previousFirst || lastName !== previousLast;
    const nextRole = role || current.role;
    const nextSuspended = suspended === undefined ? current.suspended === true : suspended;
    const accessChanged = nextSuspended !== (current.suspended === true) || nextRole !== current.role;
    if (isProtectedAccount(current.email) && accessChanged) {
      throw new HttpError(403, 'The system administrator account cannot be suspended or removed.');
    }
    if (current.role === 'admin' && (nextRole !== 'admin' || nextSuspended)) {
      const remaining = await User.countDocuments({ role: 'admin', suspended: { $ne: true }, _id: { $ne: current._id } });
      if (remaining < 1) throw new HttpError(409, 'Keep at least one active administrator.');
    }
    const updated = await User.findByIdAndUpdate(current._id, {
      $set: {
        role: nextRole,
        suspended: nextSuspended,
        encryptedFirstName: encryptCode(firstName),
        encryptedLastName: encryptCode(lastName),
        ...(nextSuspended ? { suspendedReason: reason } : {}),
      },
      ...(!nextSuspended ? { $unset: { suspendedReason: 1 } } : {}),
    }, { returnDocument: 'after' });
    if (nextSuspended || nextRole !== current.role) await Session.deleteMany({ userId: current._id });
    const action = nextSuspended && current.suspended !== true ? 'suspend-account'
      : !nextSuspended && current.suspended === true ? 'restore-account'
        : nextRole !== current.role ? 'change-role'
          : nameChanged ? 'change-name' : 'update-account';
    await writeAudit({
      actor: req.user._id, action, targetType: 'user', targetId: current._id, reason,
    });
    await notifyUser(current._id, {
      message: nextSuspended
        ? 'Your account is suspended. Contact an administrator.'
        : accessChanged
          ? `Your account role is now ${nextRole}. Sign in again to refresh access.`
          : 'An administrator updated your name.',
      path: '/notifications', kind: 'account', dedupeKey: `account:${current._id}:${Date.now()}`,
    });
    res.json({ user: { id: updated.id, ...publicUser(updated), suspendedReason: updated.suspendedReason || '' } });
  });

  app.post('/api/admin/users/:id/reset-password', requireUser, requireRole('admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Choose a valid account.');
    if (String(req.user._id) === req.params.id) throw new HttpError(403, 'Ask another administrator to reset your own password.');
    const current = await User.findById(req.params.id);
    if (!current) throw new HttpError(404, 'Account not found.');
    const lastName = current.encryptedLastName ? decryptCode(current.encryptedLastName) : '';
    const temporaryPassword = defaultPassword(lastName);
    if (!temporaryPassword) throw new HttpError(400, 'This account needs a last name with letters before the password can be reset.');
    const updated = await User.findByIdAndUpdate(current._id, {
      $set: {
        passwordHash: await hashPassword(temporaryPassword),
        authProvider: current.googleSub ? 'both' : 'password',
      },
    }, { returnDocument: 'after' });
    await Session.deleteMany({ userId: current._id });
    await writeAudit({
      actor: req.user._id, action: 'reset-password', targetType: 'user', targetId: current._id,
      reason: `Reset the password for ${current.email}.`,
    });
    await notifyUser(current._id, {
      message: 'An administrator reset your password. Sign in with the password they share, then change it in profile settings.',
      path: '/profile', kind: 'account', dedupeKey: `reset:${current._id}:${Date.now()}`,
    });
    res.json({
      user: { id: updated.id, email: updated.email },
      temporaryPassword,
    });
  });

  app.get('/api/admin/audit', requireUser, requireRole('admin'), async (req, res) => {
    const filter = {};
    if (req.query.target) {
      if (!isId(req.query.target)) throw new HttpError(400, 'Choose a valid account.');
      filter.targetId = req.query.target;
    }
    const entries = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(20).lean();
    const actors = await User.find({ _id: { $in: entries.map((item) => item.actor) } }).select('email').lean();
    const emails = new Map(actors.map((actor) => [String(actor._id), actor.email]));
    res.json({ entries: entries.map((item) => ({
      id: item._id, action: item.action, reason: item.reason, targetId: item.targetId,
      actor: emails.get(String(item.actor)) || 'Account unavailable', at: item.createdAt,
    })) });
  });

  app.post('/api/admin/teacher-applications/:id', requireUser, requireRole('admin'), async (req, res) => {
    if (!isId(req.params.id) || !['approve', 'reject'].includes(req.body?.decision)) {
      throw new HttpError(400, 'Choose a valid application and decision.');
    }
    const approved = req.body.decision === 'approve';
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'student', teacherApplication: 'pending' },
      { $set: { teacherApplication: approved ? 'approved' : 'rejected', ...(approved ? { role: 'teacher' } : {}) } },
      { returnDocument: 'after' }
    );
    if (!user) throw new HttpError(404, 'Pending application not found.');
    await writeAudit({
      actor: req.user._id, action: approved ? 'approve-teacher' : 'reject-teacher',
      targetType: 'user', targetId: user._id, reason: approved ? 'Approved teacher access.' : 'Rejected teacher access.',
    });
    await notifyUser(user._id, {
      message: approved ? 'Your teacher application was approved. Sign in again if the workspace does not appear.' : 'Your teacher application was not approved.',
      path: approved ? '/manage' : '/dashboard', kind: 'application', dedupeKey: `application-decision:${user._id}:${Date.now()}`,
    });
    res.json({ user: publicUser(user) });
  });

  app.get('/api/classes', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const filter = accessibleClassFilter(req.user);
    const classes = await Classroom.find(filter).sort({ createdAt: -1 }).lean();
    const owners = await User.find({ _id: { $in: classes.flatMap((item) => [item.createdBy, ...(item.teachers || [])]) } }).select('email').lean();
    const emails = new Map(owners.map((owner) => [String(owner._id), owner.email]));
    const years = await yearNames(classes.map((item) => item.year));
    const classIds = classes.map((item) => item._id);
    const [counts, heldCounts] = await Promise.all([
      Assignment.aggregate([
        { $match: { classId: { $in: classIds }, codeStatus: { $ne: 'revoked' } } },
        { $group: { _id: { classId: '$classId', codeType: '$codeType' }, count: { $sum: 1 } } },
      ]),
      Voucher.aggregate([
        { $match: { classId: { $in: classIds }, status: 'held' } },
        { $group: { _id: '$classId', count: { $sum: 1 } } },
      ]),
    ]);
    const practiceCounts = new Map();
    const examCounts = new Map();
    for (const item of counts) {
      const key = String(item._id.classId);
      if (item._id.codeType === 'gmetrix') practiceCounts.set(key, item.count);
      else if (item._id.codeType === 'its') examCounts.set(key, item.count);
    }
    const voucherHeld = new Map(heldCounts.map((item) => [String(item._id), item.count]));
    res.json({ classes: classes.map((item) => {
      const id = String(item._id);
      const practiceCount = practiceCounts.get(id) || 0;
      const examCount = examCounts.get(id) || 0;
      return {
      id: item._id, year: years.get(item.year) || item.year, yearKey: item.year, section: item.section, examType: item.examType,
      ...presentScores(item),
      teacherEmail: emails.get(String(item.createdBy)) || '',
      teachers: (item.teachers || []).map((teacherId) => emails.get(String(teacherId))).filter(Boolean),
      archived: item.archived === true,
      practiceCount,
      examCount,
      assignmentCount: practiceCount + examCount,
      voucherHeld: voucherHeld.get(id) || 0,
      canManageTeachers: req.user.role === 'admin' || String(item.createdBy) === String(req.user._id),
      canDelete: (req.user.role === 'admin' || String(item.createdBy) === String(req.user._id)) &&
        (item.archived === true || practiceCount + examCount === 0),
    };
    }) });
  });

  app.patch('/api/classes/:id', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    const { year, section, archived, examType } = req.body || {};
    const scoreRule = classScoreRule(req.body);
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
      Object.keys(req.body).some((key) => !['year', 'section', 'archived', 'examType', 'totalScore', 'passingScore'].includes(key)) ||
      (year === undefined && section === undefined && archived === undefined && examType === undefined && !scoreRule) ||
      (year !== undefined && (typeof year !== 'string' || !year.trim() || year.length > 40)) ||
      (section !== undefined && (typeof section !== 'string' || !section.trim() || section.trim().length > 80 || /[\r\n]/.test(section))) ||
      (archived !== undefined && typeof archived !== 'boolean') ||
      (examType !== undefined && typeof examType !== 'string')) {
      throw new HttpError(400, 'Enter a valid class year, section, certification or archive status.');
    }
    if (year !== undefined && year !== classroom.year &&
      !(await schoolYears()).some((item) => item.key === year && !item.archived)) {
      throw new HttpError(400, 'Select an active school year.');
    }
    const previousExamType = classroom.examType;
    if (examType !== undefined && examType !== previousExamType &&
      !await Exam.exists({ slug: examType, archived: { $ne: true } })) {
      throw new HttpError(400, 'Select an active certification.');
    }
    if (year !== undefined) classroom.year = year;
    if (section !== undefined) classroom.section = section.trim();
    if (archived !== undefined) classroom.archived = archived;
    if (examType !== undefined) classroom.examType = examType;
    const scoresChanged = await applyClassScores(classroom, scoreRule);
    await classroom.save();
    if (scoresChanged) await recomputeClassResults(classroom._id, classroom.passingScore);
    if (examType !== undefined && examType !== previousExamType) {
      try {
        await Assignment.updateMany({ classId: classroom._id }, { $set: { examType } });
      } catch (error) {
        classroom.examType = previousExamType;
        await classroom.save();
        throw error;
      }
    }
    res.json({ message: 'Class updated.' });
  });

  app.delete('/api/classes/:id', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    if (req.user.role !== 'admin' && String(classroom.createdBy) !== String(req.user._id)) {
      throw new HttpError(403, 'Only the class owner or an administrator can delete this class.');
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 128) {
      throw new HttpError(400, 'Enter your password.');
    }
    const matches = req.user.passwordHash
      ? await verifyPassword(password, req.user.passwordHash)
      : await verifyPassword(password, dummyHash);
    if (!req.user.passwordHash) {
      throw new HttpError(403, 'Set a password in profile settings before deleting a class.');
    }
    if (!matches) throw new HttpError(401, 'Incorrect password.');
    const hasActiveCodes = await Assignment.exists({ classId: classroom._id, codeStatus: { $ne: 'revoked' } });
    if (!classroom.archived && hasActiveCodes) {
      throw new HttpError(409, 'Archive this class before deleting it.');
    }
    await Voucher.updateMany(
      { classId: classroom._id },
      { $set: { status: 'available' }, $unset: { classId: 1, assignmentId: 1 } },
    );
    await Assignment.deleteMany({ classId: classroom._id });
    await Enrollment.deleteMany({ classId: classroom._id });
    await ImportBatch.deleteMany({ classId: classroom._id });
    await Classroom.deleteOne({ _id: classroom._id });
    await writeAudit({
      actor: req.user._id, action: 'delete-class', targetType: 'class', targetId: classroom._id,
      reason: `Deleted ${classroom.archived ? 'archived ' : ''}class ${classroom.section}.`,
    });
    res.json({ message: 'Class deleted.' });
  });

  app.post('/api/classes/:id/teachers', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    if (req.user.role !== 'admin' && String(classroom.createdBy) !== String(req.user._id)) {
      throw new HttpError(403, 'Only the class owner or an administrator can manage teachers.');
    }
    const email = normalizeEmail(req.body?.email);
    if (!isUaEmail(email)) throw new HttpError(400, 'Enter a valid teacher email.');
    const teacher = await User.findOne({ email, role: 'teacher' });
    if (!teacher) throw new HttpError(404, 'An approved teacher with that email was not found.');
    if (String(teacher._id) === String(classroom.createdBy)) throw new HttpError(409, 'This teacher already owns the class.');
    await Classroom.updateOne({ _id: classroom._id }, { $addToSet: { teachers: teacher._id } });
    res.json({ message: 'Teacher added to the class.' });
  });

  app.delete('/api/classes/:id/teachers', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    if (req.user.role !== 'admin' && String(classroom.createdBy) !== String(req.user._id)) {
      throw new HttpError(403, 'Only the class owner or an administrator can manage teachers.');
    }
    const email = normalizeEmail(req.body?.email);
    if (!isUaEmail(email)) throw new HttpError(400, 'Enter a valid teacher email.');
    const teacher = await User.findOne({ email }).select('_id');
    if (!teacher || !classroom.teachers.some((id) => String(id) === String(teacher._id))) {
      throw new HttpError(404, 'Class teacher not found.');
    }
    await Classroom.updateOne({ _id: classroom._id }, { $pull: { teachers: teacher._id } });
    res.json({ message: 'Teacher removed from the class.' });
  });

  app.post('/api/classes', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const year = typeof req.body?.year === 'string' ? req.body.year.trim() : '';
    const section = typeof req.body?.section === 'string' ? req.body.section.trim() : '';
    const examType = typeof req.body?.examType === 'string' ? req.body.examType : '';
    const activeYear = (await schoolYears()).find((item) => item.key === year && !item.archived);
    if (!year || year.length > 40 || !section || section.length > 80 || /[\r\n]/.test(year + section) ||
      !activeYear || !await Exam.exists({ slug: examType, archived: { $ne: true } })) {
      throw new HttpError(400, 'Select an active school year and exam type, and enter a section.');
    }
    const scoreRule = classScoreRule(req.body);
    const classroom = await Classroom.create({
      year, section, examType, createdBy: req.user._id, ...(scoreRule || {}),
    });
    res.status(201).json({
      class: { id: classroom.id, year: activeYear.name, yearKey: year, section, examType, ...presentScores(classroom) },
    });
  });

  app.get('/api/classes/:id/roster', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    const [assignments, enrollments] = await Promise.all([
      Assignment.find({ classId: classroom._id }).select('studentEmail codeType result score reviewStatus codeStatus encryptedCode practiceCompleted officialResult officialAttemptDate attempts').lean(),
      Enrollment.find({ classId: classroom._id }).select('studentEmail').lean(),
    ]);
    const emails = [...new Set([...assignments, ...enrollments].map((item) => item.studentEmail))].sort();
    const users = await User.find({ email: { $in: emails } })
      .select('email encryptedFirstName encryptedLastName').lean();
    const byEmail = new Map(users.map((user) => [user.email, user]));
    const students = new Map();
    for (const email of emails) {
      const student = byEmail.get(email);
      students.set(email, {
        email,
        firstName: shownName(student?.encryptedFirstName ? decryptCode(student.encryptedFirstName) : ''),
        lastName: shownName(student?.encryptedLastName ? decryptCode(student.encryptedLastName) : ''),
        practiceAssigned: false,
        certificationAssigned: false,
        result: null,
        score: null,
        reviewStatus: null,
        assignmentId: null,
        practiceId: null,
        practiceStatus: null,
        practiceCode: null,
        practiceCompleted: false,
        certificationStatus: null,
        certificationCode: null,
        officialResult: null,
        officialAttemptDate: null,
        attemptCount: 0,
      });
    }
    for (const assignment of assignments) {
      const student = students.get(assignment.studentEmail);
      let code = '';
      try {
        code = assignment.encryptedCode ? decryptCode(assignment.encryptedCode) : '';
      } catch {
        code = '';
      }
      const visibleCode = assignment.codeStatus === 'revoked' ? null : code;
      if (assignment.codeType === 'gmetrix') {
        student.practiceAssigned = true;
        student.practiceId = assignment._id;
        student.practiceStatus = assignment.codeStatus || 'active';
        student.practiceCode = visibleCode;
        student.practiceCompleted = assignment.practiceCompleted === true;
      }
      if (assignment.codeType === 'its') {
        student.certificationAssigned = true;
        student.result = assignment.result || null;
        student.score = Number.isInteger(assignment.score) ? assignment.score : null;
        student.reviewStatus = assignment.result ? assignment.reviewStatus || 'submitted' : null;
        student.assignmentId = assignment._id;
        student.certificationStatus = assignment.codeStatus || 'active';
        student.certificationCode = visibleCode;
        student.officialResult = assignment.officialResult || null;
        student.officialAttemptDate = assignment.officialAttemptDate || null;
        student.attemptCount = (assignment.attempts || []).length + (assignment.result ? 1 : 0);
      }
    }
    res.json({ students: [...students.values()] });
  });

  app.post('/api/classes/:id/enrollments', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    const email = normalizeEmail(req.body?.email);
    if (!isUaEmail(email)) throw new HttpError(400, 'Enter a valid UA email address.');
    await ensureEnrollment(classroom._id, email);
    res.json({ message: 'Student added to the class.' });
  });

  app.get('/api/classes/:id/roster-template', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    await findAccessibleClass(req.params.id, req.user);
    res.type('text/csv').attachment('go-certify-roster-template.csv').send(ROSTER_TEMPLATE);
  });

  app.post('/api/classes/:id/enrollments/preview', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    let rows;
    try {
      rows = parseRoster(req.body?.csv);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    res.json({ rows: rows.map((row) => ({ row: row.line, email: row.studentEmail, error: row.error })) });
  });

  app.post('/api/classes/:id/enrollments/import', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    let rows;
    try {
      rows = parseRoster(req.body?.csv);
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    let imported = 0;
    const rejected = [];
    for (const row of rows) {
      if (row.error) {
        rejected.push({ row: row.line, reason: row.error });
        continue;
      }
      await ensureEnrollment(classroom._id, row.studentEmail);
      imported += 1;
    }
    res.json({ imported, rejected });
  });

  app.post('/api/classes/:id/codes', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    const email = normalizeEmail(req.body?.email);
    const codeType = typeof req.body?.codeType === 'string' ? req.body.codeType.toLowerCase() : '';
    const typedCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!isUaEmail(email)) throw new HttpError(400, 'Enter a valid UA email address.');
    if (!['gmetrix', 'its'].includes(codeType)) throw new HttpError(400, 'Choose a practice or certification code.');
    if (codeType === 'gmetrix' && (!typedCode || typedCode.length > 512 || /[\r\n]/.test(typedCode))) {
      throw new HttpError(400, 'Code must contain 1–512 characters on one line.');
    }
    const [enrolled, exam, poolInUse] = await Promise.all([
      Enrollment.exists({ classId: classroom._id, studentEmail: email }),
      Exam.exists({ slug: classroom.examType }),
      Voucher.exists({}),
    ]);
    if (!exam) throw new HttpError(409, 'This class certification is no longer in the catalog.');
    if (!enrolled) throw new HttpError(404, 'Add the student to this class before assigning a code.');
    let voucher = null;
    let encrypted = encryptCode(typedCode);
    if (codeType === 'its' && poolInUse) {
      voucher = await claimHeldVoucher(classroom._id);
      if (!voucher) throw new HttpError(409, 'This class has no reserved exam vouchers. Ask an administrator to assign some.');
      encrypted = voucher.encryptedCode;
    } else if (!typedCode || typedCode.length > 512 || /[\r\n]/.test(typedCode)) {
      throw new HttpError(400, 'Code must contain 1–512 characters on one line.');
    }
    let created;
    try {
      created = await Assignment.create({
        studentEmail: email,
        codeType,
        examType: classroom.examType,
        encryptedCode: encrypted,
        assignedBy: req.user._id,
        classId: classroom._id,
      });
      if (voucher) await Voucher.updateOne({ _id: voucher._id }, { $set: { assignmentId: created._id } });
    } catch (error) {
      if (voucher) await Voucher.updateOne({ _id: voucher._id }, { $set: { status: 'held' }, $unset: { assignmentId: 1 } });
      if (error.code === 11000) throw new HttpError(409, 'This student already has that code type in this class.');
      throw error;
    }
    await writeAudit({
      actor: req.user._id, action: 'assign-code', targetType: 'assignment', targetId: created._id,
      reason: `Assigned a ${codeType === 'its' ? 'certification' : 'practice'} code to ${email}.`,
    });
    await notifyUserByEmail(email, {
      message: `A ${codeType === 'its' ? 'certification' : 'practice'} code is available.`,
      path: `/dashboard?focus=${created._id}`, kind: 'code', dedupeKey: `code:${created._id}`,
    });
    res.status(201).json({ message: 'Code assigned.' });
  });

  app.post('/api/classes/:id/vouchers/assign', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    if (!await Exam.exists({ slug: classroom.examType })) {
      throw new HttpError(409, 'This class certification is no longer in the catalog.');
    }
    const [enrollments, existing] = await Promise.all([
      Enrollment.find({ classId: classroom._id }).sort({ createdAt: 1 }).select('studentEmail'),
      Assignment.find({ classId: classroom._id, codeType: 'its' }).select('studentEmail'),
    ]);
    const taken = new Set(existing.map((item) => item.studentEmail));
    const waiting = enrollments.map((item) => item.studentEmail).filter((email) => !taken.has(email));
    if (!waiting.length) throw new HttpError(409, 'Every enrolled student already has an exam code.');
    const notified = [];
    for (const email of waiting) {
      const voucher = await claimHeldVoucher(classroom._id);
      if (!voucher) break;
      try {
        const created = await Assignment.create({
          studentEmail: email,
          codeType: 'its',
          examType: classroom.examType,
          encryptedCode: voucher.encryptedCode,
          assignedBy: req.user._id,
          classId: classroom._id,
        });
        await Voucher.updateOne({ _id: voucher._id }, { $set: { assignmentId: created._id } });
        notified.push({ email, id: created._id });
      } catch (error) {
        await Voucher.updateOne({ _id: voucher._id }, { $set: { status: 'held' }, $unset: { assignmentId: 1 } });
        if (error.code !== 11000) throw error;
      }
    }
    if (!notified.length) throw new HttpError(409, 'This class has no reserved exam vouchers. Ask an administrator to assign some.');
    for (const item of notified) {
      await notifyUserByEmail(item.email, {
        message: 'A certification code is available.',
        path: `/dashboard?focus=${item.id}`, kind: 'code', dedupeKey: `code:${item.id}`,
      });
    }
    await writeAudit({
      actor: req.user._id, action: 'assign-vouchers', targetType: 'class', targetId: classroom._id,
      reason: `Assigned ${notified.length} reserved exam vouchers in ${classroom.section}.`,
    });
    res.json({
      assigned: notified.length,
      remaining: await Voucher.countDocuments({ classId: classroom._id, status: 'held', expiresAt: { $gte: todayInPhilippines() } }),
    });
  });

  app.post('/api/classes/:id/codes/revoke', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    const scope = req.body?.scope;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const password = req.body?.password;
    const requestedTypes = Array.isArray(req.body?.codeTypes) ? [...new Set(req.body.codeTypes)] : [];
    if (!['selected', 'all'].includes(scope) || !requestedTypes.length || requestedTypes.some((type) => !['gmetrix', 'its'].includes(type))) {
      throw new HttpError(400, 'Choose practice codes, exam codes, or both, and choose selected students or the whole class.');
    }
    if (reason.length < 3 || reason.length > 500) throw new HttpError(400, 'Provide a reason of 3 to 500 characters.');
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 128) throw new HttpError(400, 'Enter your password.');
    let emails = [];
    if (scope === 'selected') {
      if (!Array.isArray(req.body?.emails) || !req.body.emails.length || req.body.emails.length > 500) {
        throw new HttpError(400, 'Select at least one student.');
      }
      emails = [...new Set(req.body.emails.map((email) => normalizeEmail(email)))];
      if (emails.some((email) => !isUaEmail(email))) throw new HttpError(400, 'Enter a valid UA email address.');
    }
    const matches = req.user.passwordHash
      ? await verifyPassword(password, req.user.passwordHash)
      : await verifyPassword(password, dummyHash);
    if (!req.user.passwordHash) throw new HttpError(403, 'Set a password in profile settings before removing codes.');
    if (!matches) throw new HttpError(401, 'Incorrect password.');
    const assignments = await Assignment.find({
      classId: classroom._id,
      codeType: { $in: requestedTypes },
      codeStatus: { $ne: 'revoked' },
      ...(scope === 'selected' ? { studentEmail: { $in: emails } } : {}),
    });
    if (!assignments.length) throw new HttpError(409, 'No active codes match that request.');
    const revoked = [];
    for (const assignment of assignments) {
      const event = {
        action: 'revoked', reason, actor: req.user._id, at: new Date(),
        ...(assignment.result ? {
          previousResult: assignment.result,
          previousReviewStatus: assignment.reviewStatus || 'submitted',
          ...(assignment.attemptDate ? { previousAttemptDate: assignment.attemptDate } : {}),
        } : {}),
      };
      const updated = await Assignment.findOneAndUpdate(
        {
          _id: assignment._id,
          codeStatus: { $ne: 'revoked' },
          ...(assignment.resultRevision
            ? { resultRevision: assignment.resultRevision }
            : { $or: [{ resultRevision: 0 }, { resultRevision: { $exists: false } }] }),
        },
        { $set: { codeStatus: 'revoked' }, $inc: { resultRevision: 1 }, $push: { codeHistory: event } },
        { returnDocument: 'after' },
      );
      if (!updated) continue;
      await releaseVoucher(classroom._id, assignment.encryptedCode, 'available');
      revoked.push(updated);
    }
    if (!revoked.length) throw new HttpError(409, 'Those codes changed. Refresh the roster and try again.');
    const counts = {
      gmetrix: revoked.filter((item) => item.codeType === 'gmetrix').length,
      its: revoked.filter((item) => item.codeType === 'its').length,
    };
    const byStudent = new Map();
    for (const assignment of revoked) {
      const types = byStudent.get(assignment.studentEmail) || [];
      types.push(assignment.codeType);
      byStudent.set(assignment.studentEmail, types);
    }
    for (const [email, types] of byStudent) {
      const message = types.includes('gmetrix') && types.includes('its')
        ? 'Your practice and certification codes were removed.'
        : types.includes('its') ? 'A certification code was revoked.' : 'A practice code was revoked.';
      await notifyUserByEmail(email, {
        message, path: '/dashboard', kind: 'code', dedupeKey: `code-clear:${classroom._id}:${email}:${Date.now()}`,
      });
    }
    await writeAudit({
      actor: req.user._id, action: 'revoke-codes', targetType: 'class', targetId: classroom._id,
      reason: `Revoked ${counts.gmetrix} practice codes and ${counts.its} exam codes in ${classroom.section}. ${reason}`.slice(0, 500),
    });
    res.json({ revoked: counts.gmetrix + counts.its, practice: counts.gmetrix, exam: counts.its });
  });

  app.post('/api/classes/:id/transfer', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const source = await findAccessibleClass(req.params.id, req.user);
    const target = await findAccessibleClass(req.body?.targetClassId, req.user);
    requireActiveClass(source);
    requireActiveClass(target);
    const email = normalizeEmail(req.body?.email);
    if (!isUaEmail(email)) throw new HttpError(400, 'Enter a valid UA email address.');
    if (String(source._id) === String(target._id)) throw new HttpError(400, 'Choose a different class.');
    if (source.examType !== target.examType) throw new HttpError(409, 'Move the student to a class with the same certification.');
    const [enrolled, sourceAssignments, targetAssignments] = await Promise.all([
      Enrollment.exists({ classId: source._id, studentEmail: email }),
      Assignment.find({ classId: source._id, studentEmail: email }).select('codeType'),
      Assignment.find({ classId: target._id, studentEmail: email }).select('codeType').lean(),
    ]);
    if (!enrolled && sourceAssignments.length === 0) throw new HttpError(404, 'Student enrollment not found.');
    const taken = new Set(targetAssignments.map((item) => item.codeType));
    if (sourceAssignments.some((item) => taken.has(item.codeType))) {
      throw new HttpError(409, 'The destination class already has that code type for this student.');
    }
    if (sourceAssignments.length) {
      const moving = await Assignment.find({ classId: source._id, studentEmail: email }).select('_id').lean();
      await Assignment.updateMany({ classId: source._id, studentEmail: email }, { $set: { classId: target._id } });
      await Voucher.updateMany({ assignmentId: { $in: moving.map((item) => item._id) } }, { $set: { classId: target._id } });
    }
    await Enrollment.deleteOne({ classId: source._id, studentEmail: email });
    await ensureEnrollment(target._id, email);
    await writeAudit({
      actor: req.user._id, action: 'transfer-student', targetType: 'class', targetId: target._id,
      reason: `Moved ${email} from class ${source._id}.`,
    });
    await notifyUserByEmail(email, {
      message: `Your class enrollment moved to ${target.section}.`,
      path: '/dashboard', kind: 'transfer', dedupeKey: `transfer:${target._id}:${email}:${Date.now()}`,
    });
    res.json({ message: 'Student moved to the selected class.' });
  });

  app.get('/api/classes/:id/official-template', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    await findAccessibleClass(req.params.id, req.user);
    res.type('text/csv').attachment('go-certify-official-results.csv').send(OFFICIAL_TEMPLATE);
  });

  app.post('/api/classes/:id/official-results/preview', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const prepared = await prepareOfficial(req.user, req.params.id, req.body?.csv);
    res.json({ rows: prepared.rows });
  });

  app.post('/api/classes/:id/official-results', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const prepared = await prepareOfficial(req.user, req.params.id, req.body?.csv);
    let imported = 0;
    const rejected = [];
    for (const row of prepared.rows) {
      if (row.error) {
        rejected.push({ row: row.row, reason: row.error });
        continue;
      }
      const attemptDate = row.attemptDate ? new Date(`${row.attemptDate}T00:00:00.000Z`) : null;
      const updated = await Assignment.findOneAndUpdate(
        { _id: row.assignmentId },
        {
          $set: { officialResult: row.officialResult, ...(attemptDate ? { officialAttemptDate: attemptDate } : {}) },
          ...(!attemptDate ? { $unset: { officialAttemptDate: 1 } } : {}),
          $push: { officialHistory: { result: row.officialResult, actor: req.user._id, at: new Date(), ...(attemptDate ? { attemptDate } : {}) } },
        },
        { returnDocument: 'after' }
      );
      if (!updated) {
        rejected.push({ row: row.row, reason: 'The certification assignment changed. Preview the file again.' });
        continue;
      }
      imported += 1;
      await notifyUserByEmail(row.email, {
        message: 'An official certification result was recorded on your account. It is kept separate from your self-reported result.',
        path: `/dashboard?focus=${updated._id}`, kind: 'official', dedupeKey: `official:${updated._id}:${Date.now()}`,
      });
    }
    if (imported) {
      await writeAudit({
        actor: req.user._id, action: 'official-results', targetType: 'class', targetId: prepared.classroom._id,
        reason: `Recorded official results for ${imported} students.`,
      });
    }
    res.json({ imported, rejected });
  });

  app.delete('/api/classes/:id/enrollments', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    requireActiveClass(classroom);
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!isUaEmail(email)) throw new HttpError(400, 'Enter a valid UA email address.');
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 128) {
      throw new HttpError(400, 'Enter your password.');
    }
    const matches = req.user.passwordHash
      ? await verifyPassword(password, req.user.passwordHash)
      : await verifyPassword(password, dummyHash);
    if (!req.user.passwordHash) {
      throw new HttpError(403, 'Set a password in profile settings before removing a student.');
    }
    if (!matches) throw new HttpError(401, 'Incorrect password.');
    const existingCodes = await Assignment.find({ classId: classroom._id, studentEmail: email }).select('encryptedCode').lean();
    for (const assignment of existingCodes) await releaseVoucher(classroom._id, assignment.encryptedCode, 'available');
    const [removedCodes, deleted] = await Promise.all([
      Assignment.deleteMany({ classId: classroom._id, studentEmail: email }),
      Enrollment.findOneAndDelete({ classId: classroom._id, studentEmail: email }),
    ]);
    if (!deleted && removedCodes.deletedCount === 0) throw new HttpError(404, 'Student enrollment not found.');
    await writeAudit({
      actor: req.user._id, action: 'remove-student', targetType: 'class', targetId: classroom._id,
      reason: `Removed ${email} from class ${classroom.section}.`,
    });
    res.json({ message: 'Student removed from the class.' });
  });

  app.get('/api/assignments/unassigned', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const filter = { classId: null };
    if (req.user.role !== 'admin') filter.assignedBy = req.user._id;
    const assignments = await Assignment.find(filter).sort({ createdAt: 1 }).lean();
    res.json({ assignments: assignments.map((item) => ({
      id: item._id, studentEmail: item.studentEmail, examType: item.examType, codeType: item.codeType,
    })) });
  });

  app.patch('/api/assignments/:id/class', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Invalid assignment.');
    const classroom = await findAccessibleClass(req.body?.classId, req.user);
    requireActiveClass(classroom);
    const filter = { _id: req.params.id, classId: null, examType: classroom.examType };
    if (req.user.role !== 'admin') filter.assignedBy = req.user._id;
    try {
      const assignment = await Assignment.findOneAndUpdate(filter, { $set: { classId: classroom._id } });
      if (!assignment) throw new HttpError(404, 'Unassigned code not found or exam type does not match the class.');
      await ensureEnrollment(classroom._id, assignment.studentEmail);
      res.json({ message: 'Assignment added to class.' });
    } catch (error) {
      if (error.code === 11000) throw new HttpError(409, 'This student already has that code type in this class.');
      throw error;
    }
  });

  app.get('/api/assignments', requireUser, async (req, res) => {
    const assignments = await Assignment.find({ studentEmail: req.user.email, classId: { $exists: true, $ne: null }, codeStatus: { $ne: 'revoked' } })
      .sort({ createdAt: -1 }).lean();
    const exams = await Exam.find().select('name slug').lean();
    const names = new Map(exams.map((exam) => [exam.slug, exam.name]));
    const classes = await Classroom.find({ _id: { $in: assignments.map((item) => item.classId) } }).lean();
    const years = await yearNames(classes.map((item) => item.year));
    const classNames = new Map(classes.map((item) => [String(item._id), `${years.get(item.year) || item.year} - ${item.section}`]));
    const classScores = new Map(classes.map((item) => [String(item._id), presentScores(item)]));
    res.json({ assignments: assignments.map((item) => ({
      id: item._id,
      codeType: item.codeType,
      examType: item.examType,
      examName: names.get(item.examType) || item.examType,
      code: decryptCode(item.encryptedCode),
      className: classNames.get(String(item.classId)) || 'Class unavailable',
      ...(classScores.get(String(item.classId)) || { totalScore: null, passingScore: null }),
      result: item.result || null,
      score: Number.isInteger(item.score) ? item.score : null,
      attemptDate: item.attemptDate || null,
      reviewStatus: item.result ? item.reviewStatus || 'submitted' : null,
      resultHistory: (item.resultHistory || []).map((event) => ({
        result: event.result, score: Number.isInteger(event.score) ? event.score : null,
        status: event.status, at: event.at, attemptDate: event.attemptDate || null,
      })),
      attempts: (item.attempts || []).map((event) => ({
        result: event.result, score: Number.isInteger(event.score) ? event.score : null,
        reviewStatus: event.reviewStatus || null, attemptDate: event.attemptDate || null, closedAt: event.closedAt,
      })),
      practiceCompleted: item.practiceCompleted === true,
      officialResult: item.officialResult || null,
      officialAttemptDate: item.officialAttemptDate || null,
      assignedAt: item.createdAt,
    })) });
  });

  app.patch('/api/assignments/:id/practice', requireUser, async (req, res) => {
    if (!isId(req.params.id) || typeof req.body?.completed !== 'boolean') {
      throw new HttpError(400, 'Choose whether practice is complete.');
    }
    const update = req.body.completed
      ? { $set: { practiceCompleted: true, practiceCompletedAt: new Date() } }
      : { $set: { practiceCompleted: false }, $unset: { practiceCompletedAt: 1 } };
    const assignment = await Assignment.findOneAndUpdate(
      { _id: req.params.id, studentEmail: req.user.email, codeType: 'gmetrix', classId: { $exists: true, $ne: null }, codeStatus: { $ne: 'revoked' } },
      update, { returnDocument: 'after' }
    );
    if (!assignment) throw new HttpError(404, 'Practice assignment not found.');
    res.json({ practiceCompleted: assignment.practiceCompleted === true });
  });

  app.patch('/api/assignments/:id/result', requireUser, async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Invalid assignment.');
    const assignment = await Assignment.findOne({
      _id: req.params.id, studentEmail: req.user.email, codeType: 'its',
      classId: { $exists: true, $ne: null }, codeStatus: { $ne: 'revoked' },
    });
    if (!assignment) throw new HttpError(404, 'Certification assignment not found.');
    if (!Number.isInteger(req.body?.score)) throw new HttpError(400, 'Enter your exam score.');
    let attemptDate;
    if (req.body?.attemptDate !== undefined && req.body.attemptDate !== '') {
      if (typeof req.body.attemptDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(req.body.attemptDate)) {
        throw new HttpError(400, 'Enter a valid exam date.');
      }
      attemptDate = new Date(`${req.body.attemptDate}T00:00:00.000Z`);
      if (Number.isNaN(attemptDate.getTime()) || attemptDate.toISOString().slice(0, 10) !== req.body.attemptDate ||
        req.body.attemptDate > new Date(Date.now() + PHILIPPINE_UTC_OFFSET_MS).toISOString().slice(0, 10)) {
        throw new HttpError(400, 'Enter a valid exam date that is not in the future.');
      }
    }
    const classroom = await Classroom.findById(assignment.classId).select('totalScore passingScore');
    const rule = presentScores(classroom);
    if (rule.totalScore === null || rule.passingScore === null) {
      throw new HttpError(409, 'Your teacher has not set the passing score for this class yet.');
    }
    if (req.body.score < 0 || req.body.score > rule.totalScore) {
      throw new HttpError(400, `Enter a score from 0 through ${rule.totalScore}.`);
    }
    const result = req.body.score >= rule.passingScore ? 'passed' : 'failed';
    const saved = await Assignment.findOneAndUpdate(
      { _id: assignment._id, codeStatus: { $ne: 'revoked' } },
      {
        $set: { score: req.body.score, result, reviewStatus: 'submitted', ...(attemptDate ? { attemptDate } : {}) },
        ...(!attemptDate ? { $unset: { attemptDate: 1 } } : {}),
        $inc: { resultRevision: 1 },
        $push: { resultHistory: {
          result, score: req.body.score, status: 'submitted', actor: req.user._id, at: new Date(),
          ...(attemptDate ? { attemptDate } : {}),
        } },
      }, { returnDocument: 'after' }
    );
    if (!saved) throw new HttpError(404, 'Certification assignment not found.');
    await notifyClassStaff(saved.classId, {
      message: `A certification result from ${saved.studentEmail} needs review.`,
      path: `/manage/classes/${saved.classId}?student=${encodeURIComponent(saved.studentEmail)}`,
      kind: 'review', dedupeKey: `review:${saved._id}:${saved.resultRevision || 0}`,
    }, req.user._id);
    res.json({
      result: saved.result, score: saved.score, reviewStatus: saved.reviewStatus, attemptDate: saved.attemptDate || null,
      resultHistory: saved.resultHistory.map((event) => ({
        result: event.result, score: Number.isInteger(event.score) ? event.score : null,
        status: event.status, at: event.at, attemptDate: event.attemptDate || null,
      })),
    });
  });

  app.post('/api/assignments/:id/code', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const { action, reason, code } = req.body || {};
    if (!isId(req.params.id) || !['replace', 'revoke'].includes(action) ||
      typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 500) {
      throw new HttpError(400, 'Choose an action and provide a reason of 3 to 500 characters.');
    }
    if (action === 'replace' && code !== undefined && code !== '' &&
      (typeof code !== 'string' || code.trim().length > 512 || /[\r\n]/.test(code))) {
      throw new HttpError(400, 'Enter a replacement code of 1 to 512 characters on one line.');
    }
    const assignment = await Assignment.findById(req.params.id);
    if (!assignment || !assignment.classId) throw new HttpError(404, 'Assignment not found.');
    const classroom = await findAccessibleClass(String(assignment.classId), req.user);
    requireActiveClass(classroom);
    if (action === 'revoke' && assignment.codeStatus === 'revoked') throw new HttpError(409, 'This code is already revoked.');
    let replacementVoucher = null;
    if (action === 'replace' && assignment.codeType === 'its' && await Voucher.exists({})) {
      const typed = typeof code === 'string' ? code.trim() : '';
      const digest = typed ? codeDigest(typed) : '';
      replacementVoucher = digest
        ? await Voucher.findOneAndUpdate(
          { classId: assignment.classId, status: 'held', codeHash: digest, expiresAt: { $gte: todayInPhilippines() } },
          { $set: { status: 'assigned' } },
          { returnDocument: 'after' },
        )
        : await claimHeldVoucher(assignment.classId);
      if (!replacementVoucher && digest && await Voucher.exists({
        classId: assignment.classId, status: 'held', codeHash: digest, expiresAt: { $lt: todayInPhilippines() },
      })) {
        throw new HttpError(409, 'This exam voucher has expired.');
      }
      if (!replacementVoucher) throw new HttpError(409, 'Choose a reserved exam voucher for this class.');
    }
    const event = {
      action: action === 'replace' ? 'replaced' : 'revoked',
      reason: reason.trim(), actor: req.user._id, at: new Date(),
      ...(assignment.result ? {
        previousResult: assignment.result,
        previousReviewStatus: assignment.reviewStatus || 'submitted',
        ...(assignment.attemptDate ? { previousAttemptDate: assignment.attemptDate } : {}),
      } : {}),
    };
    const update = {
      $set: { codeStatus: action === 'replace' ? 'active' : 'revoked' },
      $inc: { resultRevision: 1 },
      $push: { codeHistory: event },
    };
    if (action === 'replace' && !replacementVoucher && (typeof code !== 'string' || !code.trim())) {
      throw new HttpError(400, 'Enter a replacement code of 1 to 512 characters on one line.');
    }
    if (action === 'replace') {
      update.$set.encryptedCode = replacementVoucher ? replacementVoucher.encryptedCode : encryptCode(code.trim());
      update.$unset = { result: 1, score: 1, reviewStatus: 1, attemptDate: 1 };
      if (assignment.codeType === 'its' && assignment.result) {
        update.$push.attempts = {
          result: assignment.result,
          reviewStatus: assignment.reviewStatus || 'submitted',
          closedAt: new Date(),
          closeReason: 'code_replaced',
          ...(Number.isInteger(assignment.score) ? { score: assignment.score } : {}),
          ...(assignment.attemptDate ? { attemptDate: assignment.attemptDate } : {}),
        };
      }
    }
    const updated = await Assignment.findOneAndUpdate(
      {
        _id: assignment._id,
        ...(assignment.resultRevision
          ? { resultRevision: assignment.resultRevision }
          : { $or: [{ resultRevision: 0 }, { resultRevision: { $exists: false } }] }),
      },
      update,
      { returnDocument: 'after' }
    );
    if (!updated) {
      if (replacementVoucher) await Voucher.updateOne({ _id: replacementVoucher._id }, { $set: { status: 'held' }, $unset: { assignmentId: 1 } });
      throw new HttpError(409, 'The assignment changed. Refresh the roster and try again.');
    }
    if (action === 'revoke') await releaseVoucher(assignment.classId, assignment.encryptedCode, 'available');
    if (action === 'replace') {
      await releaseVoucher(assignment.classId, assignment.encryptedCode, 'available');
      if (replacementVoucher) await Voucher.updateOne({ _id: replacementVoucher._id }, { $set: { assignmentId: updated._id } });
    }
    await notifyUserByEmail(assignment.studentEmail, {
      message: action === 'replace'
        ? `Your ${assignment.codeType === 'its' ? 'certification' : 'practice'} code was updated.`
        : `A ${assignment.codeType === 'its' ? 'certification' : 'practice'} code was revoked.`,
      path: '/dashboard', kind: 'code', dedupeKey: `code-change:${assignment._id}:${Date.now()}`,
    });
    res.json({
      message: action === 'replace'
        ? 'Code replaced. The earlier attempt stays on record, and the current result was cleared for the new code.'
        : 'Code revoked.',
    });
  });

  app.get('/api/assignments/:id/history', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Invalid assignment.');
    const assignment = await Assignment.findById(req.params.id).select('classId codeHistory resultHistory attempts').lean();
    if (!assignment || !assignment.classId) throw new HttpError(404, 'Assignment not found.');
    await findAccessibleClass(String(assignment.classId), req.user);
    const events = [
      ...(assignment.codeHistory || []).map((item) => ({
        type: item.action, reason: item.reason, at: item.at, actor: item.actor,
        previousResult: item.previousResult || null, previousReviewStatus: item.previousReviewStatus || null,
        previousAttemptDate: item.previousAttemptDate || null,
      })),
      ...(assignment.resultHistory || []).map((item) => ({
        type: item.status, result: item.result, score: Number.isInteger(item.score) ? item.score : null,
        at: item.at, actor: item.actor, attemptDate: item.attemptDate || null,
      })),
      ...(assignment.attempts || []).map((item) => ({
        type: 'attempt', result: item.result, score: Number.isInteger(item.score) ? item.score : null,
        at: item.closedAt, actor: null,
        attemptDate: item.attemptDate || null, reason: 'Earlier attempt kept when the code was replaced',
      })),
    ];
    const actors = await User.find({ _id: { $in: events.map((item) => item.actor) } }).select('email').lean();
    const emails = new Map(actors.map((actor) => [String(actor._id), actor.email]));
    events.sort((a, b) => new Date(b.at) - new Date(a.at));
    res.json({ events: events.map((item) => ({
      ...item, actor: item.actor ? (emails.get(String(item.actor)) || 'Account unavailable') : 'Earlier attempt',
    })) });
  });

  app.post('/api/assignments/:id/review', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    if (!isId(req.params.id) || !['verified', 'needs_correction'].includes(req.body?.decision)) {
      throw new HttpError(400, 'Choose a valid review decision.');
    }
    const assignment = await Assignment.findById(req.params.id);
    if (!assignment || assignment.codeType !== 'its' || !assignment.classId || !assignment.result) {
      throw new HttpError(404, 'Reported certification result not found.');
    }
    await findAccessibleClass(String(assignment.classId), req.user);
    if (assignment.studentEmail === req.user.email) throw new HttpError(403, 'You cannot review your own result.');
    if (assignment.reviewStatus && assignment.reviewStatus !== 'submitted') {
      throw new HttpError(409, 'This result has already been reviewed.');
    }
    const updated = await Assignment.findOneAndUpdate(
      {
        _id: assignment._id,
        ...(assignment.resultRevision
          ? { resultRevision: assignment.resultRevision }
          : { $or: [{ resultRevision: 0 }, { resultRevision: { $exists: false } }] }),
      },
      {
        $set: { reviewStatus: req.body.decision },
        $inc: { resultRevision: 1 },
        $push: { resultHistory: {
          result: assignment.result, status: req.body.decision, actor: req.user._id, at: new Date(),
          ...(Number.isInteger(assignment.score) ? { score: assignment.score } : {}),
        } },
      }, { returnDocument: 'after' }
    );
    if (!updated) throw new HttpError(409, 'The result changed. Refresh the roster and review it again.');
    await notifyUserByEmail(assignment.studentEmail, {
      message: req.body.decision === 'verified'
        ? 'Your teacher verified your certification result.'
        : 'Your teacher asked you to correct your certification result.',
      path: `/dashboard?focus=${assignment._id}`, kind: 'review', dedupeKey: `review-decision:${assignment._id}:${updated.resultRevision || 0}`,
    });
    res.json({ reviewStatus: updated.reviewStatus });
  });

  app.post('/api/assignments/:id/official', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    if (!isId(req.params.id) || !['passed', 'failed'].includes(req.body?.result)) {
      throw new HttpError(400, 'Choose passed or failed.');
    }
    const assignment = await Assignment.findById(req.params.id);
    if (!assignment || assignment.codeType !== 'its' || !assignment.classId) {
      throw new HttpError(404, 'Certification assignment not found.');
    }
    if (assignment.codeStatus === 'revoked') throw new HttpError(409, 'This exam code is revoked.');
    const classroom = await findAccessibleClass(String(assignment.classId), req.user);
    requireActiveClass(classroom);
    if (assignment.studentEmail === req.user.email) throw new HttpError(403, 'You cannot tag your own result.');
    if (assignment.officialResult === req.body.result) {
      throw new HttpError(409, 'This student is already tagged with that result.');
    }
    const updated = await Assignment.findOneAndUpdate(
      { _id: assignment._id, codeStatus: { $ne: 'revoked' } },
      {
        $set: { officialResult: req.body.result },
        $push: { officialHistory: { result: req.body.result, actor: req.user._id, at: new Date() } },
      },
      { returnDocument: 'after' }
    );
    if (!updated) throw new HttpError(404, 'Certification assignment not found.');
    await writeAudit({
      actor: req.user._id, action: 'tag-result', targetType: 'assignment', targetId: assignment._id,
      reason: `Tagged ${assignment.studentEmail} as ${req.body.result} in ${classroom.section}.`,
    });
    await notifyUserByEmail(assignment.studentEmail, {
      message: 'An official certification result was recorded on your account. It is kept separate from your self-reported result.',
      path: `/dashboard?focus=${updated._id}`, kind: 'official', dedupeKey: `official:${updated._id}:${Date.now()}`,
    });
    res.json({ officialResult: updated.officialResult });
  });

  app.post('/api/assignments/:id/score', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Invalid assignment.');
    const assignment = await Assignment.findById(req.params.id);
    if (!assignment || assignment.codeType !== 'its' || !assignment.classId) {
      throw new HttpError(404, 'Certification assignment not found.');
    }
    if (assignment.codeStatus === 'revoked') throw new HttpError(409, 'This exam code is revoked.');
    const classroom = await findAccessibleClass(String(assignment.classId), req.user);
    requireActiveClass(classroom);
    if (assignment.studentEmail === req.user.email) throw new HttpError(403, 'You cannot record your own score.');
    const rule = presentScores(classroom);
    if (rule.totalScore === null || rule.passingScore === null) {
      throw new HttpError(409, 'Set the total score and passing score for this class before recording a score.');
    }
    const score = req.body?.score;
    if (!Number.isInteger(score) || score < 0 || score > rule.totalScore) {
      throw new HttpError(400, `Enter a score from 0 through ${rule.totalScore}.`);
    }
    if (assignment.score === score) throw new HttpError(409, 'This score is already recorded.');
    const result = score >= rule.passingScore ? 'passed' : 'failed';
    const updated = await Assignment.findOneAndUpdate(
      {
        _id: assignment._id,
        codeStatus: { $ne: 'revoked' },
        ...(assignment.resultRevision
          ? { resultRevision: assignment.resultRevision }
          : { $or: [{ resultRevision: 0 }, { resultRevision: { $exists: false } }] }),
      },
      {
        $set: { score, result, reviewStatus: 'verified' },
        $inc: { resultRevision: 1 },
        $push: { resultHistory: {
          result, score, status: 'verified', actor: req.user._id, at: new Date(),
          ...(assignment.attemptDate ? { attemptDate: assignment.attemptDate } : {}),
        } },
      },
      { returnDocument: 'after' }
    );
    if (!updated) throw new HttpError(409, 'The result changed. Refresh and try again.');
    await writeAudit({
      actor: req.user._id, action: 'record-score', targetType: 'assignment', targetId: assignment._id,
      reason: `Recorded a score of ${score} for ${assignment.studentEmail} in ${classroom.section}.`,
    });
    await notifyUserByEmail(assignment.studentEmail, {
      message: `Your teacher recorded an exam score of ${score}. Passed or Failed follows the class passing score.`,
      path: `/dashboard?focus=${updated._id}`, kind: 'review', dedupeKey: `staff-score:${updated._id}:${updated.resultRevision || 0}`,
    });
    res.json({ score: updated.score, result: updated.result, reviewStatus: updated.reviewStatus });
  });

  app.get('/api/notifications', requireUser, async (req, res) => {
    if (req.user.role !== 'student') {
      const classes = await Classroom.find(accessibleClassFilter(req.user)).select('_id').lean();
      const pending = await Assignment.find({
        classId: { $in: classes.map((item) => item._id) }, codeType: 'its',
        result: { $in: ['passed', 'failed'] },
        $or: [{ reviewStatus: 'submitted' }, { reviewStatus: { $exists: false } }],
      }).select('studentEmail classId resultRevision').sort({ updatedAt: -1 }).limit(30).lean();
      await Promise.all(pending.map((assignment) => notifyUser(req.user._id, {
        message: `A certification result from ${assignment.studentEmail} needs review.`,
        path: `/manage/classes/${assignment.classId}?student=${encodeURIComponent(assignment.studentEmail)}`,
        kind: 'review', dedupeKey: `review:${assignment._id}:${assignment.resultRevision || 0}`,
      })));
      if (req.user.role === 'admin') {
        const applications = await User.find({ role: 'student', teacherApplication: 'pending' }).select('email').limit(30).lean();
        await Promise.all(applications.map((application) => notifyUser(req.user._id, {
          message: `A teacher application from ${application.email} needs review.`,
          path: '/admin/applications', kind: 'application', dedupeKey: `application:${application._id}`,
        })));
      }
    }
    const [notifications, unread] = await Promise.all([
      Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(50).lean(),
      Notification.countDocuments({ userId: req.user._id, readAt: null }),
    ]);
    res.json({
      unread,
      notifications: notifications.map((item) => ({
        id: item._id, message: item.message, path: item.path, at: item.createdAt, read: Boolean(item.readAt),
      })),
    });
  });

  app.post('/api/notifications/read', requireUser, async (req, res) => {
    if (req.body?.all === true) {
      await Notification.updateMany({ userId: req.user._id, readAt: null }, { $set: { readAt: new Date() } });
    } else if (Array.isArray(req.body?.ids) && req.body.ids.length > 0 && req.body.ids.length <= 50 && req.body.ids.every(isId)) {
      await Notification.updateMany({ userId: req.user._id, _id: { $in: req.body.ids } }, { $set: { readAt: new Date() } });
    } else throw new HttpError(400, 'Choose updates to mark as read.');
    res.json({ message: 'Updates marked as read.' });
  });

  app.get('/api/workspace/summary', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classes = await Classroom.find({ ...accessibleClassFilter(req.user), archived: { $ne: true } }).select('_id section').lean();
    const classIds = classes.map((item) => item._id);
    const reviewFilter = {
      classId: { $in: classIds }, codeType: 'its', result: { $in: ['passed', 'failed'] },
      $or: [{ reviewStatus: 'submitted' }, { reviewStatus: { $exists: false } }],
    };
    const [pendingReviews, pendingItems, enrollments, examCodes] = await Promise.all([
      Assignment.countDocuments(reviewFilter),
      Assignment.find(reviewFilter).select('studentEmail classId').sort({ updatedAt: -1 }).limit(6).lean(),
      Enrollment.find({ classId: { $in: classIds } }).select('classId studentEmail').lean(),
      Assignment.find({ classId: { $in: classIds }, codeType: 'its' }).select('classId studentEmail').lean(),
    ]);
    const assigned = new Set(examCodes.map((item) => `${item.classId}|${item.studentEmail}`));
    const missing = enrollments.filter((item) => !assigned.has(`${item.classId}|${item.studentEmail}`));
    const items = [
      ...pendingItems.map((item) => ({
        id: `review-${item._id}`,
        message: `Review a result from ${item.studentEmail}.`,
        path: `/manage/classes/${item.classId}?student=${encodeURIComponent(item.studentEmail)}`,
      })),
      ...missing.slice(0, 6).map((item) => ({
        id: `missing-${item.classId}-${item.studentEmail}`,
        message: `${item.studentEmail} has no exam code.`,
        path: `/manage/classes/${item.classId}/import`,
      })),
    ];
    let pendingApplications;
    if (req.user.role === 'admin') {
      pendingApplications = await User.countDocuments({ role: 'student', teacherApplication: 'pending' });
      if (pendingApplications) {
        items.unshift({ id: 'applications', message: `${pendingApplications} teacher application${pendingApplications === 1 ? '' : 's'} waiting.`, path: '/admin/applications' });
      }
    }
    res.json({ pendingReviews, missingExamCodes: missing.length, pendingApplications, items: items.slice(0, 8) });
  });

  app.get('/api/reports', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const filter = accessibleClassFilter(req.user);
    const classes = await Classroom.find(filter).sort({ createdAt: -1 }).lean();
    const years = await yearNames(classes.map((item) => item.year));
    const allAssignments = await Assignment.find({ classId: { $in: classes.map((item) => item._id) } })
      .sort({ studentEmail: 1 }).lean();
    const assignments = allAssignments.filter((item) => item.codeType === 'its');
    const enrollments = await Enrollment.find({ classId: { $in: classes.map((item) => item._id) } }).lean();
    const users = await User.find({
      $or: [{ email: { $in: assignments.map((item) => item.studentEmail) } },
        { _id: { $in: classes.map((item) => item.createdBy) } }],
    }).lean();
    const byEmail = new Map(users.map((user) => [user.email, user]));
    const byId = new Map(users.map((user) => [String(user._id), user]));
    const byClass = new Map();
    const enrolledByClass = new Map();
    for (const item of [...allAssignments, ...enrollments]) {
      const id = String(item.classId);
      if (!enrolledByClass.has(id)) enrolledByClass.set(id, new Set());
      enrolledByClass.get(id).add(item.studentEmail);
    }
    for (const assignment of assignments) {
      const id = String(assignment.classId);
      if (!byClass.has(id)) byClass.set(id, []);
      byClass.get(id).push(assignment);
    }
    const reports = classes.map((classroom) => {
      const students = (byClass.get(String(classroom._id)) || []).map((item) => {
        const student = byEmail.get(item.studentEmail);
        return {
          id: item._id,
          email: item.studentEmail,
          firstName: shownName(student?.encryptedFirstName ? decryptCode(student.encryptedFirstName) : ''),
          lastName: shownName(student?.encryptedLastName ? decryptCode(student.encryptedLastName) : ''),
          result: item.result || null,
          score: Number.isInteger(item.score) ? item.score : null,
          reviewStatus: item.result ? item.reviewStatus || 'submitted' : null,
          codeStatus: item.codeStatus || 'active',
          attemptDate: item.attemptDate || null,
          officialResult: item.officialResult || null,
          officialAttemptDate: item.officialAttemptDate || null,
        };
      });
      const classId = String(classroom._id);
      const enrolledEmails = enrolledByClass.get(classId) || new Set();
      const examEmails = new Set(students.map((student) => student.email));
      const practice = allAssignments.filter((item) => String(item.classId) === classId && item.codeType === 'gmetrix');
      return {
        id: classroom._id, year: years.get(classroom.year) || classroom.year, yearKey: classroom.year,
        section: classroom.section, examType: classroom.examType, ...presentScores(classroom),
        archived: classroom.archived === true,
        teacherEmail: byId.get(String(classroom.createdBy))?.email || '',
        enrolled: enrolledEmails.size,
        enrolledWithoutExam: [...enrolledEmails].filter((email) => !examEmails.has(email)).length,
        practiceAssigned: practice.length,
        practiceCompleted: practice.filter((item) => item.practiceCompleted === true).length,
        officialPassed: students.filter((student) => student.officialResult === 'passed').length,
        officialFailed: students.filter((student) => student.officialResult === 'failed').length,
        total: students.length,
        passed: students.filter((student) => student.result === 'passed').length,
        failed: students.filter((student) => student.result === 'failed').length,
        unreported: students.filter((student) => !student.result).length,
        students,
      };
    });
    const facets = {
      years: [...new Set(reports.map((item) => item.year))].sort(),
      exams: [...new Set(reports.map((item) => item.examType))].sort(),
      teachers: [...new Set(reports.map((item) => item.teacherEmail).filter(Boolean))].sort(),
      classes: reports.map((item) => ({ id: item.id, label: `${item.year} - ${item.section} / ${item.examType}` })),
    };
    const year = typeof req.query.year === 'string' ? req.query.year : '';
    const exam = typeof req.query.exam === 'string' ? req.query.exam : '';
    const teacher = typeof req.query.teacher === 'string' ? req.query.teacher : '';
    const classId = typeof req.query.classId === 'string' ? req.query.classId : '';
    const result = typeof req.query.result === 'string' ? req.query.result : '';
    if ([year, exam, teacher, classId, result].some((value) => value.length > 120) ||
      (result && !['passed', 'failed', 'unreported'].includes(result)) ||
      (classId && !isId(classId))) {
      throw new HttpError(400, 'Enter valid report filters.');
    }
    let visible = reports.filter((item) =>
      (!year || item.year === year) && (!exam || item.examType === exam) &&
      (!teacher || item.teacherEmail === teacher) && (!classId || String(item.id) === classId));
    if (result) {
      visible = visible.map((item) => {
        const students = item.students.filter((student) => (student.result || 'unreported') === result);
        return {
          ...item, students, total: students.length,
          passed: students.filter((student) => student.result === 'passed').length,
          failed: students.filter((student) => student.result === 'failed').length,
          unreported: students.filter((student) => !student.result).length,
        };
      });
    }
    res.json({ reports: visible, facets });
  });

  app.get('/api/import/template', requireUser, requireRole('teacher', 'admin'), (req, res) => {
    res.type('text/csv').attachment('go-certify-template.csv').send(CSV_TEMPLATE);
  });

  app.get('/api/import/history', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classes = await Classroom.find(accessibleClassFilter(req.user)).select('_id year section').lean();
    const batches = await ImportBatch.find({ classId: { $in: classes.map((item) => item._id) } })
      .sort({ createdAt: -1 }).limit(100).lean();
    const users = await User.find({ _id: { $in: batches.map((item) => item.actor) } }).select('email').lean();
    const owners = new Map(users.map((item) => [String(item._id), item.email]));
    const years = await yearNames(classes.map((item) => item.year));
    const names = new Map(classes.map((item) => [String(item._id), `${years.get(item.year) || item.year} - ${item.section}`]));
    res.json({ batches: batches.map((item) => ({
      id: item._id, className: names.get(String(item.classId)), actor: owners.get(String(item.actor)) || 'Account unavailable',
      imported: item.imported, rejected: item.rejected, createdAt: item.createdAt,
    })) });
  });

  app.post('/api/import/preview', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const { classroom, rows } = await prepareImport(req.user, req.body?.classId, req.body?.csv);
    const existing = await Assignment.find({
      classId: classroom._id, studentEmail: { $in: rows.map((row) => row.studentEmail) },
    }).select('studentEmail codeType').lean();
    const assigned = new Set(existing.map((item) => `${item.studentEmail}|${item.codeType}`));
    res.json({ rows: rows.map((row) => ({
      row: row.line,
      email: row.studentEmail,
      codeType: row.codeType,
      error: row.error || (assigned.has(`${row.studentEmail}|${row.codeType}`)
        ? 'An assignment already exists for this student and code type in this class.' : ''),
    })) });
  });

  app.post('/api/import', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const { classroom, rows } = await prepareImport(req.user, req.body?.classId, req.body?.csv);
    let imported = 0;
    const rejected = [];
    for (let offset = 0; offset < rows.length; offset += 25) {
      const outcomes = await Promise.all(rows.slice(offset, offset + 25).map(async (row) => {
        if (row.error) return { row: row.line, reason: row.error };
        try {
          let encrypted = encryptCode(row.code);
          let voucher = null;
          if (row.codeType === 'its' && await Voucher.exists({})) {
            voucher = await Voucher.findOneAndUpdate(
              { classId: classroom._id, status: 'held', codeHash: codeDigest(row.code), expiresAt: { $gte: todayInPhilippines() } },
              { $set: { status: 'assigned' } },
              { returnDocument: 'after' },
            );
            if (!voucher) {
              const expired = await Voucher.exists({
                classId: classroom._id, status: 'held', codeHash: codeDigest(row.code), expiresAt: { $lt: todayInPhilippines() },
              });
              return { row: row.line, reason: expired ? 'This exam voucher has expired.' : 'This exam code is not reserved for this class.' };
            }
            encrypted = voucher.encryptedCode;
          }
          const created = await Assignment.create({
            studentEmail: row.studentEmail,
            codeType: row.codeType,
            examType: row.examType,
            encryptedCode: encrypted,
            assignedBy: req.user._id,
            classId: classroom._id,
          });
          if (voucher) await Voucher.updateOne({ _id: voucher._id }, { $set: { assignmentId: created._id } });
          await ensureEnrollment(classroom._id, row.studentEmail);
          await notifyUserByEmail(row.studentEmail, {
            message: `A ${row.codeType === 'its' ? 'certification' : 'practice'} code is available.`,
            path: `/dashboard?focus=${created._id}`, kind: 'code', dedupeKey: `code:${created._id}`,
          });
          return null;
        } catch (error) {
          if (row.codeType === 'its') {
            await Voucher.updateOne(
              { classId: classroom._id, codeHash: codeDigest(row.code), status: 'assigned', assignmentId: { $exists: false } },
              { $set: { status: 'held' } },
            );
          }
          if (error.code === 11000) {
            await ensureEnrollment(classroom._id, row.studentEmail);
            return { row: row.line, reason: 'An assignment already exists for this student and code type in this class.' };
          }
          console.error('GO CERTIFY import database error:', error.name, error.code || '');
          return { row: row.line, reason: 'Could not confirm this row was saved. Retry the file; existing assignments will be reported as duplicates.' };
        }
      }));
      for (const outcome of outcomes) {
        if (outcome) rejected.push(outcome);
        else imported += 1;
      }
    }
    await ImportBatch.create({ classId: classroom._id, actor: req.user._id, imported, rejected });
    res.json({ imported, rejected });
  });

  app.get('/api/vouchers/template', requireUser, requireRole('admin'), (req, res) => {
    res.type('text/csv').attachment('go-certify-voucher-template.csv').send(VOUCHER_TEMPLATE);
  });

  app.post('/api/vouchers/compare', requireUser, requireRole('admin'), async (req, res) => {
    const codes = parseCertiportCsv(req.body?.csv);
    const result = await compareCertiportCodes(codes);
    await writeAudit({
      actor: req.user._id, action: 'compare-vouchers', targetType: 'voucher', targetId: 'certiport',
      reason: `Compared ${result.uploaded} Certiport vouchers. ${result.unused} have a blank Assigned To but are given to a student here.`,
    });
    res.json(result);
  });

  app.post('/api/vouchers/return', requireUser, requireRole('admin'), async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    if (!ids.length || ids.length > 500 || ids.some((id) => !isId(id)) || Object.keys(req.body || {}).some((key) => !['ids', 'password'].includes(key))) {
      throw new HttpError(400, 'Choose the unused vouchers to return.');
    }
    await confirmActorPassword(req.user, req.body?.password, 'Set a password in profile settings before returning vouchers to the pool.');
    const vouchers = await Voucher.find({ _id: { $in: ids }, status: 'assigned' });
    if (!vouchers.length) throw new HttpError(409, 'Those vouchers are no longer given to a student.');
    const returnedEmails = [];
    let returned = 0;
    for (const voucher of vouchers) {
      const assignment = voucher.assignmentId
        ? await Assignment.findOne({ _id: voucher.assignmentId, codeStatus: { $ne: 'revoked' } })
        : null;
      if (assignment) {
        const event = {
          action: 'revoked',
          reason: 'Returned to the voucher pool after Certiport showed the code was not used.',
          actor: req.user._id,
          at: new Date(),
          ...(assignment.result ? {
            previousResult: assignment.result,
            previousReviewStatus: assignment.reviewStatus || 'submitted',
            ...(assignment.attemptDate ? { previousAttemptDate: assignment.attemptDate } : {}),
          } : {}),
        };
        const updated = await Assignment.findOneAndUpdate(
          { _id: assignment._id, codeStatus: { $ne: 'revoked' } },
          { $set: { codeStatus: 'revoked' }, $inc: { resultRevision: 1 }, $push: { codeHistory: event } },
          { returnDocument: 'after' },
        );
        if (!updated) continue;
        returnedEmails.push(assignment.studentEmail);
      }
      const freed = await Voucher.updateOne(
        { _id: voucher._id, status: 'assigned' },
        { $set: { status: 'available' }, $unset: { classId: 1, assignmentId: 1 } },
      );
      if (freed.modifiedCount) returned += 1;
    }
    if (!returned) throw new HttpError(409, 'Those vouchers changed. Compare the list again.');
    for (const email of [...new Set(returnedEmails)]) {
      await notifyUserByEmail(email, {
        message: 'Your exam code was returned because it was not used. Ask your teacher if you still need one.',
        path: '/dashboard', kind: 'code', dedupeKey: `voucher-return:${email}:${Date.now()}`,
      });
    }
    await writeAudit({
      actor: req.user._id, action: 'return-vouchers', targetType: 'voucher', targetId: 'certiport',
      reason: `Returned ${returned} unused exam vouchers to the shared pool after a Certiport comparison.`,
    });
    res.json({ returned });
  });

  app.get('/api/vouchers', requireUser, requireRole('admin'), async (req, res) => {
    const today = todayInPhilippines();
    const [available, held, assigned, expired, next] = await Promise.all([
      Voucher.countDocuments({ status: 'available', expiresAt: { $gte: today } }),
      Voucher.countDocuments({ status: 'held', expiresAt: { $gte: today } }),
      Voucher.countDocuments({ status: 'assigned' }),
      Voucher.countDocuments({ status: { $in: ['available', 'held'] }, expiresAt: { $lt: today } }),
      Voucher.findOne({ status: 'available', expiresAt: { $gte: today } }).sort({ expiresAt: 1, createdAt: 1 }).select('expiresAt'),
    ]);
    res.json({
      available, held, assigned, expired,
      soonest: next ? next.expiresAt.toISOString().slice(0, 10) : null,
    });
  });

  app.get('/api/voucher-sets', requireUser, requireRole('admin'), async (req, res) => {
    await attachMissingVoucherSets(req.user._id);
    res.json({ sets: await listVoucherSets() });
  });

  app.get('/api/voucher-sets/:id', requireUser, requireRole('admin'), async (req, res) => {
    const filter = voucherSetQuery(req.params.id);
    const byDate = String(req.params.id).startsWith('date:');
    const [set, vouchers] = await Promise.all([
      byDate || req.params.id === 'unassigned' ? null : VoucherSet.findById(req.params.id).lean(),
      Voucher.find(filter).sort({ createdAt: 1 }).lean(),
    ]);
    if (!byDate && req.params.id !== 'unassigned' && !set) throw new HttpError(404, 'Voucher set not found.');
    if ((byDate || req.params.id === 'unassigned') && !vouchers.length) throw new HttpError(404, 'Voucher set not found.');
    const presented = await presentVouchers(vouchers);
    res.json({
      set: byDate
        ? { id: req.params.id, name: req.params.id.slice(5), expiresOn: req.params.id.slice(5) }
        : req.params.id === 'unassigned'
          ? { id: 'unassigned', name: 'Earlier uploads' }
          : { id: set._id, name: `Set ${set.number}`, expiresOn: set.expiresAt.toISOString().slice(0, 10) },
      vouchers: presented,
    });
  });

  app.patch('/api/voucher-sets/:id', requireUser, requireRole('admin'), async (req, res) => {
    const expiresAt = calendarDate(req.body?.expiresOn);
    if (!expiresAt) throw new HttpError(400, 'Enter a valid expiration date.');
    const byDate = String(req.params.id).startsWith('date:');
    const filter = voucherSetQuery(req.params.id);
    if (byDate || req.params.id === 'unassigned') {
      if (!await Voucher.exists(filter)) throw new HttpError(404, 'Voucher set not found.');
    } else {
      const set = await VoucherSet.findByIdAndUpdate(req.params.id, { $set: { expiresAt } }, { returnDocument: 'after' });
      if (!set) throw new HttpError(404, 'Voucher set not found.');
    }
    const previousDate = byDate ? calendarDate(req.params.id.slice(5)) : null;
    await Voucher.updateMany(filter, { $set: { expiresAt } });
    if (previousDate) await VoucherSet.updateMany({ expiresAt: previousDate }, { $set: { expiresAt } });
    await writeAudit({
      actor: req.user._id, action: 'update-voucher-set', targetType: 'voucher-set', targetId: req.params.id,
      reason: `Changed a voucher set expiration to ${req.body.expiresOn}.`,
    });
    res.json({ expiresOn: req.body.expiresOn });
  });

  app.delete('/api/voucher-sets/:id', requireUser, requireRole('admin'), async (req, res) => {
    await confirmActorPassword(req.user, req.body?.password, 'Set a password in profile settings before deleting a voucher set.');
    const byDate = String(req.params.id).startsWith('date:');
    const filter = voucherSetQuery(req.params.id);
    if (await Voucher.exists({ ...filter, status: { $in: ['held', 'assigned'] } })) {
      throw new HttpError(409, 'This set still has vouchers reserved for a class or given to a student.');
    }
    const matched = await Voucher.find(filter).select('setId').lean();
    if (!matched.length) {
      if (byDate || req.params.id === 'unassigned' || !isId(req.params.id)) throw new HttpError(404, 'Voucher set not found.');
      const set = await VoucherSet.findByIdAndDelete(req.params.id);
      if (!set) throw new HttpError(404, 'Voucher set not found.');
      await writeAudit({
        actor: req.user._id, action: 'delete-voucher-set', targetType: 'voucher-set', targetId: req.params.id,
        reason: 'Deleted an empty voucher set.',
      });
      return res.json({ deleted: 0 });
    }
    const removed = await Voucher.deleteMany(filter);
    const setIds = [...new Set(matched.map((item) => item.setId).filter(Boolean).map(String))];
    for (const setId of setIds) {
      if (!await Voucher.exists({ setId })) await VoucherSet.findByIdAndDelete(setId);
    }
    if (!byDate && req.params.id !== 'unassigned') await VoucherSet.findByIdAndDelete(req.params.id);
    await writeAudit({
      actor: req.user._id, action: 'delete-voucher-set', targetType: 'voucher-set', targetId: req.params.id,
      reason: `Deleted a voucher set and ${removed.deletedCount} unused vouchers.`,
    });
    res.json({ deleted: removed.deletedCount });
  });

  app.delete('/api/vouchers/:id', requireUser, requireRole('admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Choose a voucher.');
    await confirmActorPassword(req.user, req.body?.password, 'Set a password in profile settings before deleting a voucher.');
    const voucher = await Voucher.findById(req.params.id);
    if (!voucher) throw new HttpError(404, 'Voucher not found.');
    if (voucher.status !== 'available') throw new HttpError(409, 'A reserved or assigned voucher cannot be deleted.');
    await voucher.deleteOne();
    if (voucher.setId && !await Voucher.exists({ setId: voucher.setId })) await VoucherSet.findByIdAndDelete(voucher.setId);
    await writeAudit({
      actor: req.user._id, action: 'delete-voucher', targetType: 'voucher', targetId: voucher._id,
      reason: 'Deleted one unused exam voucher.',
    });
    res.json({ message: 'Voucher deleted.' });
  });

  app.post('/api/vouchers/:id/assign', requireUser, requireRole('admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Choose a voucher.');
    const email = normalizeEmail(req.body?.email);
    if (!isId(req.body?.classId) || !isUaEmail(email)) throw new HttpError(400, 'Choose a class and a student.');
    const classroom = await Classroom.findById(req.body.classId);
    if (!classroom) throw new HttpError(404, 'Class not found.');
    if (classroom.archived) throw new HttpError(409, 'Archived classes cannot receive exam vouchers.');
    if (!await Exam.exists({ slug: classroom.examType })) {
      throw new HttpError(409, 'This class certification is no longer in the catalog.');
    }
    if (!await Enrollment.exists({ classId: classroom._id, studentEmail: email })) {
      throw new HttpError(404, 'Add the student to this class before assigning a voucher.');
    }
    const voucher = await Voucher.findById(req.params.id);
    if (!voucher) throw new HttpError(404, 'Voucher not found.');
    if (voucher.status === 'assigned') throw new HttpError(409, 'This voucher is already given to a student.');
    if (voucher.expiresAt < todayInPhilippines()) throw new HttpError(409, 'This voucher is past its expiration date.');
    if (voucher.status === 'held' && String(voucher.classId) !== String(classroom._id)) {
      throw new HttpError(409, 'This voucher is reserved for another class. Return it to the pool before assigning it here.');
    }
    const claimed = await Voucher.findOneAndUpdate(
      { _id: voucher._id, status: voucher.status, expiresAt: { $gte: todayInPhilippines() } },
      { $set: { status: 'assigned', classId: classroom._id } },
      { returnDocument: 'after' },
    );
    if (!claimed) throw new HttpError(409, 'This voucher is no longer available.');
    let created;
    try {
      created = await Assignment.create({
        studentEmail: email,
        codeType: 'its',
        examType: classroom.examType,
        encryptedCode: claimed.encryptedCode,
        assignedBy: req.user._id,
        classId: classroom._id,
      });
      await Voucher.updateOne({ _id: claimed._id }, { $set: { assignmentId: created._id } });
    } catch (error) {
      if (created) await Assignment.deleteOne({ _id: created._id });
      const restore = voucher.status === 'held'
        ? { $set: { status: 'held', classId: voucher.classId }, $unset: { assignmentId: 1 } }
        : { $set: { status: 'available' }, $unset: { classId: 1, assignmentId: 1 } };
      await Voucher.updateOne({ _id: claimed._id }, restore);
      if (error.code === 11000) throw new HttpError(409, 'This student already has an exam code in this class.');
      throw error;
    }
    await writeAudit({
      actor: req.user._id, action: 'assign-voucher', targetType: 'voucher', targetId: claimed._id,
      reason: `Assigned one exam voucher to ${email} in ${classroom.section}.`,
    });
    await notifyUserByEmail(email, {
      message: 'A certification code is available.',
      path: `/dashboard?focus=${created._id}`, kind: 'code', dedupeKey: `code:${created._id}`,
    });
    res.status(201).json({ message: 'Voucher assigned.' });
  });

  app.post('/api/vouchers/import', requireUser, requireRole('admin'), async (req, res) => {
    const expiresAt = calendarDate(req.body?.expiresOn);
    if (!expiresAt || expiresAt < todayInPhilippines()) {
      throw new HttpError(400, 'Enter an expiration date that is today or later.');
    }
    const { codes, rejected } = parseVoucherCsv(req.body?.csv);
    if (!codes.length) throw new HttpError(400, 'The file has no voucher codes.');
    const voucherSet = await createVoucherSet(expiresAt, req.user._id);
    let imported = 0;
    for (const item of codes) {
      try {
        await Voucher.create({
          encryptedCode: encryptCode(item.code),
          codeHash: item.digest,
          status: 'available',
          uploadedBy: req.user._id,
          expiresAt,
          setId: voucherSet._id,
        });
        imported += 1;
      } catch (error) {
        if (error.code === 11000) rejected.push({ row: item.row, reason: 'This voucher is already in the inventory.' });
        else throw error;
      }
    }
    if (!imported) {
      await VoucherSet.findByIdAndDelete(voucherSet._id);
      return res.status(201).json({ imported, rejected, set: null });
    }
    await writeAudit({
      actor: req.user._id, action: 'import-vouchers', targetType: 'voucher-set', targetId: voucherSet._id,
      reason: `Uploaded ${imported} exam vouchers as Set ${voucherSet.number}, expiring ${req.body.expiresOn}.`,
    });
    res.status(201).json({
      imported, rejected,
      set: { id: voucherSet._id, name: `Set ${voucherSet.number}`, expiresOn: req.body.expiresOn },
    });
  });

  app.post('/api/voucher-sets/:id/vouchers', requireUser, requireRole('admin'), async (req, res) => {
    if (!isId(req.params.id)) throw new HttpError(400, 'Choose a voucher set.');
    const voucherSet = await VoucherSet.findById(req.params.id);
    if (!voucherSet) throw new HttpError(404, 'Voucher set not found.');
    const { codes, rejected } = parseVoucherCsv(req.body?.csv);
    if (!codes.length) throw new HttpError(400, 'The file has no voucher codes.');
    let imported = 0;
    for (const item of codes) {
      try {
        await Voucher.create({
          encryptedCode: encryptCode(item.code),
          codeHash: item.digest,
          status: 'available',
          uploadedBy: req.user._id,
          expiresAt: voucherSet.expiresAt,
          setId: voucherSet._id,
        });
        imported += 1;
      } catch (error) {
        if (error.code === 11000) rejected.push({ row: item.row, reason: 'This voucher is already in the inventory.' });
        else throw error;
      }
    }
    if (imported) {
      await writeAudit({
        actor: req.user._id, action: 'import-vouchers', targetType: 'voucher-set', targetId: voucherSet._id,
        reason: `Added ${imported} exam vouchers to Set ${voucherSet.number}.`,
      });
    }
    res.status(201).json({
      imported, rejected,
      set: {
        id: voucherSet._id,
        name: `Set ${voucherSet.number}`,
        expiresOn: voucherSet.expiresAt.toISOString().slice(0, 10),
      },
    });
  });

  app.post('/api/classes/:id/vouchers/release', requireUser, requireRole('teacher', 'admin'), async (req, res) => {
    const classroom = await findAccessibleClass(req.params.id, req.user);
    const updated = await Voucher.updateMany(
      { classId: classroom._id, status: 'held' },
      { $set: { status: 'available' }, $unset: { classId: 1, assignmentId: 1 } },
    );
    if (!updated.modifiedCount) throw new HttpError(409, 'This class has no unused reserved vouchers.');
    await writeAudit({
      actor: req.user._id, action: 'release-vouchers', targetType: 'class', targetId: classroom._id,
      reason: `Returned ${updated.modifiedCount} unused exam vouchers from ${classroom.section} to the shared pool.`,
    });
    res.json({ released: updated.modifiedCount });
  });

  app.post('/api/vouchers/allocate', requireUser, requireRole('admin'), async (req, res) => {
    const count = Number(req.body?.count);
    if (!isId(req.body?.classId) || !Number.isInteger(count) || count < 1 || count > 500) {
      throw new HttpError(400, 'Choose a class and a number of vouchers from 1 to 500.');
    }
    const classroom = await Classroom.findById(req.body.classId);
    if (!classroom) throw new HttpError(404, 'Class not found.');
    if (classroom.archived) throw new HttpError(409, 'Archived classes cannot receive exam vouchers.');
    const vouchers = await Voucher.find({ status: 'available', expiresAt: { $gte: todayInPhilippines() } })
      .sort({ expiresAt: 1, createdAt: 1 }).limit(count).select('_id expiresAt');
    if (vouchers.length < count) {
      throw new HttpError(409, vouchers.length
        ? `Only ${vouchers.length} unused exam vouchers are still before their expiration date.`
        : 'No unused exam vouchers are left before their expiration date.');
    }
    const updated = await Voucher.updateMany(
      { _id: { $in: vouchers.map((item) => item._id) }, status: 'available' },
      { $set: { status: 'held', classId: classroom._id } },
    );
    await writeAudit({
      actor: req.user._id, action: 'allocate-vouchers', targetType: 'class', targetId: classroom._id,
      reason: `Reserved ${updated.modifiedCount} exam vouchers for ${classroom.section}.`,
    });
    const expiresOn = [...new Set(vouchers.map((item) => item.expiresAt.toISOString().slice(0, 10)))];
    res.json({
      allocated: updated.modifiedCount,
      available: await Voucher.countDocuments({ status: 'available', expiresAt: { $gte: todayInPhilippines() } }),
      expiresOn,
    });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body must be valid JSON.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    if (error.status && error.status < 500) return res.status(error.status).json({ error: error.message });
    if (error instanceof ConfigError) {
      console.error('GO CERTIFY configuration error:', error.message);
    } else {
      console.error('GO CERTIFY API error:', error.name, error.code || '');
    }
    return res.status(500).json({ error: 'The service could not complete your request. Please try again later.' });
  });
  return app;
}
