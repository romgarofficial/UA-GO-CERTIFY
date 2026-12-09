import React, { useEffect, useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AccessLayout from '../components/AccessLayout';
import MotionPress from '../components/MotionPress';
import { PasswordFeedback, PasswordMatch, passwordChecks } from '../components/PasswordFeedback';
import { useAuth } from '../AuthContext';
import { api } from '../services/api';
import { notifyError } from '../services/feedback';
import { roleHome } from '../roleHome';
import { personName } from '../personName';

function GoogleMark() {
  return (
    <svg className="google-mark" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}

const ssoMessages = {
  state: 'Google sign-in expired. Start again.',
  domain: 'Use your @ua.edu.ph Google account. Other Google accounts are not accepted.',
  roster: 'This email is not on a class list yet. Ask your teacher to add it, then try again.',
  suspended: 'This account is suspended. Contact an administrator.',
  config: 'Google sign-in is not configured yet.',
  denied: 'Google sign-in was cancelled.',
  limited: 'Too many sign-in attempts. Wait and try again.',
  link: 'This Google account does not match the linked UA email.',
  failed: 'Google sign-in could not be completed. Try again.',
};

export default function AuthPage({ mode }) {
  const registration = mode === 'register';
  const confirm = mode === 'confirm';
  const [searchParams] = useSearchParams();
  const ssoError = ssoMessages[searchParams.get('sso')] || '';
  const [googleReady, setGoogleReady] = useState(false);
  const [passwordSignup, setPasswordSignup] = useState(false);
  const [pending, setPending] = useState(null);
  const [pendingError, setPendingError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const checks = passwordChecks(password);
  const showPasswordSignup = registration && passwordSignup;

  useEffect(() => {
    document.title = `GO CERTIFY - ${confirm ? 'Confirm account' : registration ? 'Sign Up' : 'Sign In'}`;
    setError(ssoError);
    setPassword('');
    setConfirmPassword('');
  }, [registration, confirm, ssoError]);

  useEffect(() => {
    const controller = new AbortController();
    if (confirm) {
      Promise.resolve(api('/auth/sso-pending', { signal: controller.signal })).then((data) => {
        if (data?.email) setPending(data);
      }).catch((requestError) => {
        if (requestError.name !== 'AbortError') setPendingError(requestError.message || 'Your Google sign-up expired. Start again.');
      });
    } else {
      Promise.resolve(api('/auth/options', { signal: controller.signal })).then((data) => {
        if (data && typeof data.google === 'boolean') setGoogleReady(data.google);
        if (data && typeof data.passwordSignup === 'boolean') setPasswordSignup(data.passwordSignup);
      }).catch(() => {});
    }
    return () => controller.abort();
  }, [confirm]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (confirm || showPasswordSignup) {
        if (!checks.valid) {
          throw new Error(checks.withinLimit
            ? 'Password must have at least 8 characters, one capital letter, one number, and one special character.'
            : 'Password is too long. Use fewer characters.');
        }
        if (password !== confirmPassword) throw new Error('Passwords do not match.');
      }
      if (!confirm && !email.trim().toLowerCase().endsWith('@ua.edu.ph')) {
        throw new Error('Use an @ua.edu.ph email address.');
      }
      const result = await api(confirm ? '/auth/sso-complete' : showPasswordSignup ? '/auth/register' : '/auth/login', {
        method: 'POST',
        body: confirm
          ? { password, confirmPassword }
          : showPasswordSignup
            ? { firstName, lastName, email, password, confirmPassword }
            : { email, password },
      });
      if (!result.user) throw new Error('The server returned an invalid authentication response.');
      setPassword('');
      setConfirmPassword('');
      setUser(result.user);
      navigate(roleHome(result.user.role));
    } catch (requestError) {
      const text = requestError.message || 'Unable to complete your request.';
      setError(text);
      await notifyError(text, confirm || showPasswordSignup ? 'Unable to finish sign-up' : 'Unable to sign in');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccessLayout
      eyebrow={confirm ? 'CONFIRM YOUR ACCOUNT' : registration ? 'CREATE YOUR ACCESS' : 'WELCOME BACK'}
      title={confirm ? 'Confirm your details' : registration ? 'Sign up' : 'Sign in'}
      description={confirm
        ? 'Your name and email come from your UA Google account and stay locked. Choose a password for this app.'
        : showPasswordSignup
          ? 'Create an account with your UA email, or continue with Google. Your email must already be on a class list after the first account.'
          : registration
            ? 'Sign up with your UA Google account. Your email must already be on a class list.'
            : 'Use your UA Google account, or the password you set for this app.'}
    >
      <Form className="access-form" onSubmit={submit}>
        {confirm && pending && (
          <>
            <Form.Group className="form-group" controlId="auth-full-name">
              <Form.Label>Full name</Form.Label>
              <Form.Control className="form-input locked-field text-uppercase" value={personName(pending.firstName, pending.lastName, pending.fullName || '')} disabled readOnly tabIndex={-1} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-email">
              <Form.Label>UA email address</Form.Label>
              <Form.Control className="form-input locked-field" type="email" value={pending.email} disabled readOnly tabIndex={-1} />
              <Form.Text className="form-hint">Locked from your UA Google account.</Form.Text>
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-password">
              <Form.Label>Password</Form.Label>
              <Form.Control className="form-input" type="password" placeholder="At least 8 characters" required minLength={8} maxLength={128}
                autoComplete="new-password" aria-describedby="password-strength password-requirements password-length-error"
                value={password} onChange={(event) => setPassword(event.target.value)} />
              <PasswordFeedback password={password} firstName={pending.firstName} lastName={pending.lastName} email={pending.email} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-confirm-password">
              <Form.Label>Confirm password</Form.Label>
              <Form.Control className="form-input" type="password" required maxLength={128} autoComplete="new-password"
                aria-describedby="password-match" value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)} />
              <PasswordMatch password={password} confirmation={confirmPassword} />
            </Form.Group>
          </>
        )}
        {confirm && pendingError && <p className="form-error" role="alert">{pendingError}</p>}
        {showPasswordSignup && (
          <>
            <Form.Group className="form-group" controlId="auth-first-name">
              <Form.Label>First name</Form.Label>
              <Form.Control className="form-input text-uppercase" required maxLength={100} autoComplete="given-name"
                value={firstName} onChange={(event) => setFirstName(event.target.value.toLocaleUpperCase('en-US'))} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-last-name">
              <Form.Label>Last name</Form.Label>
              <Form.Control className="form-input text-uppercase" required maxLength={100} autoComplete="family-name"
                value={lastName} onChange={(event) => setLastName(event.target.value.toLocaleUpperCase('en-US'))} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-email">
              <Form.Label>UA email address</Form.Label>
              <Form.Control className="form-input" type="email" placeholder="name@ua.edu.ph" required autoComplete="email"
                value={email} onChange={(event) => setEmail(event.target.value)} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-password">
              <Form.Label>Password</Form.Label>
              <Form.Control className="form-input" type="password" placeholder="At least 8 characters" required minLength={8} maxLength={128}
                autoComplete="new-password" aria-describedby="password-strength password-requirements password-length-error"
                value={password} onChange={(event) => setPassword(event.target.value)} />
              <PasswordFeedback password={password} firstName={firstName} lastName={lastName} email={email} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-confirm-password">
              <Form.Label>Confirm password</Form.Label>
              <Form.Control className="form-input" type="password" required maxLength={128} autoComplete="new-password"
                aria-describedby="password-match" value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)} />
              <PasswordMatch password={password} confirmation={confirmPassword} />
            </Form.Group>
          </>
        )}
        {!confirm && !registration && (
          <>
            <Form.Group className="form-group" controlId="auth-email">
              <Form.Label>UA email address</Form.Label>
              <Form.Control className="form-input" type="email" placeholder="name@ua.edu.ph" required autoComplete="email"
                value={email} onChange={(event) => setEmail(event.target.value)} />
            </Form.Group>
            <Form.Group className="form-group" controlId="auth-password">
              <Form.Label>Password</Form.Label>
              <Form.Control className="form-input" type="password" placeholder="Your password" required maxLength={128}
                autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </Form.Group>
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {(confirm ? Boolean(pending) : !registration || showPasswordSignup) && (
          <MotionPress>
            <Button className="action-button" type="submit" disabled={busy}>
              {busy ? 'Please wait...' : confirm || showPasswordSignup ? 'Create account' : 'Sign in'}
              <span className="button-arrow" aria-hidden="true" />
            </Button>
          </MotionPress>
        )}
        {!confirm && (
          <div className="sso-block">
            {(!registration || showPasswordSignup) && <p className="sso-divider">or</p>}
            {googleReady ? (
              <a className="action-button sso-button" href="/api/auth/google/start">
                <span className="sso-button-label">
                  <GoogleMark />
                  Continue with Google
                </span>
                <span className="button-arrow" aria-hidden="true" />
              </a>
            ) : <p className="form-error" role="status">Google sign-in is not configured yet.</p>}
            <p className="form-hint">Google confirms the account belongs to @ua.edu.ph. Personal Gmail addresses are rejected.</p>
          </div>
        )}
        <p className="form-footnote">
          {registration || confirm
            ? <>Already registered? <Link to="/login">Sign in</Link></>
            : <>New here? <Link to="/sign-up">Create an account</Link></>}
        </p>
      </Form>
    </AccessLayout>
  );
}
