import React, { useEffect, useState } from 'react';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { notifyError, notifySuccess } from '../services/feedback';

export default function RateLimits() {
  const [max, setMax] = useState('20');
  const [windowMinutes, setWindowMinutes] = useState('15');
  const [password, setPassword] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'GO CERTIFY - Rate limits';
    const controller = new AbortController();
    api('/admin/signup-limit', { signal: controller.signal }).then((rule) => {
      setMax(String(rule.max));
      setWindowMinutes(String(rule.windowMinutes));
      setLoaded(true);
    }).catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(requestError.message);
    });
    return () => controller.abort();
  }, []);

  const save = async (event) => {
    event.preventDefault();
    const nextMax = Number(max);
    const nextMinutes = Number(windowMinutes);
    if (!Number.isInteger(nextMax) || nextMax < 1 || nextMax > 500 ||
      !Number.isInteger(nextMinutes) || nextMinutes < 1 || nextMinutes > 180) {
      const text = 'Enter 1 to 500 attempts and a window of 1 to 180 minutes.';
      setError(text);
      await notifyError(text, 'Check the limit');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await api('/admin/signup-limit', { method: 'PATCH', body: { max: nextMax, windowMinutes: nextMinutes } });
      setMax(String(saved.max));
      setWindowMinutes(String(saved.windowMinutes));
      await notifySuccess('Sign-up limit saved', `${saved.max} attempts are allowed from one network every ${saved.windowMinutes} minutes.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to save the sign-up limit.';
      setError(text);
      await notifyError(text, 'Limit not saved');
    } finally {
      setBusy(false);
    }
  };

  const clearLimits = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/admin/signup-limit/clear', { method: 'POST', body: { password } });
      setPassword('');
      await notifySuccess('Sign-up limits cleared', 'Students on a network that was blocked can sign up again.');
    } catch (requestError) {
      const text = requestError.message || 'Unable to clear the sign-up limits.';
      setError(text);
      await notifyError(text, 'Limits not cleared');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">ADMINISTRATION</p>
        <h1>Rate limits</h1>
        <p>Students on the same campus Wi-Fi share this sign-up limit. Password sign-up and Google sign-up both count toward it.</p>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && !error && <LoadingScreen label="Loading the sign-up limit" />}
      {loaded && <>
        <section className="workspace-card workspace-card--form">
          <h2>Sign-up from one network</h2>
          <form className="workspace-form" onSubmit={save}>
            <label className="form-label" htmlFor="signup-max">Maximum attempts</label>
            <input id="signup-max" className="form-control form-input" type="number" inputMode="numeric" required min="1" max="500" step="1"
              value={max} onChange={(event) => setMax(event.target.value)} />
            <label className="form-label management-field-label" htmlFor="signup-minutes">Minutes</label>
            <input id="signup-minutes" className="form-control form-input" type="number" inputMode="numeric" required min="1" max="180" step="1"
              value={windowMinutes} onChange={(event) => setWindowMinutes(event.target.value)} />
            <p className="form-hint">The default is 20 attempts every 15 minutes. Each email keeps its own separate limit.</p>
            <button className="command-button" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
          </form>
        </section>
        <section className="workspace-card workspace-card--form">
          <h2>Clear sign-up limits</h2>
          <p>Use this when a class is blocked and should be able to sign up now. The saved maximum stays the same.</p>
          <form className="workspace-form" onSubmit={clearLimits}>
            <label className="form-label" htmlFor="signup-clear-password">Your password</label>
            <input id="signup-clear-password" className="form-control form-input" type="password" required autoComplete="current-password"
              value={password} onChange={(event) => setPassword(event.target.value)} />
            <button className="command-button" type="submit" disabled={busy}>Clear sign-up limits</button>
          </form>
        </section>
      </>}
    </div>
  );
}
