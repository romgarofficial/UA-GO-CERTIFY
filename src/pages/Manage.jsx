import React, { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { Archive, ArchiveRestore, FolderOpen, Pencil, Ticket, Trash2, Undo2 } from 'lucide-react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import CountUp from '../components/CountUp';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { confirmAction, notifyError, notifySuccess } from '../services/feedback';

const emptyForm = { mode: 'create', id: '', year: '', section: '', examType: '', totalScore: '', passingScore: '', assignmentCount: 0 };

function voucherDate(value) {
  const date = new Date(`${value}T00:00:00`);
  if (!value || Number.isNaN(date.getTime())) return value || '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function Manage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedClass = searchParams.get('class');
  const [exams, setExams] = useState([]);
  const [years, setYears] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classSearch, setClassSearch] = useState('');
  const [classStatus, setClassStatus] = useState('all');
  const [classSort, setClassSort] = useState('recent');
  const [editor, setEditor] = useState(null);
  const [editorError, setEditorError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [vouchers, setVouchers] = useState(null);
  const [allocateTarget, setAllocateTarget] = useState(null);
  const [allocateCount, setAllocateCount] = useState('1');
  const [allocateError, setAllocateError] = useState('');
  const [tab, setTab] = useState('classes');

  const loadData = async () => {
    const [examData, classData, yearData] = await Promise.all([
      api('/exams'), api('/classes'), api('/school-years'),
    ]);
    api('/workspace/summary').then(setSummary).catch(() => setSummary(null));
    if (user.role === 'admin') api('/vouchers').then(setVouchers).catch(() => setVouchers(null));
    setExams(examData.exams);
    setClasses(classData.classes);
    setYears(yearData.years);
    setLoaded(true);
    return classData.classes;
  };

  useEffect(() => {
    document.title = 'GO CERTIFY - Classes';
    loadData().catch((requestError) => setError(requestError.message));
  }, []);

  const run = async (action, success, inEditor = false) => {
    setBusy(true);
    setError('');
    setEditorError('');
    let saved = false;
    try {
      const result = await action();
      saved = true;
      setEditor(null);
      await loadData();
      if (success) await notifySuccess(success.title, success.text);
      return result;
    } catch (requestError) {
      const text = requestError.message || 'Unable to complete your request.';
      if (inEditor && !saved) setEditorError(text);
      else setError(text);
      await notifyError(text);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const allocateVouchers = async (event) => {
    event.preventDefault();
    setBusy(true);
    setAllocateError('');
    try {
      const result = await api('/vouchers/allocate', {
        method: 'POST', body: { classId: allocateTarget.id, count: Number(allocateCount) },
      });
      setAllocateTarget(null);
      setAllocateCount('1');
      await loadData();
      const dates = (result.expiresOn || []).map(voucherDate).filter(Boolean).join(', ');
      await notifySuccess('Vouchers reserved', `${result.allocated} exam vouchers are reserved for this class.${dates ? ` They expire ${dates}.` : ''} Unused ones can be returned to the shared pool.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to reserve those vouchers.';
      setAllocateError(text);
      await notifyError(text, 'Vouchers not reserved');
    } finally {
      setBusy(false);
    }
  };

  const releaseVouchers = async (item) => {
    const confirmed = await confirmAction({
      title: 'Return unused vouchers',
      text: `Return ${item.voucherHeld} unused ${item.voucherHeld === 1 ? 'voucher' : 'vouchers'} from ${item.year} - ${item.section} to the shared pool? Another class can reserve them.`,
      confirmText: 'Return to pool',
    });
    if (!confirmed) return;
    await run(async () => {
      const result = await api(`/classes/${item.id}/vouchers/release`, { method: 'POST', body: {} });
      await notifySuccess('Vouchers returned', `${result.released} unused ${result.released === 1 ? 'voucher is' : 'vouchers are'} back in the shared pool.`);
    });
  };

  const saveClass = (event) => {
    event.preventDefault();
    const totalScore = Number(editor.totalScore);
    const passingScore = Number(editor.passingScore);
    if (!Number.isInteger(totalScore) || totalScore < 1 || totalScore > 100000 ||
      !Number.isInteger(passingScore) || passingScore < 0 || passingScore > totalScore) {
      setEditorError('Enter a total score of at least 1 and a passing score from 0 through that total.');
      return;
    }
    const body = { year: editor.year, section: editor.section, examType: editor.examType, totalScore, passingScore };
    run(async () => (
      editor.mode === 'create'
        ? api('/classes', { method: 'POST', body })
        : api(`/classes/${editor.id}`, { method: 'PATCH', body })
    ), editor.mode === 'create'
      ? { title: 'Class created', text: 'Open the class to add students and codes.' }
      : editor.examType !== editor.originalExamType
        ? { title: 'Class saved', text: editor.assignmentCount > 0
          ? 'The certification was updated. Assigned codes stay with the same students.'
          : 'The class certification was updated.' }
        : { title: 'Class saved', text: 'The class details were updated.' }, true)
      .then((result) => { if (result?.class?.id) navigate(`/manage/classes/${result.class.id}`); });
  };

  const toggleArchive = async (item) => {
    const restoring = item.archived;
    if (!await confirmAction({
      title: restoring ? 'Restore class' : 'Archive class',
      text: `${restoring ? 'Restore' : 'Archive'} ${item.year} - ${item.section}?`,
      confirmText: restoring ? 'Restore' : 'Archive',
    })) return;
    run(() => api(`/classes/${item.id}`, { method: 'PATCH', body: { archived: !item.archived } }),
      restoring
        ? { title: 'Class restored', text: 'Students and imports can be added again.' }
        : { title: 'Class archived', text: 'New enrollment, imports, and code changes are blocked.' });
  };

  const confirmDelete = async (event) => {
    event.preventDefault();
    setBusy(true);
    setDeleteError('');
    try {
      await api(`/classes/${deleteTarget.id}`, { method: 'DELETE', body: { password: deletePassword } });
      setDeletePassword('');
      setDeleteTarget(null);
      await loadData();
      await notifySuccess('Class deleted', 'The class, its roster, and any assigned codes were removed.');
    } catch (requestError) {
      const text = requestError.message || 'Unable to delete this class.';
      setDeleteError(text);
      await notifyError(text, 'Class not deleted');
    } finally {
      setBusy(false);
    }
  };

  if (requestedClass) return <Navigate to={`/manage/classes/${requestedClass}`} replace />;

  const examName = (slug) => exams.find((exam) => exam.slug === slug)?.name || slug;
  const visibleClasses = classes.filter((item) =>
    (classStatus === 'all' || (classStatus === 'archived' ? item.archived : !item.archived)) &&
    `${item.year} ${item.section} ${item.examType} ${item.teacherEmail}`.toLowerCase().includes(classSearch.toLowerCase()));
  if (classSort === 'name') visibleClasses.sort((a, b) => `${a.year} ${a.section}`.localeCompare(`${b.year} ${b.section}`));
  const columns = [
    { key: 'class', label: 'Class', render: (item) => `${item.year} - ${item.section}` },
    { key: 'exam', label: 'Certification', render: (item) => examName(item.examType) },
    { key: 'teacher', label: 'Lead teacher', render: (item) => item.teacherEmail || 'Unavailable' },
    { key: 'gmetrix', label: 'GMetrix', render: (item) => item.practiceCount || 0 },
    { key: 'its', label: 'ITS', render: (item) => item.voucherHeld ? `${item.examCount || 0} · ${item.voucherHeld} reserved` : (item.examCount || 0) },
    { key: 'status', label: 'Status', render: (item) => item.archived ? 'Archived' : 'Active' },
    { key: 'actions', label: 'Actions', render: (item) => <div className="row-actions">
      <RowAction label="Open class" to={`/manage/classes/${item.id}`}><FolderOpen {...rowIcon} /></RowAction>
      {user.role === 'admin' && <RowAction label={item.archived ? 'Archived classes cannot receive vouchers.' : 'Reserve exam vouchers'} className="row-action-add" disabled={busy || item.archived} onClick={() => { setAllocateError(''); setAllocateCount('1'); setAllocateTarget(item); }}><Ticket {...rowIcon} /></RowAction>}
      {item.voucherHeld > 0 && <RowAction label="Return unused vouchers to the pool" disabled={busy} onClick={() => releaseVouchers(item)}><Undo2 {...rowIcon} /></RowAction>}
      <RowAction label="Edit class" disabled={busy} onClick={() => { setEditorError(''); setEditor({ mode: 'edit', id: item.id, year: item.yearKey, section: item.section, examType: item.examType, originalExamType: item.examType, totalScore: item.totalScore ?? '', passingScore: item.passingScore ?? '', assignmentCount: item.assignmentCount, currentYear: item.year }); }}><Pencil {...rowIcon} /></RowAction>
      <RowAction label={item.archived ? 'Restore class' : 'Archive class'} disabled={busy} onClick={() => toggleArchive(item)}>
        {item.archived ? <ArchiveRestore {...rowIcon} /> : <Archive {...rowIcon} />}
      </RowAction>
      <RowAction label={item.canDelete ? 'Delete class' : !item.archived && item.assignmentCount ? 'Archive this class before deleting it.' : 'Only the lead teacher or an administrator can delete this class.'} className="row-action-danger" disabled={busy || !item.canDelete} onClick={() => { setDeleteError(''); setDeletePassword(''); setDeleteTarget(item); }}><Trash2 {...rowIcon} /></RowAction>
    </div> },
  ];

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">CLASS MANAGEMENT</p>
        <h1>{user.role === 'admin' ? 'All classes' : 'Your classes'}</h1>
        <p>Create, update, archive, or delete a class. Open a class to manage its roster separately.</p>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && !error && <LoadingScreen label="Loading classes" />}
      {!loaded && error && <button type="button" className="text-button" disabled={busy} onClick={() => run(loadData)}>Try again</button>}
      {loaded && <>
        <div className="report-stats class-overview">
          <div className="workspace-card"><span>Active classes</span><CountUp value={classes.filter((item) => !item.archived).length} /></div>
          <div className="workspace-card"><span>Results to review</span><CountUp value={summary?.pendingReviews || 0} /></div>
          <div className="workspace-card"><span>Students without an exam code</span><CountUp value={summary?.missingExamCodes || 0} /></div>
        </div>
        <nav className="class-tabs" aria-label="Class sections">
          {[['classes', 'Classes'], ['attention', 'Needs attention']].map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? 'class-tab active' : 'class-tab'} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>
        {tab === 'attention' && <section className="workspace-card" role="tabpanel">
          <h2>Needs attention</h2>
          {summary?.items?.length > 0 ? <ul className="staff-list">{summary.items.map((item) => (
            <li key={item.id}><span>{item.message}</span><Link className="text-link" to={item.path}>Open</Link></li>
          ))}</ul> : <p>Nothing is waiting.</p>}
        </section>}
        {tab === 'classes' && <>
          <section className="workspace-card filter-panel" role="tabpanel">
            <div className="management-heading">
              <div>
                <h2>Class directory</h2>
                <p className="form-hint">Archive a class before deleting it once codes are assigned. Deleting asks for your password and removes the class, roster, and codes.</p>
              </div>
              <button type="button" className="action-button action-button-inline" disabled={busy}
                onClick={() => { setEditorError(''); setEditor({ ...emptyForm }); }}>Create class</button>
            </div>
            <div className="admin-create-form">
              <div><label className="form-label" htmlFor="class-search">Search</label>
                <input id="class-search" className="form-control form-input" type="search" value={classSearch}
                  onChange={(event) => setClassSearch(event.target.value)} placeholder="Year, section, certification or teacher" /></div>
              <div><label className="form-label" htmlFor="class-status">Status</label>
                <select id="class-status" className="form-control form-input" value={classStatus} onChange={(event) => setClassStatus(event.target.value)}>
                  <option value="all">All classes</option><option value="active">Active</option><option value="archived">Archived</option>
                </select></div>
              <div><label className="form-label" htmlFor="class-sort">Sort by</label>
                <select id="class-sort" className="form-control form-input" value={classSort} onChange={(event) => setClassSort(event.target.value)}>
                  <option value="recent">Most recent</option><option value="name">Year and section</option>
                </select></div>
            </div>
          </section>
          <section className="workspace-card table-panel">
            <h2>Classes</h2>
            <DataTable key={`${classSearch}|${classStatus}|${classSort}`} label="Class directory" columns={columns}
              rows={visibleClasses} rowKey={(item) => item.id} emptyMessage="No classes match your search." />
          </section>
        </>}
      </>}
      <Modal show={!!allocateTarget} onHide={() => !busy && setAllocateTarget(null)} centered className="management-modal">
        {allocateTarget && <form onSubmit={allocateVouchers}>
          <Modal.Header closeButton><Modal.Title>Reserve exam vouchers</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">Reserve unused vouchers for {allocateTarget.year} - {allocateTarget.section}. The ones closest to expiring are taken first, across every set. They stay with this class until a student receives one. Unused reserved vouchers can be returned to the shared pool for another class. {vouchers ? `${vouchers.available} are unused${vouchers.soonest ? `, and the next ones expire ${voucherDate(vouchers.soonest)}` : ''}.` : ''} <Link className="text-link" to="/admin/vouchers">Upload and review sets on the Exam vouchers page.</Link></p>
            <label className="form-label" htmlFor="voucher-count">Number of vouchers</label>
            <input id="voucher-count" className="form-control form-input" type="number" required min={1} max={500} value={allocateCount}
              onChange={(event) => setAllocateCount(event.target.value)} disabled={busy} />
            {allocateError && <p className="form-error" role="alert">{allocateError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setAllocateTarget(null)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Reserving...' : 'Reserve vouchers'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!deleteTarget} onHide={() => !busy && setDeleteTarget(null)} centered className="management-modal">
        {deleteTarget && <form onSubmit={confirmDelete}>
          <Modal.Header closeButton><Modal.Title>Delete class</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">Delete {deleteTarget.year} - {deleteTarget.section}? This removes the class, its roster, and any assigned codes.{deleteTarget.voucherHeld ? ` ${deleteTarget.voucherHeld} reserved ${deleteTarget.voucherHeld === 1 ? 'voucher returns' : 'vouchers return'} to the shared pool.` : ''} Enter your password to confirm.</p>
            <label className="form-label" htmlFor="delete-class-password">Your password</label>
            <input id="delete-class-password" className="form-control form-input" type="password" required maxLength={128}
              autoComplete="current-password" value={deletePassword} disabled={busy}
              onChange={(event) => setDeletePassword(event.target.value)} />
            {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Deleting...' : 'Delete class'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!editor} onHide={() => !busy && setEditor(null)} centered className="management-modal">
        {editor && <form onSubmit={saveClass}>
          <Modal.Header closeButton><Modal.Title>{editor.mode === 'create' ? 'Create class' : 'Edit class'}</Modal.Title></Modal.Header>
          <Modal.Body>
            <label className="form-label" htmlFor="class-year">School year</label>
            <select id="class-year" className="form-control form-input" required value={editor.year}
              onChange={(event) => setEditor({ ...editor, year: event.target.value })}>
              <option value="">Select a school year</option>
              {editor.mode === 'edit' && editor.currentYear && !years.some((item) => item.key === editor.year) &&
                <option value={editor.year}>{editor.currentYear} (archived)</option>}
              {years.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
            </select>
            {years.length === 0 && <p className="form-hint">Ask an administrator to add an active school year.</p>}
            <label className="form-label management-field-label" htmlFor="class-section">Section</label>
            <input id="class-section" className="form-control form-input" required maxLength={80} value={editor.section}
              onChange={(event) => setEditor({ ...editor, section: event.target.value })} placeholder="BSIT 3A" />
            <label className="form-label management-field-label" htmlFor="class-exam">Certification</label>
            <select id="class-exam" className="form-control form-input" required value={editor.examType}
              onChange={(event) => setEditor({ ...editor, examType: event.target.value })}>
              <option value="">Select a certification</option>
              {exams.map((exam) => <option key={exam.slug} value={exam.slug}>{exam.name}</option>)}
              {editor.examType && !exams.some((exam) => exam.slug === editor.examType) &&
                <option value={editor.examType}>{editor.examType} (archived)</option>}
            </select>
            <p className="form-hint">Assigned codes stay with the same students. Their certification label follows this class.</p>
            <label className="form-label management-field-label" htmlFor="class-total">Total score</label>
            <input id="class-total" className="form-control form-input" type="number" inputMode="numeric" required min="1" max="100000" step="1"
              value={editor.totalScore} onChange={(event) => setEditor({ ...editor, totalScore: event.target.value })} placeholder="1000" />
            <label className="form-label management-field-label" htmlFor="class-passing">Passing score</label>
            <input id="class-passing" className="form-control form-input" type="number" inputMode="numeric" required min="0" max="100000" step="1"
              value={editor.passingScore} onChange={(event) => setEditor({ ...editor, passingScore: event.target.value })} placeholder="700" />
            <p className="form-hint">Students enter the score they received. Passed or Failed is calculated from this passing score. Each class can use its own total.</p>
            {editorError && <p className="form-error" role="alert">{editorError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setEditor(null)}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Saving...' : 'Save class'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
    </div>
  );
}
