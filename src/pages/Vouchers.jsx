import React, { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { Eye, Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import CountUp from '../components/CountUp';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import LoadingScreen from '../components/LoadingScreen';
import { personName } from '../personName';
import { api } from '../services/api';
import { notifyError, notifySuccess } from '../services/feedback';

function voucherDate(value, month = 'long') {
  const date = new Date(`${value}T00:00:00`);
  if (!value || Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric' });
}

function voucherStatus(item) {
  if (item.status === 'assigned') return 'Given to a student';
  if (item.status === 'held') return 'Reserved for a class';
  return item.expired ? 'Expired' : 'Unused';
}

export default function Vouchers() {
  const [sets, setSets] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('sets');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [voucherFile, setVoucherFile] = useState(null);
  const [voucherExpires, setVoucherExpires] = useState('');
  const [compareFile, setCompareFile] = useState(null);
  const [compareResult, setCompareResult] = useState(null);
  const [compareError, setCompareError] = useState('');
  const [comparing, setComparing] = useState(false);
  const [returnIds, setReturnIds] = useState([]);
  const [returnPassword, setReturnPassword] = useState('');
  const [returnError, setReturnError] = useState('');
  const [returning, setReturning] = useState(false);
  const [viewSet, setViewSet] = useState(null);
  const [viewVouchers, setViewVouchers] = useState([]);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewError, setViewError] = useState('');
  const [addSet, setAddSet] = useState(null);
  const [addFile, setAddFile] = useState(null);
  const [addError, setAddError] = useState('');
  const [editSet, setEditSet] = useState(null);
  const [editExpires, setEditExpires] = useState('');
  const [editError, setEditError] = useState('');
  const [deleteSet, setDeleteSet] = useState(null);
  const [deleteVoucher, setDeleteVoucher] = useState(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [assignVoucher, setAssignVoucher] = useState(null);
  const [assignClasses, setAssignClasses] = useState([]);
  const [assignClassId, setAssignClassId] = useState('');
  const [assignStudents, setAssignStudents] = useState([]);
  const [assignEmail, setAssignEmail] = useState('');
  const [assignError, setAssignError] = useState('');
  const [assignLoading, setAssignLoading] = useState(false);

  const loadSets = async () => {
    const [data, counts] = await Promise.all([api('/voucher-sets'), api('/vouchers')]);
    setSets(data.sets);
    setMetrics(counts);
    setLoaded(true);
    setViewSet((current) => (current ? data.sets.find((item) => item.id === current.id) || null : null));
    return data.sets;
  };

  const openView = async (set) => {
    setViewSet(set);
    setViewVouchers([]);
    setViewError('');
    setViewLoading(true);
    try {
      const data = await api(`/voucher-sets/${set.id}`);
      setViewVouchers(data.vouchers);
    } catch (requestError) {
      setViewError(requestError.message || 'Unable to load those vouchers.');
    } finally {
      setViewLoading(false);
    }
  };

  useEffect(() => {
    document.title = 'GO CERTIFY - Exam vouchers';
    loadSets().catch((requestError) => setError(requestError.message));
  }, []);

  const downloadTemplate = async () => {
    setBusy(true);
    setError('');
    try {
      const blob = await api('/vouchers/template', { responseType: 'blob' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'go-certify-voucher-template.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      const text = requestError.message || 'Unable to download the voucher template.';
      setError(text);
      await notifyError(text, 'Template not downloaded');
    } finally {
      setBusy(false);
    }
  };

  const uploadVouchers = async (event) => {
    event.preventDefault();
    if (!voucherFile) return;
    setBusy(true);
    setError('');
    try {
      const csv = await voucherFile.text();
      const expiresOn = voucherExpires;
      const result = await api('/vouchers/import', { method: 'POST', body: { csv, expiresOn } });
      setVoucherFile(null);
      setVoucherExpires('');
      event.target.reset();
      setTab('sets');
      await loadSets();
      const skipped = result.rejected?.length ? ` ${result.rejected.length} rows were skipped.` : '';
      await notifySuccess('Voucher set uploaded', result.set
        ? `${result.set.name} has ${result.imported} vouchers expiring ${voucherDate(expiresOn)}.${skipped}`
        : `No vouchers were added.${skipped}`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to upload those vouchers.';
      setError(text);
      await notifyError(text, 'Vouchers not uploaded');
    } finally {
      setBusy(false);
    }
  };

  const compareVouchers = async (event) => {
    event.preventDefault();
    if (!compareFile) return;
    setBusy(true);
    setComparing(true);
    setCompareError('');
    try {
      const csv = await compareFile.text();
      const result = await api('/vouchers/compare', { method: 'POST', body: { csv } });
      setCompareResult(result);
      setReturnIds([]);
      setReturnPassword('');
      setReturnError('');
      setCompareFile(null);
      event.target.reset();
    } catch (requestError) {
      const text = requestError.message || 'Unable to compare that file.';
      setCompareError(text);
      await notifyError(text, 'Vouchers not compared');
    } finally {
      setComparing(false);
      setBusy(false);
    }
  };

  const toggleReturn = (id) => {
    setReturnIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const returnVouchers = async (event) => {
    event.preventDefault();
    if (!returnIds.length) return;
    setBusy(true);
    setReturning(true);
    setReturnError('');
    try {
      const result = await api('/vouchers/return', { method: 'POST', body: { ids: returnIds, password: returnPassword } });
      const returned = new Set(returnIds);
      setCompareResult((current) => current && ({
        ...current,
        unused: Math.max(0, current.unused - result.returned),
        students: current.students.filter((item) => !returned.has(item.id)),
      }));
      setReturnIds([]);
      setReturnPassword('');
      await loadSets();
      await notifySuccess('Vouchers returned', `${result.returned} unused ${result.returned === 1 ? 'code is' : 'codes are'} back in the shared pool.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to return those vouchers.';
      setReturnError(text);
      await notifyError(text, 'Vouchers not returned');
    } finally {
      setReturning(false);
      setBusy(false);
    }
  };

  const addVouchers = async (event) => {
    event.preventDefault();
    if (!addFile || !addSet) return;
    setBusy(true);
    setAddError('');
    try {
      const csv = await addFile.text();
      const result = await api(`/voucher-sets/${addSet.id}/vouchers`, { method: 'POST', body: { csv } });
      const name = addSet.name;
      setAddSet(null);
      setAddFile(null);
      const next = await loadSets();
      const updated = next.find((item) => item.id === addSet.id);
      if (viewSet?.id === addSet.id && updated) await openView(updated);
      const skipped = result.rejected?.length ? ` ${result.rejected.length} rows were skipped.` : '';
      await notifySuccess('Vouchers added', result.imported
        ? `${result.imported} vouchers were added to ${name}.${skipped}`
        : `No vouchers were added to ${name}.${skipped}`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to add those vouchers.';
      setAddError(text);
      await notifyError(text, 'Vouchers not added');
    } finally {
      setBusy(false);
    }
  };

  const saveExpiration = async (event) => {
    event.preventDefault();
    setBusy(true);
    setEditError('');
    try {
      const id = editSet.id;
      const viewing = viewSet?.id === id;
      await api(`/voucher-sets/${id}`, { method: 'PATCH', body: { expiresOn: editExpires } });
      const name = editSet.name;
      const nextDate = editExpires;
      setEditSet(null);
      const next = await loadSets();
      const updated = next.find((item) => item.id === id);
      if (viewing && updated) await openView(updated);
      await notifySuccess('Expiration updated', `${name} now expires ${voucherDate(nextDate)}.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to update that expiration date.';
      setEditError(text);
      await notifyError(text, 'Expiration not updated');
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async (event) => {
    event.preventDefault();
    setBusy(true);
    setDeleteError('');
    try {
      if (deleteSet) {
        await api(`/voucher-sets/${deleteSet.id}`, { method: 'DELETE', body: { password: deletePassword } });
        if (viewSet?.id === deleteSet.id) setViewSet(null);
        setDeleteSet(null);
        await notifySuccess('Voucher set deleted', `${deleteSet.name} was removed.`);
      } else {
        const setId = viewSet?.id;
        await api(`/vouchers/${deleteVoucher.id}`, { method: 'DELETE', body: { password: deletePassword } });
        setDeleteVoucher(null);
        const next = await loadSets();
        const updated = setId ? next.find((item) => item.id === setId) : null;
        if (updated) await openView(updated);
        await notifySuccess('Voucher deleted', 'That unused voucher was removed.');
      }
      setDeletePassword('');
      if (deleteSet) await loadSets();
    } catch (requestError) {
      const text = requestError.message || 'Unable to delete that record.';
      setDeleteError(text);
      await notifyError(text, 'Not deleted');
    } finally {
      setBusy(false);
    }
  };

  const loadAssignStudents = async (classId) => {
    if (!classId) {
      setAssignStudents([]);
      setAssignEmail('');
      return;
    }
    const data = await api(`/classes/${classId}/roster`);
    const waiting = data.students
      .filter((student) => !student.certificationAssigned)
      .map((student) => {
        const name = personName(student.firstName, student.lastName, student.email);
        return { email: student.email, name, label: name === student.email ? student.email : `${name} · ${student.email}` };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
    setAssignStudents(waiting);
    setAssignEmail('');
  };

  const openAssign = async (item) => {
    setAssignError('');
    setAssignVoucher(item);
    setAssignEmail('');
    setAssignStudents([]);
    setAssignClassId(item.classId || '');
    setAssignClasses(item.classId ? [{ id: item.classId, label: item.className || 'Reserved class' }] : []);
    setAssignLoading(true);
    try {
      const data = await api('/classes');
      const choices = (item.classId
        ? data.classes.filter((classroom) => classroom.id === item.classId)
        : data.classes.filter((classroom) => !classroom.archived))
        .map((classroom) => ({ id: classroom.id, label: `${classroom.year} - ${classroom.section}` }));
      setAssignClasses(choices);
      if (item.classId) await loadAssignStudents(item.classId);
    } catch (requestError) {
      setAssignError(requestError.message || 'Unable to load classes.');
    } finally {
      setAssignLoading(false);
    }
  };

  const changeAssignClass = async (classId) => {
    setAssignClassId(classId);
    setAssignError('');
    setAssignLoading(true);
    try {
      await loadAssignStudents(classId);
    } catch (requestError) {
      setAssignStudents([]);
      setAssignError(requestError.message || 'Unable to load that class roster.');
    } finally {
      setAssignLoading(false);
    }
  };

  const assignToStudent = async (event) => {
    event.preventDefault();
    if (!assignVoucher || !assignClassId || !assignEmail) return;
    setBusy(true);
    setAssignError('');
    try {
      const student = assignStudents.find((item) => item.email === assignEmail);
      await api(`/vouchers/${assignVoucher.id}/assign`, { method: 'POST', body: { classId: assignClassId, email: assignEmail } });
      const setId = viewSet?.id;
      setAssignVoucher(null);
      const next = await loadSets();
      const updated = setId ? next.find((item) => item.id === setId) : null;
      if (updated) await openView(updated);
      await notifySuccess('Voucher assigned', `${student?.name || assignEmail} can now use this exam code.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to assign this voucher.';
      setAssignError(text);
      await notifyError(text, 'Voucher not assigned');
    } finally {
      setBusy(false);
    }
  };

  const setColumns = [
    { key: 'set', label: 'Set #', render: (item) => item.name },
    { key: 'expires', label: 'Expiration date', render: (item) => voucherDate(item.expiresOn) },
    { key: 'available', label: 'Available', render: (item) => item.available },
    { key: 'actions', label: 'Actions', render: (item) => <div className="row-actions">
      <RowAction label={`View vouchers in ${item.name}`} className="row-action-view" disabled={busy} onClick={() => openView(item)}><Eye {...rowIcon} /></RowAction>
      <RowAction label={`Add vouchers to ${item.name}`} className="row-action-add" disabled={busy} onClick={() => { setAddError(''); setAddFile(null); setAddSet(item); }}><Plus {...rowIcon} /></RowAction>
      <RowAction label={`Edit expiration for ${item.name}`} disabled={busy} onClick={() => { setEditError(''); setEditExpires(item.expiresOn); setEditSet(item); }}><Pencil {...rowIcon} /></RowAction>
      <RowAction label={item.canDelete ? `Delete ${item.name}` : 'Reserved or assigned vouchers must be returned before this set can be deleted.'} className="row-action-danger" disabled={busy || !item.canDelete} onClick={() => { setDeleteError(''); setDeletePassword(''); setDeleteVoucher(null); setDeleteSet(item); }}><Trash2 {...rowIcon} /></RowAction>
    </div> },
  ];

  const voucherColumns = [
    { key: 'code', label: 'Voucher', render: (item) => <code>{item.code}</code> },
    { key: 'status', label: 'Status', render: (item) => voucherStatus(item) },
    { key: 'class', label: 'Class', render: (item) => item.className || '—' },
    { key: 'student', label: 'Student', render: (item) => item.studentName || item.studentEmail || '—' },
    { key: 'actions', label: 'Actions', render: (item) => {
      const assignLabel = item.status === 'assigned'
        ? 'This voucher is already given to a student.'
        : item.expired
          ? 'This voucher is past its expiration date.'
          : 'Assign this voucher to a student';
      return <div className="row-actions">
        <RowAction label={assignLabel} className="row-action-add" disabled={busy || item.status === 'assigned' || item.expired} onClick={() => openAssign(item)}><UserPlus {...rowIcon} /></RowAction>
        <RowAction label={item.canDelete ? 'Delete voucher' : 'A reserved or assigned voucher cannot be deleted.'} className="row-action-danger" disabled={busy || !item.canDelete} onClick={() => { setDeleteError(''); setDeletePassword(''); setDeleteSet(null); setDeleteVoucher(item); }}><Trash2 {...rowIcon} /></RowAction>
      </div>;
    } },
  ];

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">ADMINISTRATION</p>
        <h1>Exam vouchers</h1>
        <p>Upload a batch, compare it with Certiport, or open a voucher set. The nearest expiration date is still given out first.</p>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && !error && <LoadingScreen label="Loading voucher sets" />}
      {!loaded && error && <button type="button" className="text-button" disabled={busy} onClick={() => loadSets().catch((requestError) => setError(requestError.message))}>Try again</button>}
      {loaded && <>
        <div className="report-stats">
          <div className="workspace-card"><span>Voucher sets</span><CountUp value={sets.length} /></div>
          <div className="workspace-card"><span>Unused</span><CountUp value={metrics?.available || 0} /></div>
          <div className="workspace-card"><span>Reserved</span><CountUp value={metrics?.held || 0} /></div>
          <div className="workspace-card"><span>Given</span><CountUp value={metrics?.assigned || 0} /></div>
          <div className="workspace-card"><span>Expired</span><CountUp value={metrics?.expired || 0} /></div>
          <div className="workspace-card"><span>Next expiration</span><strong className="metric-date">{metrics?.soonest ? <>{voucherDate(metrics.soonest, 'short').replace(/, \d{4}$/, '')}<br />{metrics.soonest.slice(0, 4)}</> : 'None'}</strong></div>
        </div>
        <nav className="class-tabs" aria-label="Exam voucher sections">
          {[['upload', 'Upload a set'], ['compare', 'Compare with Certiport'], ['sets', 'Voucher sets']].map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? 'class-tab active' : 'class-tab'} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>
        {tab === 'upload' && <section className="workspace-card workspace-card--form" role="tabpanel">
          <h2>Upload a set</h2>
          <form className="workspace-form" onSubmit={uploadVouchers}>
            <button type="button" className="command-button" disabled={busy} onClick={downloadTemplate}>Download CSV template</button>
            <p className="form-hint">The file has short instructions and two sample codes. Replace the samples. Every code in the file uses the expiration date below.</p>
            <label className="form-label" htmlFor="voucher-file">Voucher CSV</label>
            <input id="voucher-file" className="form-control form-input" type="file" accept=".csv,text/csv" required disabled={busy}
              onChange={(event) => setVoucherFile(event.target.files?.[0] || null)} />
            <label className="form-label" htmlFor="voucher-expires">Expiration date</label>
            <input id="voucher-expires" className="form-control form-input" type="date" required disabled={busy}
              min={new Date().toLocaleDateString('en-CA')} value={voucherExpires}
              onChange={(event) => setVoucherExpires(event.target.value)} />
            <button className="command-button" type="submit" disabled={busy || !voucherFile || !voucherExpires}>{busy ? 'Uploading...' : 'Upload set'}</button>
          </form>
        </section>}
        {tab === 'compare' && <section className="workspace-card workspace-card--form" role="tabpanel">
          <h2>Compare with Certiport</h2>
          <form className="workspace-form" onSubmit={compareVouchers}>
            <p className="form-hint">Upload the Certiport file as it is. A blank Assigned To means that voucher was never used. If GO CERTIFY already gave that code to a student, the student and class are listed here. Select those rows to return the code to the shared pool.</p>
            <label className="form-label" htmlFor="compare-file">Certiport voucher CSV</label>
            <input id="compare-file" className="form-control form-input" type="file" accept=".csv,text/csv" required disabled={busy}
              onChange={(event) => setCompareFile(event.target.files?.[0] || null)} />
            <button className="command-button" type="submit" disabled={busy || !compareFile}>{comparing ? 'Comparing...' : 'Compare'}</button>
          </form>
          {compareError && <p className="form-error" role="alert">{compareError}</p>}
          {compareResult && <>
            <p className="form-hint">{compareResult.uploaded} vouchers in the file. {compareResult.used} have a name in Assigned To. {compareResult.unused} have a blank Assigned To but are given to a student here.</p>
            <DataTable label="Codes not used on Certiport" columns={[
              { key: 'code', label: 'Voucher', render: (item) => <code>{item.code}</code> },
              { key: 'select', label: 'Return', render: (item) => <input type="checkbox" aria-label={`Return ${item.code}`} checked={returnIds.includes(item.id)} disabled={busy} onChange={() => toggleReturn(item.id)} /> },
              { key: 'student', label: 'Student', render: (item) => item.studentName || item.studentEmail || '—' },
              { key: 'class', label: 'Class', render: (item) => item.className || '—' },
            ]} rows={compareResult.students} rowKey={(item) => item.id} emptyMessage="No given code has a blank Assigned To on Certiport." />
            {compareResult.students.length > 0 && <form className="workspace-form" onSubmit={returnVouchers}>
              <p className="form-hint">Returning a code removes it from that student and puts it back in the shared pool. Another class can reserve it.</p>
              <button type="button" className="text-button" disabled={busy} onClick={() => setReturnIds(returnIds.length === compareResult.students.length ? [] : compareResult.students.map((item) => item.id))}>
                {returnIds.length === compareResult.students.length ? 'Clear selection' : 'Select all'}
              </button>
              <label className="form-label" htmlFor="return-voucher-password">Your password</label>
              <input id="return-voucher-password" className="form-control form-input" type="password" required autoComplete="current-password" maxLength={128}
                value={returnPassword} disabled={busy} onChange={(event) => setReturnPassword(event.target.value)} />
              {returnError && <p className="form-error" role="alert">{returnError}</p>}
              <button className="command-button" type="submit" disabled={busy || !returnIds.length}>{returning ? 'Returning...' : `Return ${returnIds.length} to the pool`}</button>
            </form>}
          </>}
        </section>}
        {tab === 'sets' && <section className="workspace-card table-panel" role="tabpanel">
          <h2>Voucher sets</h2>
          <p className="form-hint">Each set keeps one expiration date. Open a set to see its voucher codes.</p>
          {sets.length === 0
            ? <p>No vouchers have been uploaded.</p>
            : <DataTable label="Voucher sets" columns={setColumns} rows={sets} rowKey={(item) => item.id} />}
        </section>}
      </>}
      <Modal show={!!viewSet} onHide={() => !busy && setViewSet(null)} centered size="lg" className="management-modal">
        {viewSet && <>
          <Modal.Header closeButton><Modal.Title>{viewSet.name}</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">{voucherDate(viewSet.expiresOn)} · {viewSet.available} unused · {viewSet.held} reserved · {viewSet.assigned} given · {viewSet.total} total</p>
            {viewError && <p className="form-error" role="alert">{viewError}</p>}
            {viewLoading ? <LoadingScreen label="Loading vouchers" /> : <DataTable label={`Vouchers in ${viewSet.name}`} columns={voucherColumns} rows={viewVouchers} rowKey={(item) => item.id} />}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setViewSet(null)}>Close</button>
          </Modal.Footer>
        </>}
      </Modal>
      <Modal show={!!assignVoucher} onHide={() => !busy && setAssignVoucher(null)} centered className="management-modal">
        {assignVoucher && <form onSubmit={assignToStudent}>
          <Modal.Header closeButton><Modal.Title>Assign voucher</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">{assignVoucher.classId
              ? `This voucher is reserved for ${assignVoucher.className}. Choose a student in that class who does not already have an exam code.`
              : 'Choose an active class, then a student on its roster who does not already have an exam code. The voucher is given to that student.'}</p>
            <p><code>{assignVoucher.code}</code></p>
            <label className="form-label" htmlFor="assign-class">Class</label>
            <select id="assign-class" className="form-control form-input" required disabled={busy || assignLoading || !!assignVoucher.classId}
              value={assignClassId} onChange={(event) => changeAssignClass(event.target.value)}>
              <option value="">Select a class</option>
              {assignClasses.map((classroom) => <option key={classroom.id} value={classroom.id}>{classroom.label}</option>)}
            </select>
            <label className="form-label" htmlFor="assign-student">Student</label>
            <select id="assign-student" className="form-control form-input" required disabled={busy || assignLoading || !assignClassId}
              value={assignEmail} onChange={(event) => setAssignEmail(event.target.value)}>
              <option value="">{assignClassId ? 'Select a student' : 'Select a class first'}</option>
              {assignStudents.map((student) => <option key={student.email} value={student.email}>{student.label}</option>)}
            </select>
            {assignClassId && !assignLoading && assignStudents.length === 0 && <p className="form-hint">Every enrolled student already has an exam code.</p>}
            {assignError && <p className="form-error" role="alert">{assignError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setAssignVoucher(null)}>Cancel</button>
            <button type="submit" className="command-button" disabled={busy || assignLoading || !assignClassId || !assignEmail}>{busy ? 'Assigning...' : 'Assign voucher'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!addSet} onHide={() => !busy && setAddSet(null)} centered className="management-modal">
        {addSet && <form onSubmit={addVouchers}>
          <Modal.Header closeButton><Modal.Title>Add vouchers to {addSet.name}</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">These codes join {addSet.name} and expire {voucherDate(addSet.expiresOn)}.</p>
            <label className="form-label" htmlFor="add-voucher-file">Voucher CSV</label>
            <input id="add-voucher-file" className="form-control form-input" type="file" accept=".csv,text/csv" required disabled={busy}
              onChange={(event) => setAddFile(event.target.files?.[0] || null)} />
            {addError && <p className="form-error" role="alert">{addError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setAddSet(null)}>Cancel</button>
            <button type="submit" className="command-button" disabled={busy || !addFile}>{busy ? 'Adding...' : 'Add vouchers'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!editSet} onHide={() => !busy && setEditSet(null)} centered className="management-modal">
        {editSet && <form onSubmit={saveExpiration}>
          <Modal.Header closeButton><Modal.Title>Expiration for {editSet.name}</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">This date applies to every voucher in {editSet.name}, including ones already reserved or given to a student.</p>
            <label className="form-label" htmlFor="set-expires">Expiration date</label>
            <input id="set-expires" className="form-control form-input" type="date" required disabled={busy} value={editExpires}
              onChange={(event) => setEditExpires(event.target.value)} />
            {editError && <p className="form-error" role="alert">{editError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => setEditSet(null)}>Cancel</button>
            <button type="submit" className="command-button" disabled={busy}>{busy ? 'Saving...' : 'Save expiration'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={!!deleteSet || !!deleteVoucher} onHide={() => !busy && (setDeleteSet(null), setDeleteVoucher(null))} centered className="management-modal">
        {(deleteSet || deleteVoucher) && <form onSubmit={confirmDelete}>
          <Modal.Header closeButton><Modal.Title>{deleteSet ? `Delete ${deleteSet.name}` : 'Delete voucher'}</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">{deleteSet
              ? `Delete ${deleteSet.name} and its ${deleteSet.available} unused vouchers? This cannot be undone.`
              : 'Delete this unused voucher? This cannot be undone.'} Enter your password to confirm.</p>
            <label className="form-label" htmlFor="delete-voucher-password">Your password</label>
            <input id="delete-voucher-password" className="form-control form-input" type="password" required maxLength={128}
              autoComplete="current-password" value={deletePassword} disabled={busy}
              onChange={(event) => setDeletePassword(event.target.value)} />
            {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={() => { setDeleteSet(null); setDeleteVoucher(null); }}>Cancel</button>
            <button type="submit" className="command-button" disabled={busy}>{busy ? 'Deleting...' : 'Delete'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
    </div>
  );
}
