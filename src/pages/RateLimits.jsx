import React, { useEffect, useState } from 'react';
import LoadingScreen from '../components/LoadingScreen';
import { api } from '../services/api';
import { notifyError, notifySuccess } from '../services/feedback';

const CARDS = [
  {
    title: 'Sign-up from one network',
    hint: 'Password and Google sign-up share this.',
    rules: [{ id: 'signup-network', label: 'Shared network' }],
  },
  {
    title: 'Each email',
    hint: 'Counted separately from the shared network.',
    rules: [
      { id: 'register-email', label: 'Password sign-up' },
      { id: 'sso-email', label: 'Google sign-up' },
      { id: 'sso-complete', label: 'Finish Google sign-up' },
    ],
  },
  {
    title: 'Sign-in',
    hint: 'A whole class on campus Wi-Fi shares the network count.',
    rules: [
      { id: 'login-ip', label: 'One network' },
      { id: 'login-email', label: 'One email' },
    ],
  },
  {
    title: 'Your password',
    hint: 'These count password attempts on your own account.',
    rules: [
      { id: 'change-password', label: 'Change password' },
      { id: 'clear-signup-limit', label: 'Clear sign-up limits' },
    ],
  },
];

const emptyRule = { max: '', windowMinutes: '' };

function ruleValue(rules, id) {
  return rules[id] || emptyRule;
}

export default function RateLimits() {
  const [rules, setRules] = useState({});
  const [password, setPassword] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');

  const applyRules = (list) => {
    setRules(Object.fromEntries(list.map((rule) => [rule.id, { max: String(rule.max), windowMinutes: String(rule.windowMinutes) }])));
  };

  useEffect(() => {
    document.title = 'GO CERTIFY - Rate limits';
    const controller = new AbortController();
    api('/admin/rate-limits', { signal: controller.signal }).then((data) => {
      applyRules(data.rules);
      setLoaded(true);
    }).catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(requestError.message);
    });
    return () => controller.abort();
  }, []);

  const updateRule = (id, key, value) => {
    setRules((current) => ({ ...current, [id]: { ...ruleValue(current, id), [key]: value } }));
  };

  const saveCard = async (event, card) => {
    event.preventDefault();
    const payload = card.rules.map((rule) => ({
      id: rule.id,
      max: Number(ruleValue(rules, rule.id).max),
      windowMinutes: Number(ruleValue(rules, rule.id).windowMinutes),
    }));
    if (payload.some((rule) => !Number.isInteger(rule.max) || rule.max < 1 || rule.max > 500 ||
      !Number.isInteger(rule.windowMinutes) || rule.windowMinutes < 1 || rule.windowMinutes > 180)) {
      const text = 'Enter 1 to 500 attempts and a window of 1 to 180 minutes.';
      setError(text);
      await notifyError(text, 'Check the limit');
      return;
    }
    setSaving(card.title);
    setError('');
    try {
      const saved = await api('/admin/rate-limits', { method: 'PATCH', body: { rules: payload } });
      const savedIds = new Set(payload.map((rule) => rule.id));
      setRules((current) => {
        const next = { ...current };
        for (const rule of saved.rules) {
          if (savedIds.has(rule.id)) next[rule.id] = { max: String(rule.max), windowMinutes: String(rule.windowMinutes) };
        }
        return next;
      });
      await notifySuccess('Limits saved', `${card.title} was updated.`);
    } catch (requestError) {
      const text = requestError.message || 'Unable to save those limits.';
      setError(text);
      await notifyError(text, 'Limits not saved');
    } finally {
      setSaving('');
    }
  };

  const clearLimits = async (event) => {
    event.preventDefault();
    setSaving('clear');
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
      setSaving('');
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">ADMINISTRATION</p>
        <h1>Rate limits</h1>
        <p>Set the attempts and the minutes for each limit. Save applies to that card. The next attempt uses the new numbers.</p>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loaded && !error && <LoadingScreen label="Loading rate limits" />}
      {loaded && <div className="limit-grid">
        {CARDS.map((card) => <section key={card.title} className="workspace-card workspace-card--form limit-card">
          <h2>{card.title}</h2>
          <form className="workspace-form" onSubmit={(event) => saveCard(event, card)}>
            <div className="limit-rule limit-rule-head" aria-hidden="true">
              <span />
              <span>Attempts</span>
              <span>Minutes</span>
            </div>
            {card.rules.map((rule) => {
              const value = ruleValue(rules, rule.id);
              return <div key={rule.id} className="limit-rule">
                <label className="form-label" htmlFor={`${rule.id}-max`}>{rule.label}</label>
                <input id={`${rule.id}-max`} className="form-control form-input" type="number" inputMode="numeric" required min="1" max="500" step="1" aria-label={`${rule.label} attempts`}
                  value={value.max} onChange={(event) => updateRule(rule.id, 'max', event.target.value)} />
                <input id={`${rule.id}-minutes`} className="form-control form-input" type="number" inputMode="numeric" required min="1" max="180" step="1" aria-label={`${rule.label} minutes`}
                  value={value.windowMinutes} onChange={(event) => updateRule(rule.id, 'windowMinutes', event.target.value)} />
              </div>;
            })}
            <p className="form-hint">{card.hint}</p>
            <button className="command-button" type="submit" disabled={!!saving}>{saving === card.title ? 'Saving...' : 'Save'}</button>
          </form>
        </section>)}
        <section className="workspace-card workspace-card--form limit-card">
          <h2>Clear sign-up limits</h2>
          <p className="form-hint">Unblocks a class on the same Wi-Fi. The saved maximum stays the same.</p>
          <form className="workspace-form" onSubmit={clearLimits}>
            <label className="form-label" htmlFor="signup-clear-password">Your password</label>
            <input id="signup-clear-password" className="form-control form-input" type="password" required autoComplete="current-password"
              value={password} onChange={(event) => setPassword(event.target.value)} />
            <button className="command-button" type="submit" disabled={!!saving}>{saving === 'clear' ? 'Clearing...' : 'Clear'}</button>
          </form>
        </section>
      </div>}
    </div>
  );
}
