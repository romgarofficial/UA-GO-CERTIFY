import React, { useEffect, useState } from 'react';
import { motionEnabled } from './MotionPress';

export function passwordChecks(password) {
  const longEnough = password.length >= 8;
  const withinLimit = new TextEncoder().encode(password).length <= 128;
  const hasCapital = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  return {
    longEnough, withinLimit, hasCapital, hasNumber, hasSpecial,
    valid: longEnough && withinLimit && hasCapital && hasNumber && hasSpecial,
  };
}

function Requirement({ met, children }) {
  return (
    <li className={met ? 'is-met' : undefined}>
      <span className="requirement-icon" aria-hidden="true">
        <svg viewBox="0 0 16 16"><path d="m3.5 8 3 3 6-6" /></svg>
      </span>
      <span className="requirement-state">{met ? 'Met' : 'Needed'}</span>
      <span>{children}</span>
    </li>
  );
}

export function PasswordFeedback({ password, firstName, lastName, email, prefix = 'password' }) {
  const [strength, setStrength] = useState(null);
  const checks = passwordChecks(password);
  const strengthLabels = ['Very weak', 'Weak', 'Fair', 'Good', 'Strong'];

  useEffect(() => {
    if (!password) {
      setStrength(null);
      return;
    }
    let active = true;
    setStrength(null);
    import('zxcvbn')
      .then(({ default: estimate }) => {
        if (active) setStrength({ score: estimate(password, [firstName, lastName, email]).score });
      })
      .catch(() => {
        if (active) {
          console.error('Unable to load the password strength estimator.');
          setStrength({ unavailable: true });
        }
      });
    return () => { active = false; };
  }, [password, firstName, lastName, email]);

  return (
    <div className={`password-feedback${motionEnabled ? ' motion-enabled' : ''}`}>
      <div className="password-strength" id={`${prefix}-strength`}>
        <div className="password-strength-heading">
          <span>Password strength</span>
          <span aria-live="polite">
            {!password ? 'Enter a password' : strength?.unavailable ? 'Estimate unavailable' :
              !checks.valid ? 'Requirements not met' : strength ? strengthLabels[strength.score] : 'Checking...'}
          </span>
        </div>
        <div className="password-strength-track" aria-hidden="true">
          <span className="password-strength-fill"
            data-level={checks.valid && strength?.score !== undefined ? strength.score : 'empty'}
            style={{ width: checks.valid && strength?.score !== undefined ? `${(strength.score + 1) * 20}%` : '0%' }} />
        </div>
        <p className="password-strength-note">Estimate only. Use a long, unique password.</p>
      </div>
      <ul className="password-requirements" id={`${prefix}-requirements`} aria-live="polite">
        <Requirement met={checks.longEnough}>At least 8 characters</Requirement>
        <Requirement met={checks.hasCapital}>At least one capital letter (A-Z)</Requirement>
        <Requirement met={checks.hasNumber}>At least one number (0-9)</Requirement>
        <Requirement met={checks.hasSpecial}>At least one special character</Requirement>
      </ul>
      <p className="password-length-error" id={`${prefix}-length-error`} aria-live="polite">
        {!checks.withinLimit && 'Password is too long. Use fewer characters.'}
      </p>
    </div>
  );
}

export function PasswordMatch({ password, confirmation, prefix = 'password' }) {
  const matches = confirmation.length > 0 && password === confirmation;
  return (
    <ul id={`${prefix}-match`} className={`password-requirements${motionEnabled ? ' motion-enabled' : ''}`} aria-live="polite">
      <Requirement met={matches}>
        {confirmation ? (matches ? 'Passwords match.' : 'Passwords do not match.') : 'Repeat your password.'}
      </Requirement>
    </ul>
  );
}
