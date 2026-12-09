import { csvCell } from './csv';
import { personName } from '../personName';

const STUDENT_HEADERS = [
  'School year', 'Section', 'Certification', 'Class status', 'Teacher email',
  'Student name', 'Student email', 'Score', 'Total score', 'Passing score', 'Share of total',
  'Distance from passing score', 'Result', 'Review status', 'Exam date', 'Code status',
  'Official result', 'Official exam date',
];
const CLASS_HEADERS = [
  'School year', 'Section', 'Certification', 'Teacher email', 'Class status', 'Students on class list',
  'Total score', 'Passing score', 'Scores submitted', 'Average share of total',
  'Exam assignments', 'Passed', 'Failed', 'Not reported', 'Teacher-verified', 'Awaiting review',
  'Needs correction', 'Revoked codes', 'Pass rate of reported results',
  'Enrolled without exam code', 'Practice completed', 'Practice assigned', 'Official passed', 'Official failed',
];

function rate(part, whole) {
  return whole ? `${Math.round(part / whole * 100)}%` : '—';
}

function label(value) {
  return value ? value.replace(/_/g, ' ') : '';
}

function hasScoreRule(report) {
  return Number.isInteger(report.totalScore) && report.totalScore > 0 && Number.isInteger(report.passingScore);
}

function scoreGap(report, score) {
  if (!hasScoreRule(report) || !Number.isInteger(score)) return null;
  return (score - report.passingScore) / report.totalScore;
}

function distanceLabel(gap) {
  if (gap === null) return '';
  if (gap < -0.1) return 'Well below';
  if (gap < 0) return 'Near the line';
  if (gap <= 0.1) return 'Just passed';
  return 'Clear pass';
}

function classScoreRows(report) {
  if (!hasScoreRule(report)) return [];
  return report.students.filter((student) => Number.isInteger(student.score)).map((student) => ({
    percent: student.score / report.totalScore,
    gap: scoreGap(report, student.score),
  }));
}

function averagePercent(rows) {
  if (!rows.length) return null;
  return Math.round(rows.reduce((sum, row) => sum + row.percent, 0) / rows.length * 100);
}

function percentText(value) {
  return value === null ? '—' : `${value}%`;
}

export function buildReportPackage(reports, filters) {
  const classes = reports.map((report) => {
    const verified = report.students.filter((student) => student.reviewStatus === 'verified').length;
    const awaiting = report.students.filter((student) => student.reviewStatus === 'submitted').length;
    const correction = report.students.filter((student) => student.reviewStatus === 'needs_correction').length;
    const revoked = report.students.filter((student) => student.codeStatus === 'revoked').length;
    const scored = classScoreRows(report);
    const average = averagePercent(scored);
    return {
      year: report.year,
      section: report.section,
      examType: report.examType,
      teacherEmail: report.teacherEmail || '',
      archived: report.archived ? 'Archived' : 'Active',
      enrolled: report.enrolled,
      totalScore: hasScoreRule(report) ? report.totalScore : '',
      passingScore: hasScoreRule(report) ? report.passingScore : '',
      passingPercent: hasScoreRule(report) ? Math.round(report.passingScore / report.totalScore * 100) : null,
      scoresSubmitted: scored.length,
      average,
      averageShare: percentText(average),
      assignments: report.total,
      passed: report.passed,
      failed: report.failed,
      unreported: report.unreported,
      verified,
      awaiting,
      correction,
      revoked,
      passRate: rate(report.passed, report.passed + report.failed),
      enrolledWithoutExam: report.enrolledWithoutExam || 0,
      practiceCompleted: report.practiceCompleted || 0,
      practiceAssigned: report.practiceAssigned || 0,
      officialPassed: report.officialPassed || 0,
      officialFailed: report.officialFailed || 0,
    };
  });
  const students = reports.flatMap((report) => {
    const scored = classScoreRows(report);
    const classAverage = percentText(averagePercent(scored));
    return report.students.map((student) => {
      const gap = scoreGap(report, student.score);
      const share = gap === null ? null : Math.round((student.score / report.totalScore) * 100);
      return {
        year: report.year,
        section: report.section,
        examType: report.examType,
        classStatus: report.archived ? 'Archived' : 'Active',
        teacherEmail: report.teacherEmail || '',
        name: personName(student.firstName, student.lastName),
        email: student.email,
        score: Number.isInteger(student.score) ? student.score : '',
        totalScore: hasScoreRule(report) ? report.totalScore : '',
        passingScore: hasScoreRule(report) ? report.passingScore : '',
        passingRule: hasScoreRule(report) ? `${report.passingScore} of ${report.totalScore}` : '',
        share: share === null ? '' : `${share}%`,
        distance: distanceLabel(gap),
        classAverage,
        result: student.result === 'passed' ? 'Passed' : student.result === 'failed' ? 'Failed' : 'Not reported',
        review: student.reviewStatus ? label(student.reviewStatus) : 'Not applicable',
        examDate: student.attemptDate?.slice(0, 10) || '',
        codeStatus: student.codeStatus || '',
        officialResult: student.officialResult === 'passed' ? 'Passed' : student.officialResult === 'failed' ? 'Failed' : 'Not recorded',
        officialDate: student.officialAttemptDate?.slice(0, 10) || '',
      };
    });
  });
  const totals = classes.reduce((summary, item) => ({
    classes: summary.classes + 1,
    enrolled: summary.enrolled + item.enrolled,
    assignments: summary.assignments + item.assignments,
    passed: summary.passed + item.passed,
    failed: summary.failed + item.failed,
    unreported: summary.unreported + item.unreported,
    verified: summary.verified + item.verified,
    awaiting: summary.awaiting + item.awaiting,
    correction: summary.correction + item.correction,
    revoked: summary.revoked + item.revoked,
    enrolledWithoutExam: summary.enrolledWithoutExam + item.enrolledWithoutExam,
    practiceCompleted: summary.practiceCompleted + item.practiceCompleted,
    officialPassed: summary.officialPassed + item.officialPassed,
    officialFailed: summary.officialFailed + item.officialFailed,
  }), {
    classes: 0, enrolled: 0, assignments: 0, passed: 0, failed: 0, unreported: 0,
    verified: 0, awaiting: 0, correction: 0, revoked: 0,
    enrolledWithoutExam: 0, practiceCompleted: 0, officialPassed: 0, officialFailed: 0,
  });
  totals.reported = totals.passed + totals.failed;
  totals.passRate = rate(totals.passed, totals.reported);
  totals.assignmentPassRate = rate(totals.passed, totals.assignments);
  const scored = reports.flatMap((report) => classScoreRows(report));
  totals.scoresSubmitted = scored.length;
  totals.averageShare = percentText(averagePercent(scored));
  totals.bands = scored.reduce((counts, row) => {
    const name = distanceLabel(row.gap);
    counts[name] += 1;
    return counts;
  }, { 'Well below': 0, 'Near the line': 0, 'Just passed': 0, 'Clear pass': 0 });
  return {
    generatedAt: new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' }),
    filters,
    classes,
    students,
    totals,
  };
}

function summaryRows(pack) {
  return [
    ['Generated', pack.generatedAt],
    ['School year filter', pack.filters.year || 'All years'],
    ['Certification filter', pack.filters.exam || 'All certifications'],
    ['Teacher filter', pack.filters.teacher || 'All teachers'],
    ['Class filter', pack.filters.className || 'All classes'],
    ['Result filter', pack.filters.result || 'All results'],
    ['Classes in this report', pack.totals.classes],
    ['Students on class lists', pack.totals.enrolled],
    ['Exam assignments', pack.totals.assignments],
    ['Passed', pack.totals.passed],
    ['Failed', pack.totals.failed],
    ['Not reported', pack.totals.unreported],
    ['Reported results', pack.totals.reported],
    ['Teacher-verified results', pack.totals.verified],
    ['Awaiting review', pack.totals.awaiting],
    ['Needs correction', pack.totals.correction],
    ['Revoked codes', pack.totals.revoked],
    ['Scores submitted', pack.totals.scoresSubmitted],
    ['Average share of the total', pack.totals.averageShare],
    ['Well below the passing score', pack.totals.bands['Well below']],
    ['Near the passing line', pack.totals.bands['Near the line']],
    ['Just passed', pack.totals.bands['Just passed']],
    ['Clear pass', pack.totals.bands['Clear pass']],
    ['Pass rate of reported results', pack.totals.passRate],
    ['Pass rate of all exam assignments', pack.totals.assignmentPassRate],
    ['Enrolled without an exam code', pack.totals.enrolledWithoutExam],
    ['Practice marked complete', pack.totals.practiceCompleted],
    ['Official passed', pack.totals.officialPassed],
    ['Official failed', pack.totals.officialFailed],
  ];
}

function classCells(item) {
  return [
    item.year, item.section, item.examType, item.teacherEmail, item.archived, item.enrolled,
    item.totalScore, item.passingScore, item.scoresSubmitted, item.averageShare,
    item.assignments, item.passed, item.failed, item.unreported, item.verified, item.awaiting,
    item.correction, item.revoked, item.passRate,
    item.enrolledWithoutExam, item.practiceCompleted, item.practiceAssigned, item.officialPassed, item.officialFailed,
  ];
}

function studentCells(item) {
  return [
    item.year, item.section, item.examType, item.classStatus, item.teacherEmail, item.name,
    item.email, item.score, item.totalScore, item.passingScore, item.share, item.distance,
    item.result, item.review, item.examDate, item.codeStatus, item.officialResult, item.officialDate,
  ];
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadReportCsv(pack) {
  const rows = [
    ['GO CERTIFY certification report'],
    ['Passed or Failed is calculated from the score a student submits and the passing score on that class.'],
    [],
    ['Summary'],
    ['Metric', 'Value'],
    ...summaryRows(pack),
    [],
    ['Class summary'],
    CLASS_HEADERS,
    ...pack.classes.map(classCells),
    [],
    ['Student results'],
    STUDENT_HEADERS,
    ...pack.students.map(studentCells),
  ];
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'go-certify-report.csv');
}

function xml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function sheet(name, rows, headerRows = [0]) {
  const body = rows.map((row, index) => {
    const style = headerRows.includes(index) ? 'Header' : 'Text';
    return `<Row>${row.map((cell) => {
      const number = typeof cell === 'number' && Number.isFinite(cell);
      return `<Cell ss:StyleID="${style}"><Data ss:Type="${number ? 'Number' : 'String'}">${xml(cell)}</Data></Cell>`;
    }).join('')}</Row>`;
  }).join('');
  return `<Worksheet ss:Name="${xml(name)}"><Table>${body}</Table></Worksheet>`;
}

export function downloadReportExcel(pack) {
  const workbook = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="Text"><Font ss:FontName="Calibri" ss:Size="11" ss:Color="#1D2634"/></Style>
<Style ss:ID="Header"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#F7F4EE"/><Interior ss:Color="#1F4B73" ss:Pattern="Solid"/></Style>
</Styles>
${sheet('Summary', [['Metric', 'Value'], ...summaryRows(pack)])}
${sheet('Classes', [CLASS_HEADERS, ...pack.classes.map(classCells)])}
${sheet('Students', [STUDENT_HEADERS, ...pack.students.map(studentCells)])}
</Workbook>`;
  downloadBlob(new Blob([workbook], { type: 'application/vnd.ms-excel' }), 'go-certify-report.xls');
}

const NAVY = [23, 32, 51];
const GOLD = [232, 185, 79];
const CREAM = [247, 244, 238];
const INK = [29, 38, 52];
const MUTED = [104, 113, 125];
const GREEN = [47, 125, 74];
const RED = [179, 58, 58];
const AMBER = [141, 106, 30];
const BLUE = [31, 75, 115];

async function loadSeal() {
  try {
    const response = await fetch(new URL('../images/ua.png', import.meta.url));
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function downloadReportPdf(pack) {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');
  const seal = await loadSeal();
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let cursor = 76;

  const paintHeader = () => {
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, pageWidth, 52, 'F');
    doc.setFillColor(...GOLD);
    doc.rect(0, 52, pageWidth, 4, 'F');
    if (seal) {
      try { doc.addImage(seal, 'PNG', 24, 10, 32, 32); } catch { /* keep the wordmark if the seal cannot be drawn */ }
    }
    doc.setFont('times', 'normal');
    doc.setFontSize(16);
    doc.setTextColor(...CREAM);
    doc.text('GO CERTIFY', seal ? 64 : 28, 24);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...GOLD);
    doc.text('UNIVERSITY OF THE ASSUMPTION', seal ? 64 : 28, 38);
    doc.setTextColor(182, 192, 208);
    doc.text('Certification report', pageWidth - 28, 24, { align: 'right' });
    doc.text(pack.generatedAt, pageWidth - 28, 38, { align: 'right' });
  };

  const newPage = () => {
    doc.addPage();
    paintHeader();
    cursor = 76;
  };

  const sectionTitle = (title) => {
    if (cursor > pageHeight - 180) newPage();
    doc.setFont('times', 'normal');
    doc.setFontSize(16);
    doc.setTextColor(...INK);
    doc.text(title, 28, cursor);
    const titleWidth = Math.min(doc.getTextWidth(title), 220);
    cursor += 6;
    doc.setDrawColor(...GOLD);
    doc.setLineWidth(2);
    doc.line(28, cursor, 28 + titleWidth, cursor);
    cursor += 16;
  };

  const drawTable = (head, body, parseCell) => {
    if (!body.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      doc.text('Nothing matches this report.', 28, cursor);
      cursor += 18;
      return;
    }
    autoTable(doc, {
      startY: cursor,
      head: [head],
      body,
      theme: 'grid',
      headStyles: { fillColor: BLUE, textColor: CREAM, fontStyle: 'bold', fontSize: 8, cellPadding: 4 },
      styles: { fontSize: 8, textColor: INK, cellPadding: 4, overflow: 'linebreak' },
      alternateRowStyles: { fillColor: [245, 243, 237] },
      margin: { top: 68, bottom: 36, left: 28, right: 28 },
      didDrawPage: paintHeader,
      didParseCell: parseCell,
    });
    cursor = doc.lastAutoTable.finalY + 20;
  };

  const barChart = (title, rows) => {
    const height = 22 + rows.length * 22;
    if (cursor + height > pageHeight - 120) newPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...INK);
    doc.text(title, 28, cursor);
    cursor += 16;
    const max = Math.max(...rows.map((row) => row.value), 1);
    const barMax = pageWidth - 56 - 148;
    rows.forEach((row) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...INK);
      doc.text(row.label, 28, cursor + 9);
      doc.setFillColor(238, 236, 229);
      doc.roundedRect(132, cursor, barMax, 12, 2, 2, 'F');
      if (row.value) {
        doc.setFillColor(...row.color);
        doc.roundedRect(132, cursor, Math.max(4, (row.value / max) * barMax), 12, 2, 2, 'F');
      }
      doc.text(String(row.value), 140 + barMax, cursor + 9);
      cursor += 22;
    });
    cursor += 10;
  };

  const scaleChart = (title, rows) => {
    const height = 22 + rows.length * 22;
    if (cursor + height > pageHeight - 120) newPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...INK);
    doc.text(title, 28, cursor);
    cursor += 16;
    const barMax = pageWidth - 56 - 160;
    rows.forEach((row) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...INK);
      doc.text(String(row.label).slice(0, 18), 28, cursor + 9);
      doc.setFillColor(238, 236, 229);
      doc.roundedRect(132, cursor, barMax, 12, 2, 2, 'F');
      if (row.value) {
        doc.setFillColor(...BLUE);
        doc.roundedRect(132, cursor, Math.max(4, (row.value / 100) * barMax), 12, 2, 2, 'F');
      }
      if (Number.isFinite(row.mark)) {
        const mark = 132 + (row.mark / 100) * barMax;
        doc.setDrawColor(...GOLD);
        doc.setLineWidth(1.6);
        doc.line(mark, cursor - 2, mark, cursor + 14);
      }
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...INK);
      doc.text(row.caption, 140 + barMax, cursor + 9);
      cursor += 22;
    });
    cursor += 8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('The bar is the average score as a share of that class total. The gold line is the passing score.', 28, cursor);
    cursor += 16;
  };

  paintHeader();
  sectionTitle('Summary');
  const filters = [
    ['School year', pack.filters.year || 'All years'],
    ['Certification', pack.filters.exam || 'All certifications'],
    ['Teacher', pack.filters.teacher || 'All teachers'],
    ['Class', pack.filters.className || 'All classes'],
    ['Result', pack.filters.result || 'All results'],
    ['Classes', pack.totals.classes],
  ];
  drawTable(['Filter', 'Selection', 'Filter', 'Selection'], [
    [filters[0][0], filters[0][1], filters[1][0], filters[1][1]],
    [filters[2][0], filters[2][1], filters[3][0], filters[3][1]],
    [filters[4][0], filters[4][1], filters[5][0], filters[5][1]],
  ]);

  sectionTitle('Results');
  barChart('Exam results', [
    { label: 'Passed', value: pack.totals.passed, color: GREEN },
    { label: 'Failed', value: pack.totals.failed, color: RED },
    { label: 'Not reported', value: pack.totals.unreported, color: AMBER },
  ]);
  barChart('Distance from the passing score', [
    { label: 'Well below', value: pack.totals.bands['Well below'], color: RED },
    { label: 'Near the line', value: pack.totals.bands['Near the line'], color: [208, 138, 42] },
    { label: 'Just passed', value: pack.totals.bands['Just passed'], color: GOLD },
    { label: 'Clear pass', value: pack.totals.bands['Clear pass'], color: GREEN },
  ]);
  if (pack.classes.length) {
    scaleChart('Average score by class', pack.classes.map((item) => ({
      label: item.section,
      value: item.average,
      mark: item.passingPercent,
      caption: item.average === null ? 'No scores' : `${item.average}%`,
    })));
  }
  barChart('Teacher review', [
    { label: 'Verified', value: pack.totals.verified, color: GREEN },
    { label: 'Awaiting review', value: pack.totals.awaiting, color: AMBER },
    { label: 'Needs correction', value: pack.totals.correction, color: RED },
  ]);
  barChart('Practice and official record', [
    { label: 'Practice complete', value: pack.totals.practiceCompleted, color: BLUE },
    { label: 'Official passed', value: pack.totals.officialPassed, color: GREEN },
    { label: 'Official failed', value: pack.totals.officialFailed, color: RED },
    { label: 'No exam code', value: pack.totals.enrolledWithoutExam, color: AMBER },
  ]);

  sectionTitle('Classes');
  drawTable(
    ['Year', 'Section', 'Certification', 'Teacher', 'Status'],
    pack.classes.map((item) => [item.year, item.section, item.examType, item.teacherEmail || '—', item.archived]),
  );
  sectionTitle('Exam results');
  drawTable(
    ['Section', 'Passing score', 'Average', 'Passed', 'Failed', 'Not reported', 'Pass rate'],
    pack.classes.map((item) => [
      item.section,
      item.totalScore === '' ? '—' : `${item.passingScore} / ${item.totalScore}`,
      item.averageShare, item.passed, item.failed, item.unreported, item.passRate,
    ]),
  );
  sectionTitle('Practice and official results');
  drawTable(
    ['Section', 'No exam code', 'Practice done', 'Practice assigned', 'Official passed', 'Official failed'],
    pack.classes.map((item) => [
      item.section, item.enrolledWithoutExam, item.practiceCompleted, item.practiceAssigned, item.officialPassed, item.officialFailed,
    ]),
  );

  sectionTitle('Students');
  const studentGroups = new Map();
  pack.students.forEach((student) => {
    const key = `${student.year} · ${student.section} · ${student.examType}`;
    if (!studentGroups.has(key)) studentGroups.set(key, []);
    studentGroups.get(key).push(student);
  });
  if (studentGroups.size === 0) {
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text('No student rows match this report.', 28, cursor);
  }
  studentGroups.forEach((students, key) => {
    if (cursor > pageHeight - 200) newPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text(key, 28, cursor);
    cursor += 8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    const rule = students[0].passingRule ? `Passing score ${students[0].passingRule}` : 'Passing score not set';
    const average = students[0].classAverage && students[0].classAverage !== '—' ? ` · Average ${students[0].classAverage}` : '';
    doc.text(`${students[0].teacherEmail || 'Teacher unavailable'} · ${rule}${average}`, 28, cursor);
    cursor += 12;
    drawTable(
      ['Student', 'Email', 'Score', 'Share', 'Result', 'Distance'],
      students.map((item) => [
        item.name, item.email, item.score === '' ? '—' : String(item.score), item.share || '—', item.result, item.distance || '—',
      ]),
      (data) => {
        if (data.section !== 'body' || data.column.index !== 4) return;
        if (data.cell.raw === 'Passed') data.cell.styles.textColor = GREEN;
        if (data.cell.raw === 'Failed') data.cell.styles.textColor = RED;
      },
    );
  });

  if (cursor > pageHeight - 130) newPage();
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    if (page === pages) {
      const sign = (label, role, x) => {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(...INK);
        doc.text(label, x, pageHeight - 92);
        doc.setDrawColor(...NAVY);
        doc.setLineWidth(0.6);
        doc.line(x, pageHeight - 48, x + 180, pageHeight - 48);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.text(role, x, pageHeight - 36);
      };
      sign('Submitted by:', 'Faculty in Charge', 28);
      sign('Noted by:', 'College Dean', pageWidth / 2 + 10);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`Page ${page} of ${pages}`, pageWidth - 28, pageHeight - 16, { align: 'right' });
  }
  doc.save('go-certify-report.pdf');
}
