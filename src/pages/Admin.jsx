import React, { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { Archive, ArchiveRestore, Check, FolderOpen, Pencil, Trash2, X } from 'lucide-react';
import { Link, Navigate, useParams } from 'react-router-dom';
import CountUp from '../components/CountUp';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { confirmAction, notifyError, notifySuccess } from '../services/feedback';
import { personName } from '../personName';
import { examSlug } from '../examSlug';

const sections = {
  overview: ['Administration', 'A central view of your certification workspace.'],
  'school-years': ['School years', 'Create and maintain the school years available to classes.'],
  certifications: ['Certifications', 'Maintain the certification catalog used by classes and reports.'],
  applications: ['Teacher applications', 'Review pending requests for teacher access.'],
  classes: ['Class oversight', 'View all classes and open their roster in the staff workspace.'],
};

export default function Admin() {
  const { section = 'overview' } = useParams();
  const [years, setYears] = useState([]);
  const [exams, setExams] = useState([]);
  const [applications, setApplications] = useState([]);
  const [classes, setClasses] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(null);
  const [editorError, setEditorError] = useState('');
  const [deleteExam, setDeleteExam] = useState(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');

  const loadData = async (signal) => {
    const [yearData, examData, applicationData, classData] = await Promise.all([
      api('/school-years?includeArchived=true', { signal }),
      api('/exams?includeArchived=true', { signal }),
      api('/admin/teacher-applications', { signal }),
      api('/classes', { signal }),
    ]);
    api('/workspace/summary', { signal }).then((data) => {
      if (!signal?.aborted) setSummary(data);
    }).catch(() => {});
    setYears(yearData.years);
    setExams(examData.exams);
    setApplications(applicationData.applications);
    setClasses(classData.classes);
    setLoaded(true);
  };

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal).catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(requestError.message);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    document.title = `GO CERTIFY - ${sections[section]?.[0] || 'Administration'}`;
    setEditor(null);
    setDeleteExam(null);
    setDeletePassword('');
    setDeleteError('');
  }, [section]);

  const run = async (action, success, inEditor = false) => {
    setBusy(true);
    setError('');
    setEditorError('');
    let saved = false;
    try {
      await action();
      saved = true;
      setEditor(null);
      await loadData();
      if (success) await notifySuccess(success.title, success.text);
    } catch (requestError) {
      const text = requestError.message || 'Unable to complete your request.';
      if (inEditor && !saved) setEditorError(text);
      else setError(text);
      await notifyError(text);
    } finally {
      setBusy(false);
    }
  };

  const saveEditor = (event) => {
    event.preventDefault();
    const isYear = editor.type === 'year';
    const base = isYear ? '/school-years' : '/exams';
    const key = isYear ? editor.key : (editor.originalSlug || editor.slug);
    const body = editor.type === 'exam' ? { name: editor.name, slug: editor.slug } : { name: editor.name };
    run(() => api(editor.mode === 'create' ? base : `${base}/${encodeURIComponent(key)}`, {
      method: editor.mode === 'create' ? 'POST' : 'PATCH', body,
    }), {
      title: `${isYear ? 'School year' : 'Certification'} saved`,
      text: 'The catalog is up to date.',
    }, true);
  };

  const toggleArchive = async (type, item) => {
    const base = type === 'year' ? '/school-years' : '/exams';
    const key = type === 'year' ? item.key : item.slug;
    const restoring = item.archived;
    if (!await confirmAction({
      title: restoring ? 'Restore record' : 'Archive record',
      text: `${restoring ? 'Restore' : 'Archive'} "${item.name}"?`,
      confirmText: restoring ? 'Restore' : 'Archive',
    })) return;
    run(() => api(`${base}/${encodeURIComponent(key)}`, {
      method: 'PATCH', body: { archived: !item.archived },
    }), restoring
      ? { title: 'Record restored', text: `${item.name} is active again.` }
      : { title: 'Record archived', text: `${item.name} is hidden from new classes.` });
  };

  const confirmDeleteExam = async (event) => {
    event.preventDefault();
    setBusy(true);
    setDeleteError('');
    try {
      await api(`/exams/${encodeURIComponent(deleteExam.slug)}`, { method: 'DELETE', body: { password: deletePassword } });
      setDeletePassword('');
      setDeleteExam(null);
      await loadData();
      await notifySuccess('Certification deleted', `${deleteExam.name} was removed from the catalog.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to delete this certification.';
      setDeleteError(text);
      await notifyError(text, 'Certification not deleted');
    } finally {
      setBusy(false);
    }
  };

  const deleteYear = async (item) => {
    if (!await confirmAction({ title: 'Delete school year', text: `Permanently delete "${item.name}"?`, confirmText: 'Delete' })) return;
    run(() => api(`/school-years/${encodeURIComponent(item.key)}`, { method: 'DELETE', body: {} }),
      { title: 'School year deleted', text: `${item.name} was removed.` });
  };

  const decide = async (application, decision) => {
    const approving = decision === 'approve';
    if (!await confirmAction({
      title: approving ? 'Approve application' : 'Reject application',
      text: `${approving ? 'Approve' : 'Reject'} the application from ${application.email}?`,
      confirmText: approving ? 'Approve' : 'Reject',
    })) return;
    run(() => api(`/admin/teacher-applications/${application.id}`, {
      method: 'POST', body: { decision },
    }), approving
      ? { title: 'Application approved', text: `${application.email} now has teacher access.` }
      : { title: 'Application rejected', text: `${application.email} remains a student.` });
  };

  if (!sections[section]) return <Navigate to="/admin" replace />;
  const [title, description] = sections[section];
  const yearColumns = [
    { key: 'name', label: 'School year', render: (item) => item.name },
    { key: 'status', label: 'Status', render: (item) => item.archived ? 'Archived' : 'Active' },
    { key: 'usage', label: 'Classes', render: (item) => classes.filter((classroom) => classroom.yearKey === item.key).length },
    { key: 'actions', label: 'Actions', render: (item) => {
      const used = classes.some((classroom) => classroom.yearKey === item.key);
      return <div className="row-actions">
        <RowAction label={`Edit ${item.name}`} disabled={busy} onClick={() => { setEditorError(''); setEditor({ ...item, type: 'year', mode: 'edit' }); }}><Pencil {...rowIcon} /></RowAction>
        <RowAction label={item.archived ? `Restore ${item.name}` : `Archive ${item.name}`} disabled={busy} onClick={() => toggleArchive('year', item)}>{item.archived ? <ArchiveRestore {...rowIcon} /> : <Archive {...rowIcon} />}</RowAction>
        <RowAction label={used ? `${item.name} is used by a class. Archive it instead of deleting it.` : `Delete ${item.name}`} className="row-action-danger" disabled={busy || used} onClick={() => deleteYear(item)}><Trash2 {...rowIcon} /></RowAction>
      </div>;
    } },
  ];
  const examColumns = [
    { key: 'name', label: 'Certification', render: (item) => item.name },
    { key: 'slug', label: 'Identifier', render: (item) => item.slug },
    { key: 'status', label: 'Status', render: (item) => item.archived ? 'Archived' : 'Active' },
    { key: 'actions', label: 'Actions', render: (item) => {
      const used = classes.some((classroom) => classroom.examType === item.slug);
      return <div className="row-actions">
        <RowAction label={`Edit ${item.name}`} disabled={busy} onClick={() => { setEditorError(''); setEditor({ ...item, type: 'exam', mode: 'edit', slugEdited: true, originalSlug: item.slug }); }}><Pencil {...rowIcon} /></RowAction>
        <RowAction label={item.archived ? `Restore ${item.name}` : `Archive ${item.name}`} disabled={busy} onClick={() => toggleArchive('exam', item)}>{item.archived ? <ArchiveRestore {...rowIcon} /> : <Archive {...rowIcon} />}</RowAction>
        <RowAction label={used ? `${item.name} is used by a class. Archive it instead of deleting it.` : `Delete ${item.name}`} className="row-action-danger" disabled={busy || used} onClick={() => { setDeleteError(''); setDeletePassword(''); setDeleteExam(item); }}><Trash2 {...rowIcon} /></RowAction>
      </div>;
    } },
  ];
  const applicationColumns = [
    { key: 'name', label: 'Applicant', uppercase: true, render: (item) => personName(item.firstName, item.lastName) },
    { key: 'email', label: 'Email', render: (item) => item.email },
    { key: 'classes', label: 'Classes', render: (item) => `${item.ownedClasses || 0} owned · ${item.coTeacherClasses || 0} co-teacher` },
    { key: 'status', label: 'Status', render: () => 'Pending' },
    { key: 'actions', label: 'Actions', render: (item) => <div className="row-actions">
      <RowAction label={`Approve ${item.email}`} className="row-action-ok" disabled={busy} onClick={() => decide(item, 'approve')}><Check {...rowIcon} /></RowAction>
      <RowAction label={`Reject ${item.email}`} className="row-action-danger" disabled={busy} onClick={() => decide(item, 'reject')}><X {...rowIcon} /></RowAction>
    </div> },
  ];
  const classColumns = [
    { key: 'class', label: 'Class', render: (item) => `${item.year} - ${item.section}` },
    { key: 'exam', label: 'Certification', render: (item) => item.examType },
    { key: 'teacher', label: 'Lead teacher', render: (item) => item.teacherEmail || 'Unavailable' },
    { key: 'status', label: 'Status', render: (item) => item.archived ? 'Archived' : 'Active' },
    { key: 'actions', label: 'Actions', render: (item) => <div className="row-actions">
      <RowAction label="Open class" to={`/manage/classes/${item.id}`}><FolderOpen {...rowIcon} /></RowAction>
    </div> },
  ];

  return (
    <div className="workspace-page">
      <header className="workspace-heading"><p className="eyebrow">ADMINISTRATION</p><h1>{title}</h1><p>{description}</p></header>
      {!loaded && !error && <LoadingScreen label="Loading administration" />}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && error && <button type="button" className="text-button" disabled={busy} onClick={() => {
        setBusy(true);
        setError('');
        loadData().catch((requestError) => setError(requestError.message)).finally(() => setBusy(false));
      }}>Try again</button>}
      {loaded && section === 'overview' && <>
        <div className="report-stats">
          <div className="workspace-card"><span>Active school years</span><CountUp value={years.filter((item) => !item.archived).length} /></div>
          <div className="workspace-card"><span>Active certifications</span><CountUp value={exams.filter((item) => !item.archived).length} /></div>
          <div className="workspace-card"><span>Pending applications</span><CountUp value={applications.length} /></div>
          <div className="workspace-card"><span>Active classes</span><CountUp value={classes.filter((item) => !item.archived).length} /></div>
        </div>
        <section className="workspace-card"><h2>Needs attention</h2>
          <p>{summary?.pendingReviews || 0} results to review · {summary?.missingExamCodes || 0} students without an exam code · {summary?.pendingApplications || 0} teacher applications.</p>
          {summary?.items?.length > 0 ? <ul className="staff-list">{summary.items.map((item) => (
            <li key={item.id}><span>{item.message}</span><Link className="text-link" to={item.path}>Open</Link></li>
          ))}</ul> : <p>Nothing is waiting.</p>}
          <Link className="text-button" to="/admin/applications">Review teacher applications</Link>
        </section>
      </>}
      {loaded && section !== 'overview' && <section className="workspace-card table-panel">
        <div className="management-heading"><div><h2>{title}</h2>
          {section === 'school-years' && <p className="form-hint">Years used by a class cannot be deleted; archive them instead.</p>}
          {section === 'certifications' && <p className="form-hint">The identifier starts from the name and can be edited. A certification used by a class cannot be deleted; archive it instead. Deleting an unused certification requires your password.</p>}
        </div>
          {(section === 'school-years' || section === 'certifications') && <button type="button" className="action-button action-button-inline"
            onClick={() => { setEditorError(''); setEditor({ type: section === 'school-years' ? 'year' : 'exam', mode: 'create', name: '', slug: '' }); }}>
            Add {section === 'school-years' ? 'school year' : 'certification'}
          </button>}
        </div>
        {section === 'school-years' && <DataTable label="School years" columns={yearColumns} rows={years} rowKey={(item) => item.key} emptyMessage="No school years yet." />}
        {section === 'certifications' && <DataTable label="Certifications" columns={examColumns} rows={exams} rowKey={(item) => item.slug} emptyMessage="No certifications yet." />}
        {section === 'applications' && <DataTable label="Teacher applications" columns={applicationColumns} rows={applications} rowKey={(item) => item.id} emptyMessage="No pending applications." />}
        {section === 'classes' && <DataTable label="Classes" columns={classColumns} rows={classes} rowKey={(item) => item.id} emptyMessage="No classes yet." />}
      </section>}
      <Modal show={!!deleteExam} onHide={() => !busy && setDeleteExam(null)} centered className="management-modal">
        {deleteExam && <form onSubmit={confirmDeleteExam}>
          <Modal.Header closeButton><Modal.Title>Delete certification</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">Delete {deleteExam.name}? This removes it from the catalog. Enter your password to confirm.</p>
            <label className="form-label" htmlFor="delete-exam-password">Your password</label>
            <input id="delete-exam-password" className="form-control form-input" type="password" required maxLength={128}
              autoComplete="current-password" value={deletePassword} disabled={busy}
              onChange={(event) => setDeletePassword(event.target.value)} />
            {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setDeleteExam(null)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Deleting...' : 'Delete certification'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!editor} onHide={() => !busy && setEditor(null)} centered className="management-modal">
        {editor && <form onSubmit={saveEditor}>
          <Modal.Header closeButton><Modal.Title>{editor.mode === 'create' ? 'Add' : 'Edit'} {editor.type === 'year' ? 'school year' : 'certification'}</Modal.Title></Modal.Header>
          <Modal.Body>
            <label className="form-label" htmlFor="record-name">Name</label>
            <input id="record-name" className="form-control form-input" required minLength={editor.type === 'exam' ? 2 : 1}
              maxLength={editor.type === 'exam' ? 100 : 40} value={editor.name}
              onChange={(event) => {
                const name = event.target.value;
                setEditor({
                  ...editor,
                  name,
                  slug: editor.type === 'exam' && !editor.slugEdited ? examSlug(name) : editor.slug,
                });
              }} />
            {editor.type === 'exam' && <>
              <label className="form-label management-field-label" htmlFor="record-slug">Identifier</label>
              <input id="record-slug" className="form-control form-input" required maxLength={80}
                pattern="[a-z0-9]+(-[a-z0-9]+)*" value={editor.slug}
                onChange={(event) => setEditor({
                  ...editor,
                  slugEdited: true,
                  slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-/, '').slice(0, 80),
                })}
                aria-describedby="record-slug-hint" />
              <p id="record-slug-hint" className="form-hint">Filled in from the name, and you can change it. ITS DATABASES becomes its-databases. Changing a saved identifier updates the classes that use it.</p>
            </>}
            {editorError && <p className="form-error" role="alert">{editorError}</p>}
          </Modal.Body>
          <Modal.Footer><button type="button" className="result-button" disabled={busy} onClick={() => setEditor(null)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy || (editor.type === 'exam' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(editor.slug || ''))}>{busy ? 'Saving...' : 'Save'}</button></Modal.Footer>
        </form>}
      </Modal>
    </div>
  );
}
