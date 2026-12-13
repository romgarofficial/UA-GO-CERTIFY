import React, { useEffect, useState } from 'react';
import { Modal, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { ArrowRightLeft, Award, BadgePlus, BookOpen, BookPlus, Check, MessageSquareWarning, Tag, Undo2, UserMinus, X } from 'lucide-react';
import { Link, NavLink, Navigate, useParams, useSearchParams } from 'react-router-dom';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { csvCell } from '../services/csv';
import { confirmAction, notifyError, notifySuccess } from '../services/feedback';
import { personName } from '../personName';

function CodeMark({ assigned, revoked, label }) {
  const present = Boolean(assigned) && !revoked;
  const name = present ? `${label} assigned` : revoked ? `${label} revoked` : `No ${label.toLowerCase()}`;
  const Icon = present ? Check : X;
  return (
    <OverlayTrigger placement="top" delay={{ show: 200, hide: 0 }} overlay={<Tooltip className="row-action-tooltip">{name}</Tooltip>}>
      <span className={`code-mark ${present ? 'code-mark-yes' : 'code-mark-no'}`} role="img" aria-label={name}>
        <Icon size={16} strokeWidth={2.4} aria-hidden="true" />
      </span>
    </OverlayTrigger>
  );
}

const panels = {
  roster: 'Roster',
  teachers: 'Teachers',
  import: 'Import codes',
};

export default function ClassDetail() {
  const { id, panel = 'roster' } = useParams();
  const [searchParams] = useSearchParams();
  const highlightedStudent = searchParams.get('student') || '';
  const [classroom, setClassroom] = useState(null);
  const [directory, setDirectory] = useState([]);
  const [rosterFilter, setRosterFilter] = useState(highlightedStudent ? 'highlighted' : 'all');
  const [students, setStudents] = useState([]);
  const [examName, setExamName] = useState('');
  const [missing, setMissing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [studentEmail, setStudentEmail] = useState('');
  const [teacherEmail, setTeacherEmail] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [codeEdit, setCodeEdit] = useState(null);
  const [codeBind, setCodeBind] = useState(null);
  const [bindCode, setBindCode] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removePassword, setRemovePassword] = useState('');
  const [removeError, setRemoveError] = useState('');
  const [selectedEmails, setSelectedEmails] = useState([]);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearScope, setClearScope] = useState('selected');
  const [clearPractice, setClearPractice] = useState(true);
  const [clearExam, setClearExam] = useState(true);
  const [clearReason, setClearReason] = useState('Accidental dissemination');
  const [clearPassword, setClearPassword] = useState('');
  const [clearError, setClearError] = useState('');
  const [replacementCode, setReplacementCode] = useState('');
  const [codeReason, setCodeReason] = useState('');
  const [history, setHistory] = useState(null);
  const [rosterFile, setRosterFile] = useState(null);
  const [rosterPreview, setRosterPreview] = useState(null);
  const [transferEmail, setTransferEmail] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [officialFile, setOfficialFile] = useState(null);
  const [officialPreview, setOfficialPreview] = useState(null);
  const [officialResult, setOfficialResult] = useState(null);
  const [tagTarget, setTagTarget] = useState(null);
  const [scoreInput, setScoreInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadClass = async () => {
    const [classData, examData] = await Promise.all([api('/classes'), api('/exams')]);
    setDirectory(classData.classes);
    const match = classData.classes.find((item) => item.id === id);
    if (!match) {
      setMissing(true);
      setLoaded(true);
      return null;
    }
    const roster = await api(`/classes/${match.id}/roster`);
    setClassroom(match);
    setStudents(roster.students);
    setExamName(examData.exams.find((exam) => exam.slug === match.examType)?.name || match.examType);
    setLoaded(true);
    return match;
  };

  useEffect(() => {
    setLoaded(false);
    setMissing(false);
    setError('');
    setPreview(null);
    setResult(null);
    setCodeEdit(null);
    setCodeBind(null);
    setBindCode('');
    setRemoveTarget(null);
    setRemovePassword('');
    setRemoveError('');
    loadClass().catch((requestError) => {
      setError(requestError.message);
      setLoaded(true);
    });
  }, [id]);

  useEffect(() => {
    if (classroom) document.title = `GO CERTIFY - ${classroom.year} ${classroom.section}`;
  }, [classroom]);

  useEffect(() => {
    if (highlightedStudent) setRosterFilter('highlighted');
  }, [highlightedStudent]);

  const run = async (action, success) => {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      const notice = typeof success === 'function' ? success(result) : success;
      if (notice) await notifySuccess(notice.title, notice.text);
    } catch (requestError) {
      const text = requestError.message || 'Unable to complete your request.';
      setError(text);
      await notifyError(text);
    } finally {
      setBusy(false);
    }
  };

  const addStudent = (event) => {
    event.preventDefault();
    run(async () => {
      await api(`/classes/${id}/enrollments`, { method: 'POST', body: { email: studentEmail } });
      setStudentEmail('');
      await loadClass();
    }, { title: 'Student added', text: `${studentEmail} is now on this roster.` });
  };

  const confirmRemove = async (event) => {
    event.preventDefault();
    setBusy(true);
    setRemoveError('');
    try {
      await api(`/classes/${id}/enrollments`, { method: 'DELETE', body: { email: removeTarget.email, password: removePassword } });
      const email = removeTarget.email;
      setRemovePassword('');
      setRemoveTarget(null);
      await loadClass();
      await notifySuccess('Student removed', `${email} and any assigned codes were removed from this class.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to remove this student.';
      setRemoveError(text);
      await notifyError(text, 'Student not removed');
    } finally {
      setBusy(false);
    }
  };

  const openClearCodes = (scope) => {
    setClearScope(scope);
    setClearPractice(true);
    setClearExam(true);
    setClearReason('Accidental dissemination');
    setClearPassword('');
    setClearError('');
    setClearOpen(true);
  };

  const confirmClearCodes = async (event) => {
    event.preventDefault();
    const codeTypes = [clearPractice ? 'gmetrix' : '', clearExam ? 'its' : ''].filter(Boolean);
    if (!codeTypes.length) {
      setClearError('Choose practice codes, exam codes, or both.');
      return;
    }
    if (clearScope === 'selected' && selectedEmails.length === 0) {
      setClearError('Select at least one student.');
      return;
    }
    setBusy(true);
    setClearError('');
    try {
      const result = await api(`/classes/${id}/codes/revoke`, {
        method: 'POST',
        body: {
          scope: clearScope,
          codeTypes,
          reason: clearReason,
          password: clearPassword,
          ...(clearScope === 'selected' ? { emails: selectedEmails } : {}),
        },
      });
      setClearOpen(false);
      setClearPassword('');
      setSelectedEmails([]);
      await loadClass();
      const parts = [
        result.practice ? `${result.practice} practice` : '',
        result.exam ? `${result.exam} exam` : '',
      ].filter(Boolean).join(' and ');
      await notifySuccess('Codes removed', `${parts} ${result.revoked === 1 ? 'code is' : 'codes are'} no longer visible to students. Unused exam vouchers are back in the shared pool.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to remove those codes.';
      setClearError(text);
      await notifyError(text, 'Codes not removed');
    } finally {
      setBusy(false);
    }
  };

  const saveScore = async (event) => {
    event.preventDefault();
    const score = Number(scoreInput);
    const total = classroom?.totalScore;
    if (!tagTarget || !Number.isInteger(total) || total < 1 || !Number.isInteger(classroom?.passingScore)) {
      await notifyError('Set the class total and passing score before recording a score.');
      return;
    }
    if (scoreInput.trim() === '' || !Number.isInteger(score) || score < 0 || score > total) {
      await notifyError(`Enter a score from 0 through ${total}.`);
      return;
    }
    const name = personName(tagTarget.firstName, tagTarget.lastName, tagTarget.email);
    run(async () => {
      const saved = await api(`/assignments/${tagTarget.assignmentId}/score`, { method: 'POST', body: { score } });
      setTagTarget(null);
      await loadClass();
      return { title: 'Score recorded', text: `${name} has a score of ${saved.score}. The result is ${saved.result === 'passed' ? 'Passed' : 'Failed'}.` };
    }, (saved) => saved);
  };

  const tagResult = (choice) => run(async () => {
    await api(`/assignments/${tagTarget.assignmentId}/official`, { method: 'POST', body: { result: choice } });
    const name = personName(tagTarget.firstName, tagTarget.lastName, tagTarget.email);
    setTagTarget(null);
    await loadClass();
    return { title: 'Result tagged', text: `${name} is tagged ${choice === 'passed' ? 'Passed' : 'Failed'}. The student's own score is unchanged.` };
  }, (saved) => saved);

  const reviewResult = (student, decision) => run(async () => {
    await api(`/assignments/${student.assignmentId}/review`, { method: 'POST', body: { decision } });
    await loadClass();
  }, decision === 'verified'
    ? { title: 'Result verified', text: 'The self-reported result is marked verified.' }
    : { title: 'Correction requested', text: 'The student can submit the result again.' });

  const updateTeacher = (event) => {
    event.preventDefault();
    run(async () => {
      await api(`/classes/${id}/teachers`, { method: 'POST', body: { email: teacherEmail } });
      setTeacherEmail('');
      await loadClass();
    }, { title: 'Teacher added', text: 'The teacher can now open this class.' });
  };

  const removeTeacher = async (email) => {
    if (!await confirmAction({ title: 'Remove teacher', text: `Remove ${email} from this class?`, confirmText: 'Remove' })) return;
    run(async () => {
      await api(`/classes/${id}/teachers`, { method: 'DELETE', body: { email } });
      await loadClass();
    }, { title: 'Teacher removed', text: `${email} no longer has this class.` });
  };

  const downloadNamed = (path, filename) => run(async () => {
    const blob = await api(path, { responseType: 'blob' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  });

  const previewRoster = () => run(async () => {
    if (!rosterFile || rosterFile.size > 1024 * 1024) throw new Error('Choose a CSV file no larger than 1 MB.');
    const data = await api(`/classes/${id}/enrollments/preview`, { method: 'POST', body: { csv: await rosterFile.text() } });
    setRosterPreview(data.rows);
    return data;
  }, (data) => ({
    title: 'Roster preview ready',
    text: `${data.rows.filter((row) => !row.error).length} ready, ${data.rows.filter((row) => row.error).length} require attention.`,
  }));

  const importRoster = (event) => {
    event.preventDefault();
    if (!rosterPreview) {
      setError('Preview the roster file before importing.');
      return;
    }
    run(async () => {
      if (!rosterFile || rosterFile.size > 1024 * 1024) throw new Error('Choose a CSV file no larger than 1 MB.');
      const data = await api(`/classes/${id}/enrollments/import`, { method: 'POST', body: { csv: await rosterFile.text() } });
      setRosterPreview(null);
      await loadClass();
      return data;
    }, (data) => ({ title: 'Roster imported', text: `${data.imported} enrolled, ${data.rejected.length} require attention.` }));
  };

  const moveStudent = (event) => {
    event.preventDefault();
    run(async () => {
      await api(`/classes/${id}/transfer`, { method: 'POST', body: { email: transferEmail, targetClassId } });
      setTransferEmail('');
      setTargetClassId('');
      await loadClass();
    }, { title: 'Student moved', text: 'Codes and enrollment now belong to the selected class.' });
  };

  const previewOfficial = () => run(async () => {
    if (!officialFile || officialFile.size > 1024 * 1024) throw new Error('Choose a CSV file no larger than 1 MB.');
    const data = await api(`/classes/${id}/official-results/preview`, { method: 'POST', body: { csv: await officialFile.text() } });
    setOfficialResult(null);
    setOfficialPreview(data.rows);
    return data;
  }, (data) => ({
    title: 'Official results preview ready',
    text: `${data.rows.filter((row) => !row.error).length} ready, ${data.rows.filter((row) => row.error).length} require attention.`,
  }));

  const importOfficial = (event) => {
    event.preventDefault();
    if (!officialPreview) {
      setError('Preview the official results before importing.');
      return;
    }
    run(async () => {
      if (!officialFile || officialFile.size > 1024 * 1024) throw new Error('Choose a CSV file no larger than 1 MB.');
      const data = await api(`/classes/${id}/official-results`, { method: 'POST', body: { csv: await officialFile.text() } });
      setOfficialResult(data);
      setOfficialPreview(null);
      await loadClass();
      return data;
    }, (data) => ({ title: 'Official results saved', text: `${data.imported} recorded, ${data.rejected.length} require attention.` }));
  };

  const downloadTemplate = () => run(async () => {
    const blob = await api('/import/template', { responseType: 'blob' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'go-certify-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  });

  const previewCsv = () => run(async () => {
    if (!file || file.size > 1024 * 1024) throw new Error('Choose a CSV file no larger than 1 MB.');
    const data = await api('/import/preview', { method: 'POST', body: { csv: await file.text(), classId: id } });
    setResult(null);
    setPreview(data.rows);
    return data;
  }, (data) => ({
    title: 'Preview ready',
    text: `${data.rows.filter((row) => !row.error).length} ready, ${data.rows.filter((row) => row.error).length} require attention.`,
  }));

  const importCsv = (event) => {
    event.preventDefault();
    if (!preview) {
      setError('Preview the file before importing.');
      return;
    }
    run(async () => {
      if (!file || file.size > 1024 * 1024) throw new Error('Choose a CSV file no larger than 1 MB.');
      const data = await api('/import', { method: 'POST', body: { csv: await file.text(), classId: id } });
      setResult(data);
      setPreview(null);
      await loadClass();
      return data;
    }, (data) => ({ title: 'Import complete', text: `${data.imported} added, ${data.rejected.length} require attention.` }));
  };

  const downloadRejected = (rejected) => {
    const rows = [['row', 'reason'], ...rejected.map((item) => [item.row, item.reason])];
    const blob = new Blob([rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'go-certify-import-errors.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const assignCode = (event) => {
    event.preventDefault();
    const label = codeBind?.type === 'its' ? 'certification' : 'practice';
    run(async () => {
      await api(`/classes/${id}/codes`, {
        method: 'POST',
        body: {
          email: codeBind.student.email,
          codeType: codeBind.type,
          ...(codeBind.type === 'gmetrix' ? { code: bindCode } : {}),
        },
      });
      setCodeBind(null);
      setBindCode('');
      await loadClass();
    }, { title: 'Code assigned', text: `The ${label} code is now on this student's account.` });
  };

  const releaseVouchers = async () => {
    if (!classroom?.voucherHeld) return;
    const confirmed = await confirmAction({
      title: 'Return unused vouchers',
      text: `Return ${classroom.voucherHeld} unused ${classroom.voucherHeld === 1 ? 'voucher' : 'vouchers'} to the shared pool? Another class can reserve them.`,
      confirmText: 'Return to pool',
    });
    if (!confirmed) return;
    await run(async () => {
      const result = await api(`/classes/${id}/vouchers/release`, { method: 'POST', body: {} });
      await loadClass();
      await notifySuccess('Vouchers returned', `${result.released} unused ${result.released === 1 ? 'voucher is' : 'vouchers are'} back in the shared pool.`);
    });
  };

  const assignReserved = async () => {
    if (!classroom?.voucherHeld || classroom.archived) return;
    const confirmed = await confirmAction({
      title: 'Assign reserved codes',
      text: `Give the ${classroom.voucherHeld} reserved exam ${classroom.voucherHeld === 1 ? 'voucher' : 'vouchers'} to students who do not have an exam code yet? The ones closest to expiring are used first.`,
      confirmText: 'Assign codes',
    });
    if (!confirmed) return;
    await run(async () => {
      const result = await api(`/classes/${id}/vouchers/assign`, { method: 'POST', body: {} });
      await loadClass();
      const leftover = result.remaining
        ? ` ${result.remaining} reserved ${result.remaining === 1 ? 'voucher stays' : 'vouchers stay'} with this class.`
        : '';
      await notifySuccess('Codes assigned', `${result.assigned} exam ${result.assigned === 1 ? 'code was' : 'codes were'} given to students.${leftover}`);
    });
  };

  const updateCode = async (action) => {
    const confirmed = await confirmAction(action === 'replace'
      ? { title: 'Replace code', text: 'The earlier attempt stays on record. The current result is cleared for the new code, and the previous code stays out of the change history.', confirmText: 'Replace code' }
      : { title: 'Revoke code', text: 'The student will no longer see this code. An exam voucher returns to the shared pool for another class.', confirmText: 'Revoke code' });
    if (!confirmed) return;
    run(async () => {
      await api(`/assignments/${codeEdit.id}/code`, {
        method: 'POST', body: { action, reason: codeReason, ...(action === 'replace' ? { code: replacementCode } : {}) },
      });
      setCodeEdit(null);
      setReplacementCode('');
      setCodeReason('');
      setHistory(null);
      await loadClass();
    }, action === 'replace'
      ? { title: 'Code updated', text: 'The replacement code is now assigned.' }
      : { title: 'Code revoked', text: 'The student can no longer see this code. An unused exam voucher is back in the shared pool.' });
  };

  if (!panels[panel]) return <Navigate to={`/manage/classes/${id}`} replace />;
  const archived = classroom?.archived;
  const visibleStudents = students.filter((student) => {
    if (rosterFilter === 'highlighted') return student.email === highlightedStudent;
    if (rosterFilter === 'review') return student.reviewStatus === 'submitted';
    if (rosterFilter === 'missing') return !student.certificationAssigned;
    if (rosterFilter === 'practice') return student.practiceAssigned && !student.practiceCompleted;
    return true;
  });
  const destinations = directory.filter((item) => item.id !== id && !item.archived && classroom && item.examType === classroom.examType);
  const filterMessage = {
    highlighted: highlightedStudent ? `No roster row matches ${highlightedStudent}.` : 'No students are enrolled in this class.',
    review: 'No results are waiting for review.',
    missing: 'Every enrolled student has an exam code.',
    practice: 'No assigned practice codes are still open.',
    all: 'No students are enrolled in this class.',
  }[rosterFilter];
  const visibleEmails = visibleStudents.map((student) => student.email);
  const allVisibleSelected = visibleEmails.length > 0 && visibleEmails.every((email) => selectedEmails.includes(email));
  const toggleVisible = () => setSelectedEmails((current) => (
    allVisibleSelected ? current.filter((email) => !visibleEmails.includes(email)) : [...new Set([...current, ...visibleEmails])]
  ));
  const rosterColumns = [
    { key: 'pick', label: (
      <input className="form-check-input" type="checkbox" aria-label="Select all students in this list" checked={allVisibleSelected}
        disabled={archived || visibleEmails.length === 0} onChange={toggleVisible} />
    ), render: (student) => (
      <input className="form-check-input" type="checkbox" aria-label={`Select ${student.email}`} checked={selectedEmails.includes(student.email)}
        disabled={archived} onChange={() => setSelectedEmails((current) => (
          current.includes(student.email) ? current.filter((email) => email !== student.email) : [...current, student.email]
        ))} />
    ) },
    { key: 'name', label: 'Student', uppercase: true, render: (student) => personName(student.firstName, student.lastName) },
    { key: 'email', label: 'Email', render: (student) => student.email },
    { key: 'practice', label: 'Practice', render: (student) => (
      <CodeMark assigned={student.practiceAssigned} revoked={student.practiceStatus === 'revoked'} label="Practice code" />
    ) },
    { key: 'certification', label: 'Certification', render: (student) => (
      <CodeMark assigned={student.certificationAssigned} revoked={student.certificationStatus === 'revoked'} label="Exam code" />
    ) },
    { key: 'result', label: 'Result', render: (student) => !student.certificationAssigned ? 'Not applicable' : (
      <span>
        <span className={`status-chip ${student.reviewStatus === 'verified' ? 'status-chip-ok' : student.reviewStatus === 'needs_correction' ? 'status-chip-alert' : student.reviewStatus === 'submitted' ? 'status-chip-wait' : ''}`}>
          {student.result ? `${Number.isInteger(student.score) ? `${student.score} · ` : ''}${student.result} / ${student.reviewStatus.replace('_', ' ')}` : 'Not reported'}
        </span>
        {student.officialResult && <span className="form-hint">Official: {student.officialResult === 'passed' ? 'Passed' : 'Failed'}</span>}
        {student.attemptCount > 1 && <span className="form-hint">{student.attemptCount} attempts</span>}
      </span>
    ) },
    { key: 'actions', label: 'Actions', render: (student) => <div className="row-actions">
      {student.reviewStatus === 'submitted' && <>
        <RowAction label="Verify result" className="row-action-ok" disabled={busy} onClick={() => reviewResult(student, 'verified')}><Check {...rowIcon} /></RowAction>
        <RowAction label="Needs correction" disabled={busy} onClick={() => reviewResult(student, 'needs_correction')}><MessageSquareWarning {...rowIcon} /></RowAction>
      </>}
      {student.practiceAssigned
        ? <RowAction label="View practice code" className="row-action-view" disabled={busy} onClick={() => {
          setCodeEdit({ student, type: 'practice', id: student.practiceId }); setReplacementCode(''); setCodeReason(''); setHistory(null);
        }}><BookOpen {...rowIcon} /></RowAction>
        : <RowAction label="Add practice code" className="row-action-add" disabled={busy || archived} onClick={() => { setCodeBind({ student, type: 'gmetrix' }); setBindCode(''); }}><BookPlus {...rowIcon} /></RowAction>}
      {student.certificationAssigned
        ? <RowAction label="View exam code" className="row-action-view" disabled={busy} onClick={() => {
          setCodeEdit({ student, type: 'certification', id: student.assignmentId }); setReplacementCode(''); setCodeReason(''); setHistory(null);
        }}><Award {...rowIcon} /></RowAction>
        : <RowAction label="Add exam code" className="row-action-add" disabled={busy || archived} onClick={() => { setCodeBind({ student, type: 'its' }); setBindCode(''); }}><BadgePlus {...rowIcon} /></RowAction>}
      <RowAction label="Move student" disabled={busy || archived} onClick={() => {
        setTransferEmail(student.email);
        setTargetClassId('');
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        document.getElementById('move-student')?.scrollIntoView({ behavior: motion, block: 'start' });
      }}><ArrowRightLeft {...rowIcon} /></RowAction>
      <RowAction label="Remove student" className="row-action-danger" disabled={busy || archived} onClick={() => { setRemoveError(''); setRemovePassword(''); setRemoveTarget(student); }}><UserMinus {...rowIcon} /></RowAction>
      {student.certificationAssigned && student.certificationStatus !== 'revoked' && <RowAction label={archived ? 'Archived classes cannot be changed.' : 'Record a score or tag passed or failed'} disabled={busy || archived} onClick={() => { setScoreInput(Number.isInteger(student.score) ? String(student.score) : ''); setTagTarget(student); }}><Tag {...rowIcon} /></RowAction>}
    </div> },
  ];

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">CLASS</p>
        <h1>{classroom ? `${classroom.year} - ${classroom.section}` : 'Class'}</h1>
        <p>{classroom ? `${examName}${archived ? ' · Archived' : ' · Active'} · Lead teacher: ${classroom.teacherEmail || 'Unavailable'}${Number.isInteger(classroom.totalScore) ? ` · Passing score ${classroom.passingScore} of ${classroom.totalScore}` : ''}${classroom.voucherHeld ? ` · ${classroom.voucherHeld} exam vouchers reserved` : ''}` : 'Open one class at a time.'}</p>
        <div className="roster-clear-actions">
          <Link className="command-button command-button-quiet" to="/manage">Back to classes</Link>
          {classroom?.voucherHeld > 0 && !archived && <button type="button" className="command-button" disabled={busy} onClick={assignReserved}><BadgePlus {...rowIcon} /> Assign reserved codes</button>}
          {classroom?.voucherHeld > 0 && <button type="button" className="command-button" disabled={busy} onClick={releaseVouchers}><Undo2 {...rowIcon} /> Return unused vouchers</button>}
        </div>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && <LoadingScreen label="Loading class" />}
      {missing && <p>That class is unavailable or you do not have access to it.</p>}
      {classroom && <>
        <nav className="class-tabs" aria-label="Class sections">
          {Object.entries(panels).map(([key, label]) => (
            <NavLink key={key} className="class-tab" end={key === 'roster'}
              to={key === 'roster' ? `/manage/classes/${id}` : `/manage/classes/${id}/${key}`}>{label}</NavLink>
          ))}
        </nav>
        {panel === 'roster' && <>
          <section className="workspace-card">
            <h2>Add a roster from CSV</h2>
            <p className="form-hint">Use this before codes arrive. It enrolls emails only and does not assign or remove codes.</p>
            <button type="button" className="command-button" disabled={busy} onClick={() => downloadNamed(`/classes/${id}/roster-template`, 'go-certify-roster-template.csv')}>Download roster template</button>
            <form className="workspace-form" onSubmit={importRoster}>
              <label className="form-label" htmlFor="roster-file">Roster CSV</label>
              <input id="roster-file" className="form-control form-input" type="file" accept=".csv,text/csv" disabled={archived}
                onChange={(event) => { setRosterFile(event.target.files[0] || null); setRosterPreview(null); }} />
              <div className="workspace-form-actions">
                <button type="button" className="result-button" disabled={busy || archived} onClick={previewRoster}>Preview roster</button>
                <button className="command-button" type="submit" disabled={busy || archived || !rosterPreview}>Import roster</button>
              </div>
              {rosterPreview && <DataTable label="Roster preview" columns={[
                { key: 'row', label: 'Row', render: (row) => row.row },
                { key: 'email', label: 'Student', render: (row) => row.email },
                { key: 'status', label: 'Status', render: (row) => row.error || 'Ready' },
              ]} rows={rosterPreview} rowKey={(row) => row.row} />}
            </form>
          </section>
          <section className="workspace-card filter-panel">
            <h2>Roster</h2>
            <p className="form-hint">{archived ? 'Archived classes cannot accept new students or code changes.' : 'Add one student here, then use Add practice code or Add exam code on their row.'}</p>
            <div className="admin-create-form">
              <div><label className="form-label" htmlFor="roster-filter">Show</label>
                <select id="roster-filter" className="form-control form-input" value={rosterFilter} onChange={(event) => setRosterFilter(event.target.value)}>
                  <option value="all">All students</option>
                  <option value="review">Awaiting review</option>
                  <option value="missing">Missing exam code</option>
                  <option value="practice">Practice not complete</option>
                  {highlightedStudent && <option value="highlighted">From your update</option>}
                </select></div>
            </div>
            <form className="admin-create-form" onSubmit={addStudent}>
              <div><label className="form-label" htmlFor="roster-email">Student UA email</label>
                <input id="roster-email" className="form-control form-input" type="email" required maxLength={254}
                  value={studentEmail} onChange={(event) => setStudentEmail(event.target.value)} placeholder="student@ua.edu.ph" disabled={archived} /></div>
              <button className="action-button action-button-inline" type="submit" disabled={busy || archived}>Add student</button>
            </form>
          </section>
          <section className="workspace-card table-panel">
            <h2>Enrolled students</h2>
            <p className="form-hint">Select students to take back codes that were given out by mistake, or remove every active practice code, exam code, or both in this class. Exam vouchers return to the shared pool.</p>
            <div className="roster-clear-actions">
              <button type="button" className="result-button" disabled={busy || archived || selectedEmails.length === 0} onClick={() => openClearCodes('selected')}>Remove selected codes</button>
              <button type="button" className="result-button" disabled={busy || archived} onClick={() => openClearCodes('all')}>Remove all codes</button>
            </div>
            <DataTable label="Class roster" columns={rosterColumns} rows={visibleStudents} rowKey={(student) => student.email}
              emptyMessage={filterMessage} />
          </section>
          <section className="workspace-card" id="move-student">
            <h2>Move a student</h2>
            <p className="form-hint">The destination must be an active class with the same certification. Codes move with the student and stay out of the audit note.</p>
            <form className="admin-create-form" onSubmit={moveStudent}>
              <div><label className="form-label" htmlFor="transfer-student">Student</label>
                <select id="transfer-student" className="form-control form-input" required value={transferEmail} disabled={archived}
                  onChange={(event) => setTransferEmail(event.target.value)}>
                  <option value="">Select a student</option>
                  {students.map((student) => <option key={student.email} value={student.email}>{personName(student.firstName, student.lastName, student.email)}</option>)}
                </select></div>
              <div><label className="form-label" htmlFor="transfer-class">Destination class</label>
                <select id="transfer-class" className="form-control form-input" required value={targetClassId} disabled={archived}
                  onChange={(event) => setTargetClassId(event.target.value)}>
                  <option value="">Select a class</option>
                  {destinations.map((item) => <option key={item.id} value={item.id}>{item.year} - {item.section}</option>)}
                </select></div>
              <button className="action-button action-button-inline" type="submit" disabled={busy || archived || destinations.length === 0}>Move student</button>
            </form>
            {destinations.length === 0 && <p className="form-hint">Create another active class for this certification before moving a student.</p>}
          </section>
        </>}
        {panel === 'teachers' && <section className="workspace-card">
          <h2>Teachers</h2>
          <p className="form-hint">Owner: {classroom.teacherEmail || 'Unavailable'}</p>
          {classroom.teachers.length === 0 ? <p>No co-teachers are assigned.</p> : (
            <ul className="staff-list">{classroom.teachers.map((email) => (
              <li key={email}><span>{email}</span>
                {classroom.canManageTeachers && <RowAction label={`Remove ${email}`} className="row-action-danger" disabled={busy} onClick={() => removeTeacher(email)}><UserMinus {...rowIcon} /></RowAction>}
              </li>
            ))}</ul>
          )}
          {classroom.canManageTeachers ? <form className="admin-create-form" onSubmit={updateTeacher}>
            <div><label className="form-label" htmlFor="class-teacher">Approved teacher email</label>
              <input id="class-teacher" className="form-control form-input" type="email" required maxLength={254}
                value={teacherEmail} onChange={(event) => setTeacherEmail(event.target.value)} placeholder="teacher@ua.edu.ph" /></div>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>Add teacher</button>
          </form> : <p className="form-hint">Only the class owner or an administrator can change the teacher list.</p>}
        </section>}
        {panel === 'import' && <section className="workspace-card workspace-card--form">
          <h2>Import codes</h2>
          <p>Upload one row per student and code. Use <strong>gmetrix</strong> for practice or <strong>its</strong> for certification.</p>
          <button type="button" className="command-button" disabled={busy} onClick={downloadTemplate}>Download CSV template</button>
          <p className="form-hint">Columns: student_email, code_type, code. Maximum 500 rows or 1 MB. <Link to="/manage/imports">View import history</Link></p>
          <form onSubmit={importCsv} className="workspace-form">
            <label className="form-label" htmlFor="csv-file">CSV file</label>
            <input id="csv-file" className="form-control form-input" type="file" accept=".csv,text/csv" required disabled={archived}
              onChange={(event) => { setFile(event.target.files[0] || null); setPreview(null); }} />
            <div className="workspace-form-actions">
              <button type="button" className="result-button" disabled={busy || archived} onClick={previewCsv}>Preview file</button>
            </div>
            {preview && <DataTable label="Import preview" columns={[
              { key: 'row', label: 'Row', render: (row) => row.row },
              { key: 'email', label: 'Student', render: (row) => row.email },
              { key: 'type', label: 'Type', render: (row) => row.codeType },
              { key: 'status', label: 'Status', render: (row) => row.error || 'Ready' },
            ]} rows={preview} rowKey={(row) => row.row} />}
            {result?.rejected.length > 0 && <div className="import-results">
              <h3>Rows requiring attention</h3>
              <ul>{result.rejected.map((item) => <li key={item.row}>Row {item.row}: {item.reason}</li>)}</ul>
              <button type="button" className="command-button" onClick={() => downloadRejected(result.rejected)}>Download error report</button>
            </div>}
            <div className="workspace-form-actions">
              <button className="action-button" type="submit" disabled={busy || archived || !preview}>Import assignments<span className="button-arrow" aria-hidden="true" /></button>
            </div>
          </form>
        </section>}
        {panel === 'import' && <section className="workspace-card workspace-card--form">
          <h2>Import official results</h2>
          <p>Record a staff result beside the student’s self-report. This does not change the reported result or the review status.</p>
          <button type="button" className="command-button" disabled={busy} onClick={() => downloadNamed(`/classes/${id}/official-template`, 'go-certify-official-results.csv')}>Download results template</button>
          <p className="form-hint">Columns: student_email, official_result, attempt_date. Use passed or failed. The date may be left blank.</p>
          <form onSubmit={importOfficial} className="workspace-form">
            <label className="form-label" htmlFor="official-file">Results CSV</label>
            <input id="official-file" className="form-control form-input" type="file" accept=".csv,text/csv" disabled={archived}
              onChange={(event) => { setOfficialFile(event.target.files[0] || null); setOfficialPreview(null); }} />
            <div className="workspace-form-actions">
              <button type="button" className="result-button" disabled={busy || archived} onClick={previewOfficial}>Preview results</button>
            </div>
            {officialPreview && <DataTable label="Official results preview" columns={[
              { key: 'row', label: 'Row', render: (row) => row.row },
              { key: 'email', label: 'Student', render: (row) => row.email },
              { key: 'result', label: 'Official result', render: (row) => row.officialResult || '—' },
              { key: 'status', label: 'Status', render: (row) => row.error || 'Ready' },
            ]} rows={officialPreview} rowKey={(row) => row.row} />}
            {officialResult?.rejected.length > 0 && <div className="import-results">
              <h3>Rows requiring attention</h3>
              <ul>{officialResult.rejected.map((item) => <li key={item.row}>Row {item.row}: {item.reason}</li>)}</ul>
            </div>}
            <div className="workspace-form-actions">
              <button className="action-button" type="submit" disabled={busy || archived || !officialPreview}>Save official results<span className="button-arrow" aria-hidden="true" /></button>
            </div>
          </form>
        </section>}
      </>}
      <Modal show={clearOpen} onHide={() => !busy && setClearOpen(false)} centered className="management-modal">
        <form onSubmit={confirmClearCodes}>
          <Modal.Header closeButton><Modal.Title>Remove codes</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">{clearScope === 'all'
              ? 'Remove active codes from every student in this class. Students will no longer see them. Exam vouchers return to this class.'
              : `Remove active codes from ${selectedEmails.length} selected ${selectedEmails.length === 1 ? 'student' : 'students'}. Exam vouchers return to this class.`}</p>
            <fieldset className="clear-code-choices">
              <legend className="form-label">Codes to remove</legend>
              <label className="form-check"><input className="form-check-input" type="checkbox" checked={clearPractice} disabled={busy} onChange={(event) => setClearPractice(event.target.checked)} /> Practice codes</label>
              <label className="form-check"><input className="form-check-input" type="checkbox" checked={clearExam} disabled={busy} onChange={(event) => setClearExam(event.target.checked)} /> Exam codes</label>
            </fieldset>
            <label className="form-label" htmlFor="clear-code-reason">Reason</label>
            <textarea id="clear-code-reason" className="form-control form-input" required minLength={3} maxLength={500} value={clearReason} disabled={busy}
              onChange={(event) => setClearReason(event.target.value)} />
            <label className="form-label" htmlFor="clear-code-password">Your password</label>
            <input id="clear-code-password" className="form-control form-input" type="password" required maxLength={128}
              autoComplete="current-password" value={clearPassword} disabled={busy}
              onChange={(event) => setClearPassword(event.target.value)} />
            {clearError && <p className="form-error" role="alert">{clearError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setClearOpen(false)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Removing...' : 'Remove codes'}</button>
          </Modal.Footer>
        </form>
      </Modal>
      <Modal show={!!removeTarget} onHide={() => !busy && setRemoveTarget(null)} centered className="management-modal">
        {removeTarget && <form onSubmit={confirmRemove}>
          <Modal.Header closeButton><Modal.Title>Remove student</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">Remove {removeTarget.email} from this class? Assigned practice and exam codes for this class are removed with the student. Enter your password to confirm.</p>
            <label className="form-label" htmlFor="remove-student-password">Your password</label>
            <input id="remove-student-password" className="form-control form-input" type="password" required maxLength={128}
              autoComplete="current-password" value={removePassword} disabled={busy}
              onChange={(event) => setRemovePassword(event.target.value)} />
            {removeError && <p className="form-error" role="alert">{removeError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setRemoveTarget(null)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Removing...' : 'Remove student'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!codeBind} onHide={() => !busy && setCodeBind(null)} centered className="management-modal">
        {codeBind && <>
          <Modal.Header closeButton><Modal.Title>Add {codeBind.type === 'its' ? 'exam' : 'practice'} code</Modal.Title></Modal.Header>
          <Modal.Body>
            <form id="assign-code-form" onSubmit={assignCode}>
              <p className="form-hint">This code is saved for {codeBind.student.email} in this class. The student is notified in the app.</p>
              {codeBind.type === 'its' ? <p className="form-hint">The exam voucher reserved for this class that expires soonest is used. It cannot be taken from another class.</p> : <>
                <label className="form-label" htmlFor="assign-code">Code</label>
                <input id="assign-code" className="form-control form-input" required maxLength={512} value={bindCode}
                  onChange={(event) => setBindCode(event.target.value)} autoComplete="off" disabled={archived || busy} />
              </>}
            </form>
          </Modal.Body>
          <Modal.Footer>
            <button className="action-button action-button-inline" type="submit" form="assign-code-form" disabled={busy || archived}>Assign code</button>
          </Modal.Footer>
        </>}
      </Modal>
      <Modal show={!!codeEdit} onHide={() => !busy && setCodeEdit(null)} centered className="management-modal">
        {codeEdit && <>
          <Modal.Header closeButton><Modal.Title>Manage {codeEdit.type} code</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">{codeEdit.student.email}. Do not include codes in the reason.</p>
            {(() => {
              const revoked = (codeEdit.type === 'practice' ? codeEdit.student.practiceStatus : codeEdit.student.certificationStatus) === 'revoked';
              const current = revoked ? '' : (codeEdit.type === 'practice' ? codeEdit.student.practiceCode : codeEdit.student.certificationCode);
              return <div className="current-code">
                <span>Current {codeEdit.type} code</span>
                {revoked ? <p>This code was revoked and is no longer shown.</p> : <code>{current || 'Unavailable'}</code>}
                <small>{revoked ? 'An exam voucher from this code is back in the shared pool, so another class can reserve it.' : 'Visible only to staff who can manage this class.'}</small>
                {!revoked && <button type="button" className="text-button" disabled={!current} onClick={() => {
                  if (!current) return;
                  navigator.clipboard.writeText(current).then(() => notifySuccess('Code copied', 'The current code is on your clipboard.'))
                    .catch(() => notifyError('Select the code and copy it manually.', 'Unable to copy'));
                }}>Copy current code</button>}
              </div>;
            })()}
            <label className="form-label" htmlFor="replacement-code">Replacement code</label>
            {codeEdit.type !== 'practice' && <p className="form-hint">Leave this blank to use the exam voucher reserved for this class that expires soonest.</p>}
            <input id="replacement-code" className="form-control form-input" maxLength={512} value={replacementCode}
              onChange={(event) => setReplacementCode(event.target.value)} autoComplete="off" disabled={archived} />
            <label className="form-label management-field-label" htmlFor="code-reason">Reason for change</label>
            <input id="code-reason" className="form-control form-input" maxLength={500} value={codeReason}
              onChange={(event) => setCodeReason(event.target.value)} disabled={archived} />
            {history && (history.length === 0 ? <p>No changes recorded yet.</p> : <ul className="staff-list">
              {history.map((event, index) => <li key={`${event.at}-${index}`}><span>
                {event.type.replace('_', ' ')}{event.result && ` / ${Number.isInteger(event.score) ? `${event.score} ` : ''}${event.result}`}
                {event.previousResult && ` / previous result: ${event.previousResult} (${event.previousReviewStatus})`}
                {event.reason && ` / ${event.reason}`}<br />{event.actor} / {new Date(event.at).toLocaleString()}
              </span></li>)}
            </ul>)}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="text-button" disabled={busy} onClick={() => run(async () => {
              const data = await api(`/assignments/${codeEdit.id}/history`);
              setHistory(data.events);
            })}>View history</button>
            <button type="button" className="result-button" disabled={busy || archived} onClick={() => updateCode('replace')}>Replace code</button>
            <button type="button" className="result-button" disabled={busy || archived ||
              (codeEdit.type === 'practice' ? codeEdit.student.practiceStatus : codeEdit.student.certificationStatus) === 'revoked'}
              onClick={() => updateCode('revoke')}>Revoke code</button>
          </Modal.Footer>
        </>}
      </Modal>
      <Modal show={!!tagTarget} onHide={() => !busy && setTagTarget(null)} centered className="management-modal">
        {tagTarget && <>
          <Modal.Header closeButton><Modal.Title>Record result</Modal.Title></Modal.Header>
          <Modal.Body>
            <p>Record a score for {personName(tagTarget.firstName, tagTarget.lastName, tagTarget.email)}, or tag an official result.</p>
            <form onSubmit={saveScore}>
              <label className="form-label" htmlFor="staff-score">Exam score</label>
              <input id="staff-score" className="form-control form-input" type="number" inputMode="numeric" min="0" max={classroom?.totalScore || 100000} step="1"
                value={scoreInput} disabled={busy || !Number.isInteger(classroom?.totalScore)}
                onChange={(event) => setScoreInput(event.target.value)} />
              <p className="form-hint">{Number.isInteger(classroom?.totalScore) ? `Enter 0 through ${classroom.totalScore}. Passing score is ${classroom.passingScore}. Saving replaces the score and calculates Passed or Failed.` : 'Set the class total and passing score before recording a score.'}</p>
              <button className="action-button action-button-inline" type="submit" disabled={busy || !Number.isInteger(classroom?.totalScore)}>{busy ? 'Saving...' : 'Save score'}</button>
            </form>
            <p className="form-hint">An official tag stays beside the score. It does not change the score or the calculated result.</p>
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setTagTarget(null)}>Cancel</button>
            <div className="result-choice">
              <button type="button" className="result-button" aria-pressed={tagTarget.officialResult === 'failed'} disabled={busy || tagTarget.officialResult === 'failed'} onClick={() => tagResult('failed')}>{busy ? 'Saving...' : 'Failed'}</button>
              <button type="button" className="result-button" aria-pressed={tagTarget.officialResult === 'passed'} disabled={busy || tagTarget.officialResult === 'passed'} onClick={() => tagResult('passed')}>{busy ? 'Saving...' : 'Passed'}</button>
            </div>
          </Modal.Footer>
        </>}
      </Modal>
    </div>
  );
}
