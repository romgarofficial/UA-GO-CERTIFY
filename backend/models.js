import mongoose from 'mongoose';

const { Schema } = mongoose;

const userSchema = new Schema({
  email: { type: String, required: true, unique: true },
  passwordHash: String,
  googleSub: { type: String, unique: true, sparse: true },
  authProvider: { type: String, enum: ['password', 'google', 'both'], default: 'password' },
  encryptedFirstName: String,
  encryptedLastName: String,
  role: { type: String, enum: ['student', 'teacher', 'admin'], default: 'student', required: true },
  teacherApplication: { type: String, enum: ['pending', 'approved', 'rejected'] },
  suspended: { type: Boolean, default: false },
  suspendedReason: String,
}, { timestamps: true });

const sessionSchema = new Schema({
  _id: String,
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

const rateLimitSchema = new Schema({
  _id: String,
  kind: String,
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

const signupLimitSchema = new Schema({
  _id: String,
  max: { type: Number, required: true },
  windowMinutes: { type: Number, required: true },
}, { timestamps: true });

const examSchema = new Schema({
  name: { type: String, required: true },
  slug: { type: String, required: true, unique: true },
  archived: { type: Boolean, default: false },
}, { timestamps: true });

const schoolYearSchema = new Schema({
  key: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  archived: { type: Boolean, default: false },
}, { timestamps: true });

const classSchema = new Schema({
  year: { type: String, required: true },
  section: { type: String, required: true },
  examType: { type: String, required: true },
  totalScore: { type: Number, min: 1, max: 100000 },
  passingScore: { type: Number, min: 0, max: 100000 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  teachers: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  archived: { type: Boolean, default: false },
}, { timestamps: true });

const enrollmentSchema = new Schema({
  classId: { type: Schema.Types.ObjectId, ref: 'Classroom', required: true },
  studentEmail: { type: String, required: true },
}, { timestamps: true });
enrollmentSchema.index({ classId: 1, studentEmail: 1 }, { unique: true });

const importBatchSchema = new Schema({
  classId: { type: Schema.Types.ObjectId, ref: 'Classroom', required: true },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  imported: { type: Number, required: true },
  rejected: [{
    row: { type: Number, required: true },
    reason: { type: String, required: true },
    _id: false,
  }],
}, { timestamps: true });

const resultEventSchema = new Schema({
  result: { type: String, enum: ['passed', 'failed'], required: true },
  score: { type: Number, min: 0, max: 100000 },
  status: { type: String, enum: ['submitted', 'verified', 'needs_correction'], required: true },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true },
  attemptDate: Date,
}, { _id: false });

const attemptSchema = new Schema({
  result: { type: String, enum: ['passed', 'failed'], required: true },
  score: { type: Number, min: 0, max: 100000 },
  reviewStatus: { type: String, enum: ['submitted', 'verified', 'needs_correction'] },
  attemptDate: Date,
  closedAt: { type: Date, required: true },
  closeReason: { type: String, enum: ['code_replaced'], required: true },
}, { _id: false });

const officialEventSchema = new Schema({
  result: { type: String, enum: ['passed', 'failed'], required: true },
  attemptDate: Date,
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true },
}, { _id: false });

const assignmentSchema = new Schema({
  studentEmail: { type: String, required: true },
  codeType: { type: String, enum: ['gmetrix', 'its'], required: true },
  examType: { type: String, required: true },
  encryptedCode: { type: String, required: true },
  codeStatus: { type: String, enum: ['active', 'revoked'], default: 'active' },
  codeHistory: [{
    action: { type: String, enum: ['replaced', 'revoked'], required: true },
    reason: { type: String, required: true },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, required: true },
    previousResult: { type: String, enum: ['passed', 'failed'] },
    previousReviewStatus: { type: String, enum: ['submitted', 'verified', 'needs_correction'] },
    previousAttemptDate: Date,
    _id: false,
  }],
  assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  classId: { type: Schema.Types.ObjectId, ref: 'Classroom' },
  result: { type: String, enum: ['passed', 'failed'] },
  score: { type: Number, min: 0, max: 100000 },
  attemptDate: Date,
  reviewStatus: { type: String, enum: ['submitted', 'verified', 'needs_correction'] },
  resultRevision: { type: Number, default: 0 },
  resultHistory: { type: [resultEventSchema], default: [] },
  attempts: { type: [attemptSchema], default: [] },
  practiceCompleted: { type: Boolean, default: false },
  practiceCompletedAt: Date,
  officialResult: { type: String, enum: ['passed', 'failed'] },
  officialAttemptDate: Date,
  officialHistory: { type: [officialEventSchema], default: [] },
}, { timestamps: true });
assignmentSchema.index(
  { classId: 1, studentEmail: 1, codeType: 1 },
  { unique: true, partialFilterExpression: { classId: { $type: 'objectId' } } }
);

const voucherSetSchema = new Schema({
  number: { type: Number, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

const voucherSchema = new Schema({
  encryptedCode: { type: String, required: true },
  codeHash: { type: String, required: true, unique: true },
  status: { type: String, enum: ['available', 'held', 'assigned'], default: 'available' },
  classId: { type: Schema.Types.ObjectId, ref: 'Classroom' },
  assignmentId: { type: Schema.Types.ObjectId, ref: 'Assignment' },
  setId: { type: Schema.Types.ObjectId, ref: 'VoucherSet' },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
voucherSchema.index({ status: 1, classId: 1 });
voucherSchema.index({ status: 1, expiresAt: 1, createdAt: 1 });
voucherSchema.index({ setId: 1, status: 1 });

const notificationSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  message: { type: String, required: true },
  path: { type: String, required: true },
  kind: { type: String, required: true },
  dedupeKey: String,
  readAt: Date,
}, { timestamps: true });
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } }
);

const auditLogSchema = new Schema({
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: { type: String, required: true },
  targetType: { type: String, required: true },
  targetId: { type: String, required: true },
  reason: { type: String, required: true },
}, { timestamps: true });

export const User = mongoose.models.User || mongoose.model('User', userSchema);
export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);
export const RateLimit = mongoose.models.RateLimit || mongoose.model('RateLimit', rateLimitSchema);
export const SignupLimit = mongoose.models.SignupLimit || mongoose.model('SignupLimit', signupLimitSchema);
export const Exam = mongoose.models.Exam || mongoose.model('Exam', examSchema);
export const SchoolYear = mongoose.models.SchoolYear || mongoose.model('SchoolYear', schoolYearSchema);
export const Classroom = mongoose.models.Classroom || mongoose.model('Classroom', classSchema);
export const Enrollment = mongoose.models.Enrollment || mongoose.model('Enrollment', enrollmentSchema);
export const ImportBatch = mongoose.models.ImportBatch || mongoose.model('ImportBatch', importBatchSchema);
export const Assignment = mongoose.models.Assignment || mongoose.model('Assignment', assignmentSchema);
export const VoucherSet = mongoose.models.VoucherSet || mongoose.model('VoucherSet', voucherSetSchema);
export const Voucher = mongoose.models.Voucher || mongoose.model('Voucher', voucherSchema);
export const Notification = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
