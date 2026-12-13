import mongoose from 'mongoose';
import { Assignment, AuditLog, Classroom, Enrollment, Exam, ImportBatch, Notification, RateLimit, SchoolYear, Session, SignupLimit, User, Voucher, VoucherSet } from './models.js';
import { getConfig } from './config.js';

let connectionPromise;

export async function connectDb() {
  if (!connectionPromise) {
    const config = getConfig();
    connectionPromise = mongoose.connect(config.mongoUri).then(async () => {
      await Assignment.createCollection();
      const indexes = await Assignment.collection.indexes();
      const oldIndex = indexes.find((index) =>
        index.unique && JSON.stringify(index.key) === JSON.stringify({ studentEmail: 1, codeType: 1, examType: 1 }));
      if (oldIndex) {
        try {
          await Assignment.collection.dropIndex(oldIndex.name);
        } catch (error) {
          if (error.code !== 27) throw error;
        }
      }
      await Promise.all([User, Session, RateLimit, SignupLimit, Exam, SchoolYear, Classroom, Enrollment, ImportBatch, Assignment, VoucherSet, Voucher, Notification, AuditLog].map((model) => model.init()));
    }).catch((error) => {
      connectionPromise = undefined;
      throw error;
    });
  }
  return connectionPromise;
}
