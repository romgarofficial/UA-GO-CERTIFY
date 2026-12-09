import React, { useEffect, useState } from 'react';
import { useAuth } from '../AuthContext';
import { PasswordFeedback, PasswordMatch, passwordChecks } from '../components/PasswordFeedback';
import { api } from '../services/api';
import { notifyError, notifySuccess } from '../services/feedback';
import { personName } from '../personName';

export default function Profile() {
  const { user, setUser } = useAuth();
  const fullName = personName(user.firstName, user.lastName);
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasPassword = user.canChangePassword !== false;

  useEffect(() => {
    document.title = 'GO CERTIFY - Profile Settings';
  }, []);

  const changePassword = async (event) => {
    event.preventDefault();
    setError('');
    if (!passwordChecks(password).valid) {
      setError('Your new password does not meet the requirements.');
      return;
    }
    if (password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const response = await api('/auth/password', {
        method: 'POST',
        body: { currentPassword, password, confirmPassword: confirmation },
      });
      setCurrentPassword('');
      setPassword('');
      setConfirmation('');
      const refreshed = await api('/auth/me');
      if (refreshed.user) setUser(refreshed.user);
      await notifySuccess('Password updated', response.message || 'Use the new password the next time you sign in.');
    } catch (requestError) {
      const text = requestError.message || 'Unable to change your password.';
      setError(text);
      await notifyError(text, 'Password not updated');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-heading">
        <p className="eyebrow">YOUR ACCOUNT</p>
        <h1>Profile settings</h1>
        <p>Your name and email stay locked. You can update your password.</p>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="workspace-grid profile-grid">
        <section className="workspace-card">
          <h2>Account</h2>
          <label className="form-label" htmlFor="profile-name">Full name</label>
          <input id="profile-name" className="form-control form-input locked-field text-uppercase" value={fullName} disabled readOnly tabIndex={-1} />
          <label className="form-label management-field-label" htmlFor="profile-email">Email address</label>
          <input id="profile-email" className="form-control form-input locked-field" type="email" value={user.email} disabled readOnly tabIndex={-1} />
          <p className="form-hint">Locked to this account.</p>
        </section>
        <section className="workspace-card workspace-card--form">
          <h2>{hasPassword ? 'Change password' : 'Set a password'}</h2>
          <p>{hasPassword ? 'Changing your password signs out your other sessions.' : 'Add a password you can use in addition to UA Google.'}</p>
          <form className="workspace-form" onSubmit={changePassword}>
            {hasPassword && (
              <>
                <label className="form-label" htmlFor="profile-current-password">Current password</label>
                <input id="profile-current-password" className="form-control form-input" type="password" required maxLength={128}
                  autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
              </>
            )}
            <label className="form-label" htmlFor="profile-password">New password</label>
            <input id="profile-password" className="form-control form-input" type="password" required minLength={8} maxLength={128}
              autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)}
              aria-describedby="profile-password-strength profile-password-requirements profile-password-length-error" />
            <PasswordFeedback prefix="profile-password" password={password} firstName={user.firstName || ''}
              lastName={user.lastName || ''} email={user.email} />
            <label className="form-label" htmlFor="profile-confirm-password">Confirm new password</label>
            <input id="profile-confirm-password" className="form-control form-input" type="password" required maxLength={128}
              autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
              aria-describedby="profile-password-match" />
            <PasswordMatch prefix="profile-password" password={password} confirmation={confirmation} />
            <div className="workspace-form-actions">
              <button className="action-button" type="submit" disabled={busy}>Update password<span className="button-arrow" aria-hidden="true" /></button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
