// @vitest-environment node
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import vercelConfig from './vercel.json';
import vercelApp from './api/index.js';
import { createApp } from './app.js';
import { Assignment, Enrollment, Session, User } from './models.js';
import { encryptCode, hashPassword } from './security.js';

const mongoBase = process.env.UA_CERTIFY_TEST_MONGO;

describe.skipIf(!mongoBase)('Express and MongoDB workflows', () => {
  let app;
  let admin;
  let teacher;
  let otherTeacher;
  let student;
  let preexistingId;

  beforeAll(async () => {
    const parsed = new URL(mongoBase);
    if (parsed.protocol !== 'mongodb:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
      throw new Error('Integration tests require a local MongoDB server.');
    }
    const dbName = `ua_certify_test_${randomBytes(8).toString('hex')}`;
    const uri = `${mongoBase.replace(/\/$/, '')}/${dbName}`;
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('APP_SECRET', 'test-secret-with-more-than-thirty-two-bytes');
    vi.stubEnv('APP_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('ADMIN_EMAIL', 'admin@ua.edu.ph');
    const client = new mongoose.mongo.MongoClient(uri);
    await client.connect();
    await client.db().collection('assignments').createIndex(
      { studentEmail: 1, codeType: 1, examType: 1 }, { unique: true }
    );
    const legacy = await client.db().collection('assignments').insertOne({
      studentEmail: 'legacy@ua.edu.ph', codeType: 'its', examType: 'its-databases',
      encryptedCode: encryptCode('preexisting-code'), assignedBy: new mongoose.Types.ObjectId(),
    });
    preexistingId = legacy.insertedId;
    await client.close();
    app = createApp();
    admin = request.agent(app);
    teacher = request.agent(app);
    otherTeacher = request.agent(app);
    student = request.agent(app);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
    vi.unstubAllEnvs();
  });

  const registration = (email) => ({
    firstName: 'Test', lastName: 'Person', email,
    password: 'Correct horse battery staple 1', confirmPassword: 'Correct horse battery staple 1',
  });

  async function register(agent, email) {
    const normalized = email.trim().toLowerCase();
    if (await User.exists({})) {
      const classId = new mongoose.Types.ObjectId('000000000000000000000001');
      await Enrollment.updateOne(
        { classId, studentEmail: normalized },
        { $setOnInsert: { classId, studentEmail: normalized } },
        { upsert: true },
      );
    }
    const result = await agent.post('/api/auth/register').send(registration(email)).expect(201);
    return result.body.user;
  }

  it('routes one-, two-, and three-segment API requests to the Vercel function', async () => {
    const cases = [
      { method: 'get', path: '/api/exams', status: 401 },
      { method: 'get', path: '/api/auth/me', status: 401 },
      { method: 'post', path: '/api/auth/register', status: 400 },
      { method: 'patch', path: '/api/assignments/000000000000000000000000/result', status: 401 },
    ];
    for (const { method, path, status } of cases) {
      const route = vercelConfig.routes.find((item) => new RegExp(item.src).test(path));
      expect(route).toBeDefined();
      expect(route.dest).toBe('/api/index');
      const transform = route.transforms.find((item) => item.type === 'request.path' && item.op === 'set');
      const match = path.match(new RegExp(route.src));
      const runtimePath = transform.args.replace(/\$(\d+)/g, (_, group) => match[Number(group)]);
      const result = request(vercelApp)[method](runtimePath);
      if (method === 'post' || method === 'patch') result.send({});
      await result.expect(status);
    }
  });

  it('handles registration, teacher approval, class-scoped onboarding, and private self-reported results', async () => {
    await request(app).post('/api/auth/register').send({ ...registration('bad@ua.edu.ph'), confirmPassword: 'different' }).expect(400);
    await request(app).post('/api/auth/register').send({ ...registration('bad@ua.edu.ph'), firstName: ' ' }).expect(400);
    const newAdmin = await admin.post('/api/auth/register')
      .send({ ...registration('admin@ua.edu.ph'), role: 'admin' }).expect(201);
    expect(newAdmin.body.user.role).toBe('student');
    await request(app).post('/api/auth/register').send(registration('unknown@ua.edu.ph')).expect(403);
    await admin.get('/api/admin/teacher-applications').expect(403);
    await User.updateOne({ email: 'admin@ua.edu.ph' }, { $set: { role: 'admin' } });
    expect((await admin.get('/api/auth/me').expect(200)).body.user.role).toBe('admin');
    expect((await register(teacher, 'teacher@ua.edu.ph')).role).toBe('student');
    await register(otherTeacher, 'other@ua.edu.ph');
    const user = await User.findOne({ email: 'teacher@ua.edu.ph' }).lean();
    expect(user.encryptedFirstName).not.toContain('Test');
    expect(user.encryptedLastName).not.toContain('Person');
    await student.get('/api/reports').expect(401);
    await teacher.get('/api/reports').expect(403);
    await teacher.post('/api/teacher-application').send({}).expect(200);
    await teacher.post('/api/teacher-application').send({}).expect(409);
    await otherTeacher.post('/api/teacher-application').send({}).expect(200);
    await teacher.get('/api/admin/teacher-applications').expect(403);
    const applications = (await admin.get('/api/admin/teacher-applications').expect(200)).body.applications;
    expect(applications).toHaveLength(2);
    const teacherId = applications.find((item) => item.email === 'teacher@ua.edu.ph').id;
    const otherId = applications.find((item) => item.email === 'other@ua.edu.ph').id;
    await admin.post(`/api/admin/teacher-applications/${teacherId}`).send({ decision: 'approve' }).expect(200);
    await admin.post(`/api/admin/teacher-applications/${teacherId}`).send({ decision: 'approve' }).expect(404);
    await admin.post(`/api/admin/teacher-applications/${otherId}`).send({ decision: 'reject' }).expect(200);
    await otherTeacher.post('/api/teacher-application').send({}).expect(200);
    await admin.post(`/api/admin/teacher-applications/${otherId}`).send({ decision: 'approve' }).expect(200);
    await teacher.post('/api/exams').send({ name: 'ITS Databases', slug: 'its-databases' }).expect(403);
    await admin.post('/api/exams').send({ name: 'ITS Databases', slug: 'its-databases' }).expect(201);
    const firstClass = (await teacher.post('/api/classes').send({
      year: '2026-2027', section: '3A', examType: 'its-databases',
    }).expect(201)).body.class.id;
    const secondClass = (await otherTeacher.post('/api/classes').send({
      year: '2026-2027', section: '3B', examType: 'its-databases',
    }).expect(201)).body.class.id;
    expect((await teacher.get('/api/classes').expect(200)).body.classes).toHaveLength(1);
    expect((await admin.get('/api/classes').expect(200)).body.classes).toHaveLength(2);
    await teacher.post('/api/import').send({ classId: secondClass, csv: 'anything' }).expect(404);
    const template = (await teacher.get('/api/import/template').expect(200)).text;
    expect(template).toBe('student_email,code_type,code\r\n');

    await Assignment.create({
      studentEmail: 'student@ua.edu.ph', codeType: 'gmetrix', examType: 'its-databases',
      encryptedCode: encryptCode('legacy-practice'), assignedBy: user._id,
    });
    expect((await teacher.get('/api/assignments/unassigned').expect(200)).body.assignments).toHaveLength(1);
    expect((await otherTeacher.get('/api/assignments/unassigned').expect(200)).body.assignments).toHaveLength(0);
    const legacy = (await teacher.get('/api/assignments/unassigned')).body.assignments[0];
    expect((await register(student, 'student@ua.edu.ph')).firstName).toBe('TEST');
    expect((await student.get('/api/assignments').expect(200)).body.assignments).toEqual([]);
    await student.patch(`/api/assignments/${legacy.id}/result`).send({ result: 'passed' }).expect(404);
    await teacher.patch(`/api/assignments/${legacy.id}/class`).send({ classId: secondClass }).expect(404);
    await teacher.patch(`/api/assignments/${legacy.id}/class`).send({ classId: firstClass }).expect(200);
    const csv = `${template}student@ua.edu.ph,its,exam-456\nSTUDENT@ua.edu.ph,its,duplicate\n`;
    const imported = await teacher.post('/api/import').send({ classId: firstClass, csv }).expect(200);
    expect(imported.body.imported).toBe(1);
    expect(imported.body.rejected).toHaveLength(1);
    expect((await teacher.post('/api/import').send({ classId: firstClass, csv }).expect(200)).body.imported).toBe(0);
    expect((await otherTeacher.post('/api/import').send({ classId: secondClass, csv }).expect(200)).body.imported).toBe(1);
    const indexes = await Assignment.collection.indexes();
    expect(indexes.some((index) => index.name === 'studentEmail_1_codeType_1_examType_1')).toBe(false);
    const assignments = (await student.get('/api/assignments').expect(200)).body.assignments;
    expect(assignments.map((item) => item.code).sort()).toEqual(['exam-456', 'exam-456', 'legacy-practice']);
    const exam = assignments.find((item) => item.codeType === 'its');
    await teacher.patch(`/api/classes/${firstClass}`).send({ totalScore: 1000, passingScore: 700 }).expect(200);
    await otherTeacher.patch(`/api/classes/${secondClass}`).send({ totalScore: 1000, passingScore: 700 }).expect(200);
    await teacher.patch(`/api/assignments/${exam.id}/result`).send({ result: 'passed' }).expect(404);
    await student.patch(`/api/assignments/${legacy.id}/result`).send({ result: 'passed' }).expect(404);
    await student.patch(`/api/assignments/${exam.id}/result`).send({ score: 800 }).expect(200);
    await student.patch(`/api/assignments/${exam.id}/result`).send({ score: 500 }).expect(200);
    const teacherReport = (await teacher.get('/api/reports').expect(200)).body.reports;
    const otherReport = (await otherTeacher.get('/api/reports').expect(200)).body.reports;
    expect(teacherReport).toHaveLength(1);
    expect(otherReport).toHaveLength(1);
    expect((await admin.get('/api/reports').expect(200)).body.reports).toHaveLength(2);
    expect(teacherReport[0].failed + otherReport[0].failed).toBe(1);
    expect(teacherReport[0].unreported + otherReport[0].unreported).toBe(1);
    expect(JSON.stringify(teacherReport)).not.toContain('exam-456');
    expect((await student.get('/api/assignments').expect(200)).body.assignments.some((item) => item.result === 'failed')).toBe(true);
    expect(await Assignment.findById(preexistingId)).not.toBeNull();
    expect((await admin.get('/api/assignments/unassigned').expect(200)).body.assignments.some((item) => item.id === String(preexistingId))).toBe(true);
    await admin.patch(`/api/assignments/${preexistingId}/class`).send({ classId: firstClass }).expect(200);
    const lateStudent = request.agent(app);
    await register(lateStudent, 'legacy@ua.edu.ph');
    expect((await lateStudent.get('/api/assignments').expect(200)).body.assignments.map((item) => item.code)).toEqual(['preexisting-code']);

    const create = vi.spyOn(Assignment, 'create').mockRejectedValueOnce(new Error('database unavailable'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const partial = await teacher.post('/api/import').send({
      classId: firstClass, csv: `${template}first@ua.edu.ph,its,first\nsecond@ua.edu.ph,its,second\n`,
    }).expect(200);
    expect(partial.body.imported).toBe(1);
    expect(partial.body.rejected[0].reason).toContain('Could not confirm');
    create.mockRestore();
    log.mockRestore();
    const maximum = Array.from({ length: 500 }, (_, index) => `student${index}@ua.edu.ph,its,code-${index}`).join('\n');
    expect((await teacher.post('/api/import').send({ classId: firstClass, csv: `${template}${maximum}` }).expect(200)).body.imported).toBe(500);
    const studentUser = await User.findOne({ email: 'student@ua.edu.ph' });
    await Session.updateMany({ userId: studentUser._id }, { expiresAt: new Date(0) });
    await student.post('/api/auth/logout').send({}).expect(200);
    const signedOutAgain = await student.post('/api/auth/logout').send({}).expect(200);
    expect(signedOutAgain.headers['set-cookie'][0]).toContain('ua_certify_session=');
    await student.get('/api/assignments').expect(401);
    await request(app).post('/api/auth/login').set('Origin', 'https://other.example')
      .send({ email: 'student@ua.edu.ph', password: 'Correct horse battery staple 1' }).expect(403);
    await student.post('/api/auth/login')
      .send({ email: 'student@ua.edu.ph', password: 'Correct horse battery staple 1' }).expect(200);
    await student.get('/api/assignments').expect(200);
  }, 30000);

  it('accepts an eight-character password only for an exact UA email domain', async () => {
    const short = { ...registration('short@ua.edu.ph'), password: 'Abc1234', confirmPassword: 'Abc1234' };
    await request(app).post('/api/auth/register').send(short).expect(400);
    for (const password of ['abcdefgh1', 'Abcdefgh']) {
      await request(app).post('/api/auth/register')
        .send({ ...registration('invalid@ua.edu.ph'), password, confirmPassword: password }).expect(400);
    }
    const otherDomain = { ...registration('someone@ua.edu.ph.example.com'), password: 'Abcdefg1', confirmPassword: 'Abcdefg1' };
    await request(app).post('/api/auth/register').send(otherDomain).expect(400);
    const agent = request.agent(app);
    const account = { ...registration('eight@UA.EDU.PH'), password: 'Abcdefg1', confirmPassword: 'Abcdefg1' };
    const listedId = new mongoose.Types.ObjectId('000000000000000000000001');
    await Enrollment.updateOne(
      { classId: listedId, studentEmail: 'eight@ua.edu.ph' },
      { $setOnInsert: { classId: listedId, studentEmail: 'eight@ua.edu.ph' } },
      { upsert: true },
    );
    await agent.post('/api/auth/register').send(account).expect(201);
    await agent.post('/api/auth/logout').send({}).expect(200);
    await agent.post('/api/auth/login').send({ email: account.email, password: 'wrong-password' }).expect(401);
    await agent.post('/api/auth/login').send({ email: account.email, password: account.password }).expect(200);
    await User.create({ email: 'legacy-login@ua.edu.ph', passwordHash: await hashPassword('oldpass1'), role: 'student' });
    await request(app).post('/api/auth/login').send({ email: 'legacy-login@ua.edu.ph', password: 'oldpass1' }).expect(200);
  });
});
