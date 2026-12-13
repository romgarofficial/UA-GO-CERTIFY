import React, { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { Settings } from 'lucide-react';
import DataTable from '../components/DataTable';
import RowAction, { rowIcon } from '../components/RowAction';
import { api } from '../services/api';
import { confirmAction, notifyError, notifySuccess } from '../services/feedback';
import { personName } from '../personName';

export default function Users() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState(null);
  const [audit, setAudit] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [created, setCreated] = useState(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [newUser, setNewUser] = useState({ firstName: '', lastName: '', email: '', role: 'student' });
  const [tab, setTab] = useState('accounts');

  useEffect(() => {
    document.title = 'GO CERTIFY - Users';
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), search, role });
    setLoading(true);
    setError('');
    api(`/admin/users?${params}`, { signal: controller.signal }).then((data) => {
      const lastPage = Math.max(1, Math.ceil(data.total / 15));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setUsers(data.users);
      setTotal(data.total);
    }).catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(requestError.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [page, search, role, version]);

  const openUser = async (item) => {
    setSelected(item);
    setAuditOpen(false);
    setDraft({
      firstName: item.firstName || '',
      lastName: item.lastName || '',
      role: item.role,
      suspended: item.suspended === true,
      reason: '',
    });
    setAudit([]);
    try {
      const data = await api(`/admin/audit?target=${item.id}`);
      setAudit(data.entries);
    } catch (requestError) {
      setAudit([]);
    }
  };

  const saveUser = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/users/${selected.id}`, {
        method: 'PATCH',
        body: {
          firstName: draft.firstName,
          lastName: draft.lastName,
          role: draft.role,
          suspended: draft.suspended,
          reason: draft.reason,
        },
      });
      setAuditOpen(false);
      setSelected(null);
      setVersion((current) => current + 1);
      await notifySuccess('Account updated', 'The name, role, or access change is saved. A role or suspension change signs that account out.');
    } catch (requestError) {
      await notifyError(requestError.message || 'Unable to update that account.');
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    const confirmed = await confirmAction({
      title: 'Reset password',
      text: `Set ${selected.email} to the default password from the saved last name? This signs that account out.`,
      confirmText: 'Reset password',
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const data = await api(`/admin/users/${selected.id}/reset-password`, { method: 'POST', body: {} });
      setAuditOpen(false);
      setSelected(null);
      setCreated({ ...data, title: 'Password reset' });
      setVersion((current) => current + 1);
    } catch (requestError) {
      await notifyError(requestError.message || 'Unable to reset that password.', 'Password not reset');
    } finally {
      setBusy(false);
    }
  };

  const addUser = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await api('/admin/users', { method: 'POST', body: newUser });
      setCreated(data);
      setNewUser({ firstName: '', lastName: '', email: '', role: 'student' });
      setTab('accounts');
      setVersion((current) => current + 1);
    } catch (requestError) {
      await notifyError(requestError.message || 'Unable to add that account.');
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'name', label: 'Name', uppercase: true, render: (item) => personName(item.firstName, item.lastName) },
    { key: 'email', label: 'Email', render: (item) => item.email },
    { key: 'role', label: 'Role', render: (item) => item.role },
    { key: 'status', label: 'Access', render: (item) => item.suspended ? 'Suspended' : 'Active' },
    { key: 'sign-in', label: 'Sign-in', render: (item) => item.googleLinked ? (item.canChangePassword ? 'Google and password' : 'Google') : 'Password' },
    { key: 'actions', label: 'Actions', render: (item) => <div className="row-actions">
      <RowAction label={`Manage ${item.email}`} onClick={() => openUser(item)}><Settings {...rowIcon} /></RowAction>
    </div> },
  ];

  return (
    <div className="workspace-page">
      <header className="workspace-heading"><p className="eyebrow">ADMINISTRATION</p><h1>Users</h1>
        <p>Search accounts, correct a name, reset a password, change a role, or suspend access. Every change needs a reason and is kept in the audit log. A reset password is shown once and is not written to the log.</p></header>
      <nav className="class-tabs" aria-label="User sections">
        {[['add', 'Add an account'], ['accounts', 'Accounts']].map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? 'class-tab active' : 'class-tab'} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>
      {tab === 'add' && <section className="workspace-card workspace-card--form" role="tabpanel">
        <h2>Add an account</h2>
        <p className="form-hint">The password is GO CERTIFY plus the last name in capitals. John Garcia receives GOCERTIFYGARCIA. Share it with the person, then they can change it in profile settings.</p>
        <form className="admin-create-form" onSubmit={addUser}>
          <div><label className="form-label" htmlFor="new-first">First name</label>
            <input id="new-first" className="form-control form-input" required maxLength={100} value={newUser.firstName}
              onChange={(event) => setNewUser({ ...newUser, firstName: event.target.value.toLocaleUpperCase('en-US') })} /></div>
          <div><label className="form-label" htmlFor="new-last">Last name</label>
            <input id="new-last" className="form-control form-input" required maxLength={100} value={newUser.lastName}
              onChange={(event) => setNewUser({ ...newUser, lastName: event.target.value.toLocaleUpperCase('en-US') })} /></div>
          <div><label className="form-label" htmlFor="new-email">UA email</label>
            <input id="new-email" className="form-control form-input" type="email" required maxLength={254} placeholder="name@ua.edu.ph"
              value={newUser.email} onChange={(event) => setNewUser({ ...newUser, email: event.target.value })} /></div>
          <div><label className="form-label" htmlFor="new-role">Role</label>
            <select id="new-role" className="form-control form-input" value={newUser.role}
              onChange={(event) => setNewUser({ ...newUser, role: event.target.value })}>
              <option value="student">Student</option><option value="teacher">Teacher</option><option value="admin">Admin</option>
            </select></div>
          <button className="action-button action-button-inline" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Add account'}</button>
        </form>
      </section>}
      {tab === 'accounts' && <>
        <section className="workspace-card filter-panel" role="tabpanel">
          <div className="management-heading"><div><h2>User directory</h2><p className="form-hint">You cannot change your own account from this page.</p></div></div>
          <form className="directory-filters" onSubmit={(event) => { event.preventDefault(); setPage(1); setSearch(searchInput.trim()); }}>
            <div><label className="form-label" htmlFor="user-search">Email</label>
              <input id="user-search" className="form-control form-input" type="search" maxLength={100}
                placeholder="Search email" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} /></div>
            <div><label className="form-label" htmlFor="user-role">Role</label>
              <select id="user-role" className="form-control form-input" value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}>
                <option value="">All roles</option><option value="student">Student</option><option value="teacher">Teacher</option><option value="admin">Admin</option>
              </select></div>
            <button type="submit" className="action-button action-button-inline">Search</button>
          </form>
        </section>
        {loading && <p role="status">Loading users...</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {!loading && !error && <section className="workspace-card table-panel">
          <h2>Accounts</h2>
          <DataTable label="Users" columns={columns} rows={users} rowKey={(item) => item.id}
            emptyMessage="No users match these filters." page={page} total={total} onPageChange={setPage} />
        </section>}
      </>}
      <Modal show={!!selected} onHide={() => !busy && (setAuditOpen(false), setSelected(null))} centered className="management-modal">
        {selected && draft && <form onSubmit={saveUser}>
          <Modal.Header closeButton><Modal.Title>Manage account</Modal.Title></Modal.Header>
          <Modal.Body>
            <dl className="user-details">
              <div><dt>Email</dt><dd>{selected.email}</dd></div>
              <div><dt>Sign-in</dt><dd>{selected.googleLinked ? 'UA Google' : 'Password'}{selected.canChangePassword && selected.googleLinked ? ' and password' : ''}</dd></div>
              <div><dt>Teacher application</dt><dd>{selected.teacherApplication || 'None'}</dd></div>
            </dl>
            <label className="form-label" htmlFor="account-first">First name</label>
            <input id="account-first" className="form-control form-input" required maxLength={100} value={draft.firstName}
              onChange={(event) => setDraft({ ...draft, firstName: event.target.value.toLocaleUpperCase('en-US') })} />
            <label className="form-label management-field-label" htmlFor="account-last">Last name</label>
            <input id="account-last" className="form-control form-input" required maxLength={100} value={draft.lastName}
              onChange={(event) => setDraft({ ...draft, lastName: event.target.value.toLocaleUpperCase('en-US') })} />
            <label className="form-label management-field-label" htmlFor="account-role">Role</label>
            <select id="account-role" className="form-control form-input" value={draft.role} disabled={selected.protected}
              onChange={(event) => setDraft({ ...draft, role: event.target.value })}>
              <option value="student">Student</option><option value="teacher">Teacher</option><option value="admin">Admin</option>
            </select>
            <label className="form-check management-field-label" htmlFor="account-suspended">
              <input id="account-suspended" type="checkbox" checked={draft.suspended} disabled={selected.protected}
                onChange={(event) => setDraft({ ...draft, suspended: event.target.checked })} /> Suspend this account
            </label>
            <label className="form-label management-field-label" htmlFor="account-reason">Reason</label>
            <input id="account-reason" className="form-control form-input" required minLength={3} maxLength={500} value={draft.reason}
              onChange={(event) => setDraft({ ...draft, reason: event.target.value })} />
            <p className="form-hint">{selected.protected
              ? 'This system administrator account cannot be suspended or removed. Name and password can still be updated.'
              : 'Do not include certification codes. Suspending an account signs it out immediately. The last active administrator cannot be removed.'}</p>
            <p className="form-hint">Reset password uses the saved last name: GOCERTIFY plus that name with spaces removed. John Garcia becomes GOCERTIFYGARCIA. Save a new last name before resetting if the password should use it.</p>
            <button type="button" className="command-button" disabled={busy} onClick={() => setAuditOpen(true)}>
              {audit.length ? `View account log (${audit.length})` : 'View account log'}
            </button>
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" disabled={busy} onClick={resetPassword}>{busy ? 'Please wait...' : 'Reset password'}</button>
            <button type="button" className="result-button" disabled={busy} onClick={() => { setAuditOpen(false); setSelected(null); }}>Cancel</button>
            <button type="submit" className="action-button action-button-inline" disabled={busy}>{busy ? 'Saving...' : 'Save account'}</button>
          </Modal.Footer>
        </form>}
      </Modal>
      <Modal show={auditOpen && !!selected} onHide={() => setAuditOpen(false)} centered className="management-modal">
        {selected && <>
          <Modal.Header closeButton><Modal.Title>Account log</Modal.Title></Modal.Header>
          <Modal.Body>
            <p className="form-hint">{selected.email}</p>
            {audit.length === 0
              ? <p>No account changes are recorded for this user yet.</p>
              : <ul className="staff-list">{audit.map((item) => (
                <li key={item.id}><span>{item.action} · {item.reason}<br /><span className="form-hint">{item.actor} · {new Date(item.at).toLocaleString()}</span></span></li>
              ))}</ul>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" onClick={() => setAuditOpen(false)}>Close</button>
          </Modal.Footer>
        </>}
      </Modal>
      <Modal show={!!created} onHide={() => setCreated(null)} centered className="management-modal">
        {created && <>
          <Modal.Header closeButton><Modal.Title>{created.title || 'Account created'}</Modal.Title></Modal.Header>
          <Modal.Body>
            <p>{created.user.email} can sign in with this password:</p>
            <p className="code-value">{created.temporaryPassword}</p>
            <p className="form-hint">Show this password to the account owner now. It is not stored in the audit log.</p>
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="result-button" onClick={() => {
              navigator.clipboard.writeText(created.temporaryPassword).then(() => notifySuccess('Password copied', 'The default password is on your clipboard.'))
                .catch(() => notifyError('Select the password and copy it manually.', 'Unable to copy'));
            }}>Copy password</button>
            <button type="button" className="action-button action-button-inline" onClick={() => setCreated(null)}>Done</button>
          </Modal.Footer>
        </>}
      </Modal>
    </div>
  );
}
