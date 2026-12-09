import React, { useEffect, useState } from 'react';
import { Download, FolderInput } from 'lucide-react';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { notifyError, notifySuccess } from '../services/feedback';
import { csvCell } from '../services/csv';

export default function Imports() {
  const [classes, setClasses] = useState([]);
  const [unassigned, setUnassigned] = useState([]);
  const [history, setHistory] = useState([]);
  const [classId, setClassId] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = async () => {
    const [classData, unassignedData, historyData] = await Promise.all([
      api('/classes'), api('/assignments/unassigned'), api('/import/history'),
    ]);
    setClasses(classData.classes);
    setUnassigned(unassignedData.assignments);
    setHistory(historyData.batches);
    setLoaded(true);
  };

  useEffect(() => {
    document.title = 'GO CERTIFY - Imports';
    loadData().catch((requestError) => setError(requestError.message));
  }, []);

  const assignLegacy = async (id) => {
    setBusy(true);
    setError('');
    try {
      await api(`/assignments/${id}/class`, { method: 'PATCH', body: { classId } });
      await loadData();
      await notifySuccess('Code assigned', 'The existing assignment is now attached to the selected class.');
    } catch (requestError) {
      const text = requestError.message || 'Unable to assign that code.';
      setError(text);
      await notifyError(text, 'Code not assigned');
    } finally {
      setBusy(false);
    }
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

  const selectedClass = classes.find((item) => item.id === classId);
  const unassignedColumns = [
    { key: 'email', label: 'Student email', render: (item) => item.studentEmail },
    { key: 'exam', label: 'Certification', render: (item) => item.examType },
    { key: 'type', label: 'Code type', render: (item) => item.codeType },
    { key: 'actions', label: 'Actions', render: (item) => {
      const blocked = !selectedClass ? 'Select a class first.' : selectedClass.archived ? 'Choose an active class.' : selectedClass.examType !== item.examType ? 'Choose a class for this certification.' : '';
      return <div className="row-actions">
        <RowAction label={blocked || 'Add to class'} className="row-action-add" disabled={busy || Boolean(blocked)} onClick={() => assignLegacy(item.id)}><FolderInput {...rowIcon} /></RowAction>
      </div>;
    } },
  ];
  const historyColumns = [
    { key: 'class', label: 'Class', render: (batch) => batch.className },
    { key: 'actor', label: 'Imported by', render: (batch) => batch.actor },
    { key: 'date', label: 'Date', render: (batch) => new Date(batch.createdAt).toLocaleString() },
    { key: 'added', label: 'Added', render: (batch) => batch.imported },
    { key: 'rejected', label: 'Rejected', render: (batch) => batch.rejected.length },
    { key: 'actions', label: 'Actions', render: (batch) => batch.rejected.length > 0
      ? <div className="row-actions"><RowAction label="Download errors" className="row-action-view" onClick={() => downloadRejected(batch.rejected)}><Download {...rowIcon} /></RowAction></div>
      : '—' },
  ];

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">IMPORTS</p>
        <h1>Import activity</h1>
        <p>Review completed imports and assign older codes that are not yet attached to a class. New files are uploaded from the class page.</p>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && !error && <LoadingScreen label="Loading imports" />}
      {loaded && <>
        {unassigned.length > 0 && <>
          <section className="workspace-card filter-panel">
            <h2>Unassigned codes</h2>
            <p className="form-hint">Select a matching active class, then add the code.</p>
            <div className="admin-create-form">
              <div><label className="form-label" htmlFor="legacy-class">Class</label>
                <select id="legacy-class" className="form-control form-input" value={classId} onChange={(event) => setClassId(event.target.value)}>
                  <option value="">Select a class</option>
                  {classes.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.year} - {item.section} / {item.examType}</option>)}
                </select></div>
            </div>
          </section>
          <section className="workspace-card table-panel">
            <h2>Codes waiting for a class</h2>
            <DataTable label="Unassigned codes" columns={unassignedColumns} rows={unassigned} rowKey={(item) => item.id} />
          </section>
        </>}
        <section className="workspace-card table-panel">
          <h2>Recent imports</h2>
          <p className="form-hint">Showing up to 100 completed import attempts. Codes are not included.</p>
          <DataTable label="Import history" columns={historyColumns} rows={history} rowKey={(batch) => batch.id}
            emptyMessage="No import history is available yet." />
        </section>
      </>}
    </div>
  );
}
