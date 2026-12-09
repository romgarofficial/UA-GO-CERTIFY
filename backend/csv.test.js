// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CSV_TEMPLATE, OFFICIAL_TEMPLATE, ROSTER_TEMPLATE, parseAssignments, parseOfficialResults, parseRoster } from './csv.js';

describe('assignment CSV', () => {
  const exams = new Set(['its-databases', 'its-data-analytics']);

  it('accepts quoted codes and dynamically configured exam types', () => {
    const rows = parseAssignments(`${CSV_TEMPLATE}Student@UA.EDU.PH,gmetrix,"ABC,123"\n`, exams, 'its-data-analytics');
    expect(rows).toEqual([{
      line: 2, studentEmail: 'student@ua.edu.ph', codeType: 'gmetrix',
      examType: 'its-data-analytics', code: 'ABC,123', error: '',
    }]);
  });

  it('rejects invalid exam types and duplicate assignments', () => {
    const headers = 'student_email,code_type,exam_type,code\n';
    const rows = parseAssignments(`${headers}a@ua.edu.ph,its,its-databases,one\nA@UA.EDU.PH,its,its-databases,two\nb@ua.edu.ph,its,unknown,three\nc@ua.edu.ph,its,its-data-analytics,four\n`, exams, 'its-databases');
    expect(rows[0].error).toBe('');
    expect(rows[1].error).toContain('Duplicate');
    expect(rows[2].error).toContain('catalog');
    expect(rows[3].error).toContain('match');
  });

  it('rejects missing headers, no rows, and malformed data', () => {
    expect(() => parseAssignments('email,code\nx,y', exams)).toThrow('headers');
    expect(() => parseAssignments(CSV_TEMPLATE, exams, 'its-databases')).toThrow('no assignment rows');
    expect(() => parseAssignments(`${CSV_TEMPLATE}a@ua.edu.ph,its,"broken`, exams)).toThrow('malformed');
  });

  it('accepts a roster of UA emails and rejects duplicates', () => {
    const rows = parseRoster(`${ROSTER_TEMPLATE}Student@UA.EDU.PH\nstudent@ua.edu.ph\nother@example.com\n`);
    expect(rows[0].error).toBe('');
    expect(rows[1].error).toContain('Duplicate');
    expect(rows[2].error).toContain('@ua.edu.ph');
  });

  it('accepts official results without treating them as self-reported codes', () => {
    const rows = parseOfficialResults(`${OFFICIAL_TEMPLATE}student@ua.edu.ph,Passed,\n`, '2026-12-04');
    expect(rows[0]).toMatchObject({ studentEmail: 'student@ua.edu.ph', officialResult: 'passed', attemptDate: '', error: '' });
    expect(parseOfficialResults(`${OFFICIAL_TEMPLATE}student@ua.edu.ph,failed,2026-12-05\n`, '2026-12-04')[0].error).toContain('future');
  });

  it('enforces the 500-row and 1 MB limits', () => {
    const row = 'a@ua.edu.ph,its,code\n';
    expect(() => parseAssignments(`${CSV_TEMPLATE}${row.repeat(501)}`, exams, 'its-databases')).toThrow('500');
    expect(() => parseAssignments('x'.repeat(1024 * 1024 + 1), exams)).toThrow('1 MB');
  });
});
