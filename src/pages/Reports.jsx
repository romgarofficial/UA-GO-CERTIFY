import React, { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { Tag } from 'lucide-react';
import CountUp from '../components/CountUp';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { notifyError, notifySuccess } from '../services/feedback';
import { personName } from '../personName';
import { buildReportPackage, downloadReportCsv, downloadReportExcel, downloadReportPdf } from '../services/reportExport';

const SCORE_BANDS = [
  { label: 'Well below', color: '#b33a3a' },
  { label: 'Near the line', color: '#d08a2a' },
  { label: 'Just passed', color: '#e8b94f' },
  { label: 'Clear pass', color: '#2f7d4a' },
];

function scoredRows(reports) {
  return reports.flatMap((report) => {
    if (!Number.isInteger(report.totalScore) || report.totalScore < 1 || !Number.isInteger(report.passingScore)) return [];
    return report.students.filter((student) => Number.isInteger(student.score)).map((student) => ({
      percent: student.score / report.totalScore,
      gap: (student.score - report.passingScore) / report.totalScore,
    }));
  });
}

function averagePercent(rows) {
  if (!rows.length) return null;
  return Math.round(rows.reduce((sum, row) => sum + row.percent, 0) / rows.length * 100);
}

function classFigures(report) {
  const rows = scoredRows([report]);
  const hasRule = Number.isInteger(report.totalScore) && report.totalScore > 0 && Number.isInteger(report.passingScore);
  return {
    average: averagePercent(rows),
    passing: hasRule ? Math.round(report.passingScore / report.totalScore * 100) : null,
    scored: rows.length,
  };
}

function shareOfTotal(student, report) {
  if (!Number.isInteger(student.score) || !Number.isInteger(report.totalScore) || report.totalScore < 1) return '—';
  return `${Math.round(student.score / report.totalScore * 100)}%`;
}

export default function Reports() {
  const [reports, setReports] = useState([]);
  const [facets, setFacets] = useState({ years: [], exams: [], teachers: [], classes: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [year, setYear] = useState('');
  const [exam, setExam] = useState('');
  const [teacher, setTeacher] = useState('');
  const [classId, setClassId] = useState('');
  const [result, setResult] = useState('');
  const [viewId, setViewId] = useState('');
  const [tagTarget, setTagTarget] = useState(null);
  const [tagging, setTagging] = useState(false);
  const [scoreInput, setScoreInput] = useState('');

  useEffect(() => {
    document.title = 'GO CERTIFY - Reports';
    const controller = new AbortController();
    setError('');
    const params = new URLSearchParams();
    if (year) params.set('year', year);
    if (exam) params.set('exam', exam);
    if (teacher) params.set('teacher', teacher);
    if (classId) params.set('classId', classId);
    if (result) params.set('result', result);
    api(`/reports?${params}`, { signal: controller.signal }).then((data) => {
      setReports(data.reports);
      if (data.facets) setFacets(data.facets);
    }).catch((requestError) => {
        if (requestError.name !== 'AbortError') setError(requestError.message);
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [year, exam, teacher, classId, result]);

  const visibleReports = reports;
  const totals = visibleReports.reduce((summary, report) => ({
    total: summary.total + report.total,
    verified: summary.verified + report.students.filter((student) => student.reviewStatus === 'verified').length,
    passed: summary.passed + report.passed,
    failed: summary.failed + report.failed,
    unreported: summary.unreported + report.unreported,
  }), { total: 0, verified: 0, passed: 0, failed: 0, unreported: 0 });
  const reported = totals.passed + totals.failed;
  const scored = scoredRows(visibleReports);
  const meanScore = averagePercent(scored);
  const bandCounts = SCORE_BANDS.map((band, index) => ({
    ...band,
    count: scored.filter((row) => {
      if (row.gap < -0.1) return index === 0;
      if (row.gap < 0) return index === 1;
      if (row.gap <= 0.1) return index === 2;
      return index === 3;
    }).length,
  }));
  const bandMax = Math.max(1, ...bandCounts.map((band) => band.count));
  const passRate = reported ? Math.round(totals.passed / reported * 100) : null;
  const studentColumns = (report) => [
    { key: 'name', label: 'Student', uppercase: true, render: (student) => personName(student.firstName, student.lastName) },
    { key: 'email', label: 'Email', render: (student) => student.email },
    { key: 'score', label: 'Score', render: (student) => Number.isInteger(student.score) ? student.score : '—' },
    { key: 'share', label: 'Share of total', render: (student) => shareOfTotal(student, report) },
    { key: 'result', label: 'Result', render: (student) => (student.result === 'passed' ? 'Passed' : student.result === 'failed' ? 'Failed' : 'Not reported') },
    { key: 'review', label: 'Review', render: (student) => student.reviewStatus?.replace('_', ' ') || 'Not applicable' },
    { key: 'date', label: 'Exam date', render: (student) => student.attemptDate?.slice(0, 10) || 'Not provided' },
    { key: 'status', label: 'Code status', render: (student) => student.codeStatus },
    { key: 'official', label: 'Official result', render: (student) => (student.officialResult === 'passed' ? 'Passed' : student.officialResult === 'failed' ? 'Failed' : 'Not recorded') },
    { key: 'tag', label: 'Tag', render: (student) => (
      <RowAction label={report.archived ? 'Archived classes cannot be changed.' : student.codeStatus === 'revoked' ? 'A revoked exam code cannot be changed.' : 'Record a score or tag passed or failed'}
        disabled={report.archived || student.codeStatus === 'revoked' || !student.id}
        onClick={() => { setScoreInput(Number.isInteger(student.score) ? String(student.score) : ''); setTagTarget(student); }}><Tag {...rowIcon} /></RowAction>
    ) },
  ];
  const selectedClass = reports.find((item) => item.id === classId);
  const reportPack = buildReportPackage(visibleReports, {
    year, exam, teacher,
    className: selectedClass ? `${selectedClass.year} - ${selectedClass.section} / ${selectedClass.examType}` : '',
    result: result === 'passed' ? 'Passed' : result === 'failed' ? 'Failed' : result === 'unreported' ? 'Not reported' : '',
  });
  const mix = [
    ['Passed', totals.passed, '#2f7d4a'],
    ['Failed', totals.failed, '#b33a3a'],
    ['Not reported', totals.unreported, '#8d6a1e'],
  ];
  const mixTotal = Math.max(totals.total, 1);
  const ring = 2 * Math.PI * 28;
  const viewed = visibleReports.find((item) => item.id === viewId) || null;
  const tagResult = async (choice) => {
    if (!viewed || !tagTarget?.id) return;
    setTagging(true);
    try {
      await api(`/assignments/${tagTarget.id}/official`, { method: 'POST', body: { result: choice } });
      const email = tagTarget.email;
      setReports((current) => current.map((report) => {
        if (report.id !== viewed.id) return report;
        const students = report.students.map((student) => (
          student.email === email ? { ...student, officialResult: choice } : student
        ));
        return {
          ...report,
          students,
          officialPassed: students.filter((student) => student.officialResult === 'passed').length,
          officialFailed: students.filter((student) => student.officialResult === 'failed').length,
        };
      }));
      setTagTarget(null);
      await notifySuccess('Result tagged', `${personName(tagTarget.firstName, tagTarget.lastName)} is tagged ${choice === 'passed' ? 'Passed' : 'Failed'}. The student's own score is unchanged.`);
    } catch (requestError) {
      await notifyError(requestError.message || 'Unable to tag this result.');
    } finally {
      setTagging(false);
    }
  };
  const saveScore = async (event) => {
    event.preventDefault();
    if (!viewed || !tagTarget?.id) return;
    const score = Number(scoreInput);
    const total = viewed.totalScore;
    if (!Number.isInteger(total) || total < 1 || !Number.isInteger(viewed.passingScore)) {
      await notifyError('Set the class total and passing score before recording a score.');
      return;
    }
    if (scoreInput.trim() === '' || !Number.isInteger(score) || score < 0 || score > total) {
      await notifyError(`Enter a score from 0 through ${total}.`);
      return;
    }
    setTagging(true);
    try {
      const saved = await api(`/assignments/${tagTarget.id}/score`, { method: 'POST', body: { score } });
      const email = tagTarget.email;
      setReports((current) => current.map((report) => {
        if (report.id !== viewed.id) return report;
        const students = report.students.map((student) => (
          student.email === email ? { ...student, score: saved.score, result: saved.result, reviewStatus: saved.reviewStatus } : student
        ));
        return {
          ...report,
          students,
          passed: students.filter((student) => student.result === 'passed').length,
          failed: students.filter((student) => student.result === 'failed').length,
          unreported: students.filter((student) => !student.result).length,
        };
      }));
      setTagTarget(null);
      await notifySuccess('Score recorded', `${personName(tagTarget.firstName, tagTarget.lastName)} has a score of ${saved.score}. The result is ${saved.result === 'passed' ? 'Passed' : 'Failed'}.`);
    } catch (requestError) {
      await notifyError(requestError.message || 'Unable to record this score.');
    } finally {
      setTagging(false);
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">CERTIFICATION INSIGHTS</p>
        <h1>Analytics &amp; reports</h1>
        <p>Passed or Failed is calculated from the score a student submits and the passing score on that class. Counts represent exam assignments per class.</p>
      </header>
      {loading && <LoadingScreen label="Loading reports" />}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loading && !error && (
        <>
          <section className="workspace-card filter-panel">
            <h2>Filter reports</h2>
            <div className="admin-create-form">
              <div><label className="form-label" htmlFor="report-year">School year</label>
                <select id="report-year" className="form-control form-input" value={year} onChange={(event) => setYear(event.target.value)}>
                  <option value="">All years</option>{facets.years.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div><label className="form-label" htmlFor="report-exam">Certification</label>
                <select id="report-exam" className="form-control form-input" value={exam} onChange={(event) => setExam(event.target.value)}>
                  <option value="">All certifications</option>{facets.exams.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div><label className="form-label" htmlFor="report-teacher">Teacher</label>
                <select id="report-teacher" className="form-control form-input" value={teacher} onChange={(event) => setTeacher(event.target.value)}>
                  <option value="">All teachers</option>{facets.teachers.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div><label className="form-label" htmlFor="report-class">Class</label>
                <select id="report-class" className="form-control form-input" value={classId} onChange={(event) => setClassId(event.target.value)}>
                  <option value="">All classes</option>{facets.classes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </div>
              <div><label className="form-label" htmlFor="report-result">Result</label>
                <select id="report-result" className="form-control form-input" value={result} onChange={(event) => setResult(event.target.value)}>
                  <option value="">All results</option><option value="passed">Passed</option><option value="failed">Failed</option><option value="unreported">Not reported</option>
                </select>
              </div>
            </div>
          </section>
          <div className="report-stats">
            <div className="workspace-card"><span>Exam assignments</span><CountUp value={totals.total} /></div>
            <div className="workspace-card"><span>Scores submitted</span><CountUp value={scored.length} /></div>
            <div className="workspace-card"><span>Average share of the total</span><CountUp value={meanScore ?? '—'} suffix={meanScore === null ? '' : '%'} /></div>
            <div className="workspace-card"><span>Pass rate of reported results</span><CountUp value={passRate ?? '—'} suffix={passRate === null ? '' : '%'} /></div>
            <div className="workspace-card"><span>Passed</span><CountUp value={totals.passed} /></div>
            <div className="workspace-card"><span>Failed</span><CountUp value={totals.failed} /></div>
            <div className="workspace-card"><span>Not reported</span><CountUp value={totals.unreported} /></div>
            <div className="workspace-card"><span>Teacher-verified results</span><CountUp value={totals.verified} /></div>
          </div>
          <section className="report-chart-grid" aria-label="Report charts">
            <div className="workspace-card">
              <h2>Result mix</h2>
              {totals.total === 0 ? <p className="form-hint">No exam assignments match the selected filters.</p> : (
                <div className="report-figure">
                  <div>
                    <svg className="report-chart" viewBox="0 0 320 38" role="img" aria-label="Share of passed, failed, and not reported exam assignments">
                      <clipPath id="result-mix-clip"><rect x="0" y="8" width="320" height="22" rx="6" /></clipPath>
                      <rect x="0" y="8" width="320" height="22" rx="6" className="chart-track" />
                      <g clipPath="url(#result-mix-clip)">
                        {mix.reduce((segments, [label, value, color]) => {
                          const width = (value / mixTotal) * 320;
                          const x = segments.cursor;
                          segments.cursor += width;
                          if (width > 0) segments.nodes.push(<rect key={label} x={x} y="8" width={width} height="22" fill={color} />);
                          return segments;
                        }, { cursor: 0, nodes: [] }).nodes}
                      </g>
                    </svg>
                    <ul className="report-legend">
                      {mix.map(([label, value, color]) => (
                        <li key={label}><i style={{ background: color }} />{label} {value}</li>
                      ))}
                    </ul>
                  </div>
                  <svg className="report-ring" viewBox="0 0 84 84" role="img" aria-label={passRate === null ? 'No reported results yet' : `${passRate} percent pass rate of reported results`}>
                    <circle cx="42" cy="42" r="28" className="chart-ring-track" fill="none" strokeWidth="8" />
                    <circle cx="42" cy="42" r="28" fill="none" stroke="#2f7d4a" strokeWidth="8" strokeLinecap="round"
                      strokeDasharray={`${passRate ? (passRate / 100) * ring : 0} ${ring}`} transform="rotate(-90 42 42)" />
                    <text x="42" y="46" textAnchor="middle">{passRate === null ? '—' : `${passRate}%`}</text>
                  </svg>
                </div>
              )}
            </div>
            <div className="workspace-card">
              <h2>Distance from the passing score</h2>
              <p className="form-hint">Each band is 10 percent of that class total. Near the line is a miss. Just passed is at or above the passing score.</p>
              {scored.length === 0 ? <p className="form-hint">No scores have been submitted for these classes.</p> : (
                <svg className="report-chart" viewBox="0 0 460 148" role="img" aria-label="Submitted scores grouped by distance from the passing score">
                  {bandCounts.map((band, index) => {
                    const width = Math.max(band.count ? 4 : 0, (band.count / bandMax) * 240);
                    const y = 8 + index * 36;
                    return (
                      <g key={band.label}>
                        <text x="0" y={y + 14} fontSize="12">{band.label}</text>
                        <rect x="118" y={y} width={width} height="18" rx="4" fill={band.color} />
                        <text x={126 + width} y={y + 14} fontSize="12">{band.count}</text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
            <div className="workspace-card report-chart-wide">
              <h2>Average score by class</h2>
              <p className="form-hint">The bar is the average score as a share of that class total. The gold line is the passing score.</p>
              {visibleReports.length === 0 ? <p className="form-hint">No classes match the selected filters.</p> : (
                <svg className="report-chart" viewBox={`0 0 460 ${Math.max(56, visibleReports.length * 32 + 8)}`} role="img" aria-label="Average score and passing score by class">
                  {visibleReports.map((report, index) => {
                    const figures = classFigures(report);
                    const y = 8 + index * 32;
                    const scale = 2.4;
                    return (
                      <g key={report.id}>
                        <text x="0" y={y + 12} fontSize="12">{`${report.section}`.slice(0, 16)}</text>
                        <rect className="chart-track" x="118" y={y} width={100 * scale} height="14" rx="4" />
                        {figures.average !== null && <rect className="class-bar" x="118" y={y} width={Math.max(figures.average ? 4 : 0, figures.average * scale)} height="14" rx="4" />}
                        {figures.passing !== null && <line className="passing-mark" x1={118 + figures.passing * scale} x2={118 + figures.passing * scale} y1={y - 3} y2={y + 17} />}
                        <text x={126 + 100 * scale} y={y + 12} fontSize="12">{figures.average === null ? 'No scores' : `${figures.average}%`}</text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          </section>
          <div className="command-row">
            <button type="button" className="command-button" onClick={() => downloadReportCsv(reportPack)}>Download CSV</button>
            <button type="button" className="command-button" onClick={() => downloadReportExcel(reportPack)}>Download Excel</button>
            <button type="button" className="command-button" onClick={() => downloadReportPdf(reportPack).catch(() => notifyError('The PDF could not be created. Try the Excel report instead.', 'Report not downloaded'))}>Download PDF</button>
          </div>
          <p className="form-hint">CSV and Excel keep the full tables. PDF splits the report into branded sections, with charts and one class at a time, so the columns stay on the page.</p>
          <section className="workspace-card table-panel">
            <h2>Class comparison</h2>
            <p className="form-hint">Average is the mean submitted score as a share of that class total. Students without an exam code are counted separately from unreported results.</p>
            <DataTable label="Class comparison" columns={[
              { key: 'class', label: 'Class', render: (item) => `${item.year} - ${item.section}` },
              { key: 'rule', label: 'Passing score', render: (item) => Number.isInteger(item.totalScore) ? `${item.passingScore} / ${item.totalScore}` : '—' },
              { key: 'average', label: 'Average', render: (item) => {
                const figures = classFigures(item);
                return figures.average === null ? '—' : `${figures.average}%`;
              } },
              { key: 'pass', label: 'Pass rate', render: (item) => (item.passed + item.failed) ? `${Math.round(item.passed / (item.passed + item.failed) * 100)}%` : '—' },
              { key: 'unreported', label: 'Unreported', render: (item) => item.total ? `${Math.round(item.unreported / item.total * 100)}%` : '—' },
              { key: 'missing', label: 'No exam code', render: (item) => item.enrolledWithoutExam || 0 },
              { key: 'practice', label: 'Practice complete', render: (item) => item.practiceAssigned ? `${item.practiceCompleted || 0}/${item.practiceAssigned}` : '—' },
            ]} rows={visibleReports} rowKey={(item) => item.id} emptyMessage="No classes match these filters. Clear a filter to see the rest of your classes." />
          </section>
          {visibleReports.length === 0 && <p>No classes match these filters. Clear a filter to see the rest of your classes.</p>}
          <div className="report-list">
            {visibleReports.map((report) => {
              const figures = classFigures(report);
              return (
                <section className="workspace-card report-class-card" key={report.id}>
                  <p className="eyebrow">{report.examType}</p>
                  <h2>{report.year} - {report.section}{report.archived ? ' (archived)' : ''}</h2>
                  <p className="form-hint">Teacher: {report.teacherEmail || 'Unavailable'}</p>
                  <p>{report.passed} passed · {report.failed} failed · {report.unreported} not reported</p>
                  <p className="form-hint">{report.enrolled} enrolled · {report.total} exam {report.total === 1 ? 'code' : 'codes'}{figures.average === null ? '' : ` · average ${figures.average}%`}</p>
                  <button type="button" className="command-button" onClick={() => setViewId(report.id)}>View class</button>
                </section>
              );
            })}
          </div>
          <Modal show={!!viewed} onHide={() => { setViewId(''); setTagTarget(null); }} centered scrollable className="management-modal" dialogClassName="report-class-dialog">
            {viewed && <>
              <Modal.Header closeButton><Modal.Title>{viewed.year} - {viewed.section}{viewed.archived ? ' (archived)' : ''}</Modal.Title></Modal.Header>
              <Modal.Body>
                <p className="eyebrow">{viewed.examType}</p>
                <p className="form-hint">Teacher: {viewed.teacherEmail || 'Unavailable'}</p>
                <p>{viewed.enrolled} enrolled students · {viewed.total} matching exam assignments · {viewed.passed} passed · {viewed.failed} failed · {viewed.unreported} not reported{Number.isInteger(viewed.totalScore) ? ` · passing score ${viewed.passingScore} of ${viewed.totalScore}` : ''}{classFigures(viewed).average === null ? '' : ` · average ${classFigures(viewed).average}%`}</p>
                <DataTable key={`${viewed.id}-${result}`} label={`${viewed.year} ${viewed.section} report`}
                  columns={studentColumns(viewed)} rows={viewed.students} rowKey={(student) => student.email}
                  emptyMessage={result ? 'No students match the selected result.' : 'No certification codes have been assigned to this class.'} />
              </Modal.Body>
              <Modal.Footer>
                <button type="button" className="result-button" onClick={() => { setViewId(''); setTagTarget(null); }}>Close</button>
              </Modal.Footer>
            </>}
          </Modal>
          <Modal show={!!tagTarget} onHide={() => !tagging && setTagTarget(null)} centered className="management-modal">
            {tagTarget && <>
              <Modal.Header closeButton><Modal.Title>Record result</Modal.Title></Modal.Header>
              <Modal.Body>
                <p>Record a score for {personName(tagTarget.firstName, tagTarget.lastName)}, or tag an official result.</p>
                <form onSubmit={saveScore}>
                  <label className="form-label" htmlFor="staff-score">Exam score</label>
                  <input id="staff-score" className="form-control form-input" type="number" inputMode="numeric" min="0" max={viewed?.totalScore || 100000} step="1"
                    value={scoreInput} disabled={tagging || !Number.isInteger(viewed?.totalScore)}
                    onChange={(event) => setScoreInput(event.target.value)} />
                  <p className="form-hint">{Number.isInteger(viewed?.totalScore) ? `Enter 0 through ${viewed.totalScore}. Passing score is ${viewed.passingScore}. Saving replaces the score and calculates Passed or Failed.` : 'Set the class total and passing score before recording a score.'}</p>
                  <button className="action-button action-button-inline" type="submit" disabled={tagging || !Number.isInteger(viewed?.totalScore)}>{tagging ? 'Saving...' : 'Save score'}</button>
                </form>
                <p className="form-hint">An official tag stays beside the score. It does not change the score or the calculated result.</p>
              </Modal.Body>
              <Modal.Footer>
                <button type="button" className="result-button" disabled={tagging} onClick={() => setTagTarget(null)}>Cancel</button>
                <div className="result-choice">
                  <button type="button" className="result-button" aria-pressed={tagTarget.officialResult === 'failed'} disabled={tagging || tagTarget.officialResult === 'failed'} onClick={() => tagResult('failed')}>{tagging ? 'Saving...' : 'Failed'}</button>
                  <button type="button" className="result-button" aria-pressed={tagTarget.officialResult === 'passed'} disabled={tagging || tagTarget.officialResult === 'passed'} onClick={() => tagResult('passed')}>{tagging ? 'Saving...' : 'Passed'}</button>
                </div>
              </Modal.Footer>
            </>}
          </Modal>
        </>
      )}
    </div>
  );
}
