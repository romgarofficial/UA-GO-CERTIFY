import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Check } from 'lucide-react';
import { api } from '../services/api';
import { notifyError } from '../services/feedback';
import RowAction, { rowIcon } from '../components/RowAction';

export default function Notifications() {
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    document.title = 'GO CERTIFY - Updates';
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api('/notifications', { signal: controller.signal }).then((data) => {
      setNotifications(data.notifications);
      setUnread(data.unread || 0);
    }).catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(requestError.message || 'Unable to load updates.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [version]);

  const markRead = async (ids) => {
    try {
      await api('/notifications/read', { method: 'POST', body: ids ? { ids } : { all: true } });
      window.dispatchEvent(new Event('updates-changed'));
      setVersion((current) => current + 1);
    } catch (requestError) {
      await notifyError(requestError.message || 'Unable to update that item.');
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">YOUR ACCOUNT</p>
        <h1>Updates</h1>
        <p>In-app notices for codes, result reviews, and account changes. {unread ? `${unread} unread.` : 'You are caught up.'}</p>
      </header>
      <div className="command-row">
        <button type="button" className="text-button" disabled={loading} onClick={() => setVersion((current) => current + 1)}>Refresh</button>
        <button type="button" className="text-button" disabled={loading || unread === 0} onClick={() => markRead()}>Mark all read</button>
      </div>
      {loading && <p role="status">Loading updates...</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loading && !error && (
        <section className="workspace-card class-overview">
          {notifications.length === 0 ? <p>No updates yet. New codes, reviews, and account changes will appear here.</p> : (
            <ul className="staff-list update-list">
              {notifications.map((item) => (
                <li key={item.id} className={item.read ? undefined : 'is-unread'}>
                  <span>{item.message}<br /><span className="form-hint">{new Date(item.at).toLocaleString()}{item.read ? '' : ' · Unread'}</span></span>
                  <span className="row-actions">
                    <RowAction label="Open" to={item.path}><ArrowUpRight {...rowIcon} /></RowAction>
                    {!item.read && <RowAction label="Mark read" className="row-action-ok" onClick={() => markRead([item.id])}><Check {...rowIcon} /></RowAction>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
