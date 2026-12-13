import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CountUp from '../components/CountUp';
import LoadingScreen from '../components/LoadingScreen';
import { useAuth } from '../AuthContext';
import { api } from '../services/api';
import { confirmAction, notifyError, notifySuccess } from '../services/feedback';

const PHILIPPINE_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

export default function Dashboard() {
  const { user, setUser, refresh } = useAuth();
  const [searchParams] = useSearchParams();
  const focus = searchParams.get('focus');
  const [assignments, setAssignments] = useState([]);
  const [revealed, setRevealed] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');
  const [attemptDates, setAttemptDates] = useState({});
  const [scores, setScores] = useState({});

  useEffect(() => {
    document.title = 'GO CERTIFY - My Codes';
    const controller = new AbortController();
    api('/assignments', { signal: controller.signal }).then((result) => {
      setAssignments(result.assignments);
    }).catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(requestError.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!focus) return undefined;
    const card = document.getElementById(`code-${focus}`);
    card?.scrollIntoView({ block: 'center' });
    return undefined;
  }, [focus, assignments]);

  const copyCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      await notifySuccess('Code copied', 'The code is on your clipboard.');
    } catch (copyError) {
      console.error('Unable to copy the code:', copyError);
      await notifyError('Select the code and copy it manually.', 'Unable to copy');
    }
  };

  const submitScore = async (assignment) => {
    const raw = scores[assignment.id] ?? (Number.isInteger(assignment.score) ? String(assignment.score) : '');
    const score = Number(raw);
    if (!Number.isInteger(assignment.totalScore) || !Number.isInteger(assignment.passingScore)) return;
    if (raw === '' || !Number.isInteger(score) || score < 0 || score > assignment.totalScore) {
      const text = `Enter a whole number from 0 through ${assignment.totalScore}.`;
      setError(text);
      await notifyError(text, 'Check the score');
      return;
    }
    const outcome = score >= assignment.passingScore ? 'Passed' : 'Failed';
    const confirmed = await confirmAction({
      title: 'Confirm your score',
      text: `You entered ${score} out of ${assignment.totalScore}. The passing score for this class is ${assignment.passingScore}, so this result is ${outcome}. Submit only if this score is correct.`,
      confirmText: 'Submit score',
    });
    if (!confirmed) return;
    setError('');
    setSaving(assignment.id);
    try {
      const saved = await api(`/assignments/${assignment.id}/result`, {
        method: 'PATCH', body: { score, attemptDate: attemptDates[assignment.id] ?? assignment.attemptDate?.slice(0, 10) ?? '' },
      });
      setAssignments((current) => current.map((item) => item.id === assignment.id ? { ...item, ...saved } : item));
      setScores((current) => ({ ...current, [assignment.id]: String(saved.score) }));
      await notifySuccess('Score submitted', `Your score of ${saved.score} out of ${assignment.totalScore} was submitted as ${saved.result === 'passed' ? 'Passed' : 'Failed'}. Your teacher will review it.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to save that score.';
      setError(text);
      await notifyError(text, 'Score not saved');
    } finally {
      setSaving('');
    }
  };

  const markPractice = async (assignment, completed) => {
    setError('');
    setSaving(assignment.id);
    try {
      const saved = await api(`/assignments/${assignment.id}/practice`, { method: 'PATCH', body: { completed } });
      setAssignments((current) => current.map((item) => item.id === assignment.id ? { ...item, ...saved } : item));
      await notifySuccess(completed ? 'Practice marked complete' : 'Practice marked open', 'Your teacher can see this on the class roster.');
    } catch (requestError) {
      const text = requestError.message || 'Unable to update practice.';
      setError(text);
      await notifyError(text, 'Practice not updated');
    } finally {
      setSaving('');
    }
  };

  const applyAsTeacher = async () => {
    setError('');
    setSaving('application');
    try {
      const response = await api('/teacher-application', { method: 'POST', body: {} });
      setUser(response.user);
      await notifySuccess('Application submitted', 'An administrator will review your request for teacher access.');
    } catch (requestError) {
      const text = requestError.message || 'Unable to submit your application.';
      setError(text);
      await notifyError(text, 'Application not submitted');
    } finally {
      setSaving('');
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">YOUR STUDENT ACCESS</p>
        <h1>My codes</h1>
        <p>Practice and exam codes assigned to {user.email}.</p>
      </header>
      {(user.role === 'teacher' || user.role === 'admin') && (
        <p><Link className="text-link" to="/manage">Open staff workspace</Link></p>
      )}
      {loading && <LoadingScreen label="Loading your codes" />}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loading && !error && (
        <div className="report-stats class-overview">
          <div className="workspace-card"><span>Codes available</span><CountUp value={assignments.length} /></div>
          <div className="workspace-card"><span>Results not reported</span><CountUp value={assignments.filter((item) => item.codeType === 'its' && !item.result).length} /></div>
          <div className="workspace-card"><span>Results verified</span><CountUp value={assignments.filter((item) => item.reviewStatus === 'verified').length} /></div>
        </div>
      )}
      {!loading && !error && assignments.length === 0 && (
        <div className="workspace-card">
          <h2>No codes assigned yet</h2>
          <p>Contact your teacher if you are expecting a practice or exam code.</p>
        </div>
      )}
      {Array.from(assignments.reduce((groups, assignment) => {
        const name = assignment.className || 'Class unavailable';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(assignment);
        return groups;
      }, new Map())).map(([className, group]) => (
        <section key={className} className="class-code-section">
          <header className="class-code-heading">
            <p className="eyebrow">Your class</p>
            <h2>{className}</h2>
          </header>
          <div className="code-columns">
            {[['GMetrix', 'gmetrix'], ['ITS', 'its']].map(([columnLabel, codeType]) => {
              const column = group.filter((item) => item.codeType === codeType);
              return (
                <div key={codeType} className="code-column">
                  <h3 className="code-column-title">{columnLabel}</h3>
                  {column.length === 0 && <p className="form-hint code-column-empty">{codeType === 'gmetrix' ? 'No practice code yet.' : 'No exam code yet.'}</p>}
                  {column.map((assignment) => {
              const shown = revealed[assignment.id];
              const masked = assignment.code.length <= 4 ? '••••' : `${'•'.repeat(Math.min(12, assignment.code.length - 4))}${assignment.code.slice(-4)}`;
              return (
          <article className={`workspace-card code-card${focus === assignment.id ? ' is-focused' : ''}`} id={`code-${assignment.id}`} key={assignment.id}>
            <p className={assignment.codeType === 'gmetrix' ? 'code-badge code-badge-practice' : 'code-badge code-badge-exam'}>
              {assignment.codeType === 'gmetrix' ? 'Practice' : 'Exam'}
            </p>
            <h2>{assignment.examName}</h2>
            {assignment.reviewStatus === 'needs_correction' && (
              <p className="status-banner" role="status">Your teacher asked you to correct this score. Update it and submit again.</p>
            )}
            <p className="code-value">{shown ? assignment.code : masked}</p>
            <div className="result-actions">
              <button type="button" className="text-button" onClick={() => setRevealed((current) => ({ ...current, [assignment.id]: !shown }))}>{shown ? 'Hide code' : 'Show code'}</button>
              <button type="button" className="text-button" onClick={() => copyCode(assignment.code)}>Copy code</button>
            </div>
            {assignment.codeType === 'gmetrix' && (
              <div className="result-controls">
                <p>Practice: <strong>{assignment.practiceCompleted ? 'Complete' : 'Not marked complete'}</strong></p>
                <button type="button" className="result-button" disabled={Boolean(saving)}
                  onClick={() => markPractice(assignment, !assignment.practiceCompleted)}>
                  {assignment.practiceCompleted ? 'Mark practice open' : 'Mark practice complete'}
                </button>
              </div>
            )}
            {assignment.codeType === 'gmetrix' && (
              <ol className="code-steps">
                <li>Sign in to your GMetrix account.</li>
                <li>Activate this code.</li>
                <li>Select this certification on the GMetrix dashboard.</li>
              </ol>
            )}
            {assignment.codeType === 'its' && (
              <div className="result-controls">
                <p>Your score: <strong>{Number.isInteger(assignment.score) ? `${assignment.score}${Number.isInteger(assignment.totalScore) ? ` / ${assignment.totalScore}` : ''}` : 'Not reported'}</strong></p>
                <p>Result: <strong>{assignment.result === 'passed' ? 'Passed' : assignment.result === 'failed' ? 'Failed' : 'Not reported'}</strong></p>
                {assignment.reviewStatus && <p>Review: <strong>{assignment.reviewStatus.replace('_', ' ')}</strong></p>}
                {assignment.officialResult && <p>Official record: <strong>{assignment.officialResult === 'passed' ? 'Passed' : 'Failed'}</strong>{assignment.officialAttemptDate ? ` · ${assignment.officialAttemptDate.slice(0, 10)}` : ''}</p>}
                {Number.isInteger(assignment.totalScore) && Number.isInteger(assignment.passingScore) ? (
                  <>
                    <p>Passing score: <strong>{assignment.passingScore} out of {assignment.totalScore}</strong></p>
                    <label className="form-label" htmlFor={`exam-score-${assignment.id}`}>Final score</label>
                    <input id={`exam-score-${assignment.id}`} className="form-control form-input" type="number" inputMode="numeric"
                      min="0" max={assignment.totalScore} step="1"
                      value={scores[assignment.id] ?? (Number.isInteger(assignment.score) ? String(assignment.score) : '')}
                      onChange={(event) => setScores((current) => ({ ...current, [assignment.id]: event.target.value }))} />
                    <label className="form-label" htmlFor={`attempt-date-${assignment.id}`}>Exam date (optional)</label>
                    <input id={`attempt-date-${assignment.id}`} className="form-control form-input" type="date"
                      max={new Date(Date.now() + PHILIPPINE_UTC_OFFSET_MS).toISOString().slice(0, 10)}
                      value={attemptDates[assignment.id] ?? assignment.attemptDate?.slice(0, 10) ?? ''}
                      onChange={(event) => setAttemptDates((current) => ({ ...current, [assignment.id]: event.target.value }))} />
                    <button type="button" className="result-button" disabled={Boolean(saving)} onClick={() => submitScore(assignment)}>Submit score</button>
                    <p className="form-hint">Submit asks you to confirm that the score is correct. Passed or Failed is calculated from this class passing score, then your teacher reviews it.</p>
                  </>
                ) : (
                  <p className="form-hint">Your teacher has not set the total score and passing score for this class yet.</p>
                )}
                {assignment.attempts?.length > 0 && (
                  <details>
                    <summary>Earlier attempts</summary>
                    <ul>{assignment.attempts.map((event, index) => (
                      <li key={`${event.closedAt}-${index}`}>{Number.isInteger(event.score) ? `${event.score} / ` : ''}{event.result}{event.reviewStatus ? ` / ${event.reviewStatus.replace('_', ' ')}` : ''} / {new Date(event.closedAt).toLocaleString()}</li>
                    ))}</ul>
                  </details>
                )}
                {assignment.resultHistory?.length > 0 && (
                  <details>
                    <summary>Result history</summary>
                    <ul>{assignment.resultHistory.map((event, index) => (
                      <li key={`${event.at}-${index}`}>{Number.isInteger(event.score) ? `${event.score} / ` : ''}{event.result} / {event.status.replace('_', ' ')} / {new Date(event.at).toLocaleString()}
                        {event.attemptDate && ` / Exam date: ${event.attemptDate.slice(0, 10)}`}</li>
                    ))}</ul>
                  </details>
                )}
              </div>
            )}
          </article>
                  );
                  })}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {user.role === 'student' && (
        <section className="workspace-card teacher-application">
          <p className="eyebrow">TEACHER ACCESS</p>
          <h2>Are you a teacher?</h2>
          {user.teacherApplication === 'pending' ? (
            <>
              <p>Your application is awaiting admin review.</p>
              <button type="button" className="text-button" onClick={refresh}>Check application status</button>
            </>
          ) : (
            <>
              <p>{user.teacherApplication === 'rejected' ? 'Your previous application was not approved. You may apply again.' : 'Apply for access to manage classes and reports.'}</p>
              <button type="button" className="text-button" disabled={Boolean(saving)} onClick={applyAsTeacher}>Apply as teacher</button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
