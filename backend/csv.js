import { parse } from 'csv-parse/sync';
import { isUaEmail, normalizeEmail } from './security.js';

export const CSV_HEADERS = ['student_email', 'code_type', 'code'];
export const CSV_TEMPLATE = `${CSV_HEADERS.join(',')}\r\n`;
export const ROSTER_HEADERS = ['student_email'];
export const ROSTER_TEMPLATE = `${ROSTER_HEADERS.join(',')}\r\n`;
export const OFFICIAL_HEADERS = ['student_email', 'official_result', 'attempt_date'];
export const OFFICIAL_TEMPLATE = `${OFFICIAL_HEADERS.join(',')}\r\n`;
export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_CSV_ROWS = 500;

function readCsv(csv, label) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > MAX_CSV_BYTES) {
    throw new Error(`${label} must be a UTF-8 file no larger than 1 MB.`);
  }
  let rows;
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, trim: true, record_delimiter: ['\r\n', '\n', '\r'] });
  } catch {
    throw new Error('The CSV is malformed. Check its quotes and column count.');
  }
  return rows;
}

export function parseAssignments(csv, validExamTypes, classExamType) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > MAX_CSV_BYTES) {
    throw new Error('CSV must be a UTF-8 file no larger than 1 MB.');
  }
  let rows;
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, trim: true, record_delimiter: ['\r\n', '\n', '\r'] });
  } catch {
    throw new Error('The CSV is malformed. Check its quotes and column count.');
  }
  const headers = rows[0]?.map((header) => header.toLowerCase());
  const legacyHeaders = ['student_email', 'code_type', 'exam_type', 'code'];
  const isLegacy = JSON.stringify(headers) === JSON.stringify(legacyHeaders);
  if (JSON.stringify(headers) !== JSON.stringify(CSV_HEADERS) && !isLegacy) {
    throw new Error(`CSV headers must be: ${CSV_HEADERS.join(',')} (or the previous four-column format).`);
  }
  if (!isLegacy && !classExamType) {
    throw new Error('Select a class before importing assignments.');
  }
  if (rows.length === 1) {
    throw new Error('The CSV has no assignment rows.');
  }
  if (rows.length - 1 > MAX_CSV_ROWS) {
    throw new Error(`A CSV can contain at most ${MAX_CSV_ROWS} assignment rows.`);
  }

  const seen = new Set();
  return rows.slice(1).map((record, index) => {
    const [email, type] = record;
    const exam = isLegacy ? record[2] : classExamType;
    const code = isLegacy ? record[3] : record[2];
    const studentEmail = normalizeEmail(email);
    const codeType = type.toLowerCase();
    const examType = exam.toLowerCase();
    const line = index + 2;
    let error = '';

    if (!isUaEmail(studentEmail)) error = 'Enter a valid @ua.edu.ph email.';
    else if (!['gmetrix', 'its'].includes(codeType)) error = 'Code type must be gmetrix or its.';
    else if (!validExamTypes.has(examType)) error = 'Exam type is not in the active catalog.';
    else if (classExamType && examType !== classExamType) error = 'Exam type must match the selected class.';
    else if (!code || code.length > 512 || /[\r\n]/.test(code)) error = 'Code must contain 1–512 characters on one line.';

    const key = `${studentEmail}|${codeType}|${examType}`;
    if (!error && seen.has(key)) error = 'Duplicate assignment in this file.';
    if (!error) seen.add(key);
    return { line, studentEmail, codeType, examType, code, error };
  });
}

export function parseRoster(csv) {
  const rows = readCsv(csv, 'The roster CSV');
  const headers = rows[0]?.map((header) => header.toLowerCase());
  if (JSON.stringify(headers) !== JSON.stringify(ROSTER_HEADERS)) {
    throw new Error(`CSV headers must be: ${ROSTER_HEADERS.join(',')}.`);
  }
  if (rows.length === 1) throw new Error('The CSV has no student rows.');
  if (rows.length - 1 > MAX_CSV_ROWS) throw new Error(`A CSV can contain at most ${MAX_CSV_ROWS} student rows.`);
  const seen = new Set();
  return rows.slice(1).map((record, index) => {
    const studentEmail = normalizeEmail(record[0]);
    const line = index + 2;
    let error = '';
    if (!isUaEmail(studentEmail)) error = 'Enter a valid @ua.edu.ph email.';
    else if (seen.has(studentEmail)) error = 'Duplicate student in this file.';
    if (!error) seen.add(studentEmail);
    return { line, studentEmail, error };
  });
}

export function parseOfficialResults(csv, today) {
  const rows = readCsv(csv, 'The results CSV');
  const headers = rows[0]?.map((header) => header.toLowerCase());
  if (JSON.stringify(headers) !== JSON.stringify(OFFICIAL_HEADERS)) {
    throw new Error(`CSV headers must be: ${OFFICIAL_HEADERS.join(',')}.`);
  }
  if (rows.length === 1) throw new Error('The CSV has no result rows.');
  if (rows.length - 1 > MAX_CSV_ROWS) throw new Error(`A CSV can contain at most ${MAX_CSV_ROWS} result rows.`);
  const seen = new Set();
  return rows.slice(1).map((record, index) => {
    const studentEmail = normalizeEmail(record[0]);
    const officialResult = (record[1] || '').toLowerCase();
    const attemptDate = record[2] || '';
    const line = index + 2;
    let error = '';
    if (!isUaEmail(studentEmail)) error = 'Enter a valid @ua.edu.ph email.';
    else if (!['passed', 'failed'].includes(officialResult)) error = 'Official result must be passed or failed.';
    else if (attemptDate && (!/^\d{4}-\d{2}-\d{2}$/.test(attemptDate) || attemptDate > today)) error = 'Exam date must be a real date that is not in the future.';
    else if (seen.has(studentEmail)) error = 'Duplicate student in this file.';
    if (!error && attemptDate) {
      const parsed = new Date(`${attemptDate}T00:00:00.000Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== attemptDate) {
        error = 'Exam date must be a real date that is not in the future.';
      }
    }
    if (!error) seen.add(studentEmail);
    return { line, studentEmail, officialResult, attemptDate, error };
  });
}
