import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import COVER from '../images/ua-cover.jpg';

const Landing = () => {
  const { user, loading, error, refresh } = useAuth();
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';

  useEffect(() => {
    document.title = 'GO CERTIFY';
  }, []);

  return (
    <div className="landing-page">
      <section className="hero-grid" aria-labelledby="landing-title">
        <div className="hero-copy">
          <p className="eyebrow hero-eyebrow">
            <span className="eyebrow-mark" aria-hidden="true" />
            A UA STUDENT SERVICE
          </p>
          <h1 id="landing-title">
            Your certification code, <em>within reach.</em>
          </h1>
          <p className="hero-description">
            Access the practice and certification exam codes assigned to your
            University of the Assumption account.
          </p>
          <div className="hero-actions">
            {loading ? <span role="status">Checking your account...</span> : error ? (
              <div>
                <p role="alert">{error}</p>
                <button className="text-button" type="button" onClick={refresh}>Try again</button>
              </div>
            ) : user ? (
              <Link className="action-button action-button-inline" to="/dashboard">
                View my codes
                <span className="button-arrow" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link className="action-button action-button-inline" to="/sign-up">
                  Create an account
                  <span className="button-arrow" aria-hidden="true" />
                </Link>
                <Link className="text-link" to="/login">
                  I already have an account
                </Link>
              </>
            )}
          </div>
          <div className="hero-footnote">
            <span className="footnote-line" aria-hidden="true" />
            <span>For University of the Assumption students</span>
          </div>
        </div>

        <div className="hero-visual">
          <img className="hero-image" src={COVER} alt="" />
          <div className="visual-shade" aria-hidden="true" />
          <div className="visual-topline">
            <span>GO CERTIFY</span>
            <span>STUDENT ACCESS</span>
          </div>
          <div className="visual-caption">
            <span className="visual-kicker">YOUR NEXT STEP</span>
            <p>One place for your practice and exam codes.</p>
          </div>
          <div className="visual-index" aria-hidden="true">01</div>
        </div>
      </section>

      {!loading && !error && <section className="pathways" aria-labelledby="pathways-title">
        <div className="pathways-heading">
          <div>
            <p className="eyebrow">GET STARTED</p>
            <h2 id="pathways-title">Choose where to begin.</h2>
          </div>
          <p className="pathways-intro">
            {user ? 'Continue to your available workspace.' : 'Two straightforward routes, depending on what you need today.'}
          </p>
        </div>

        <div className="pathway-grid">
          <Link className="pathway-card" to={user ? '/dashboard' : '/sign-up'}>
            <span className="pathway-number">{user ? '01 / MY CODES' : '01 / NEW ACCOUNT'}</span>
            <span className="pathway-arrow" aria-hidden="true">
              <span />
            </span>
            <h3>{user ? 'View your codes' : 'Create your account'}</h3>
            <p>{user ? 'Find your assigned practice and exam codes.' : 'Register with your UA email to get started.'}</p>
          </Link>
          {(!user || isStaff) && <Link className="pathway-card" to={user ? '/manage' : '/login'}>
            <span className="pathway-number">{user ? '02 / STAFF ACCESS' : '02 / RETURNING STUDENT'}</span>
            <span className="pathway-arrow" aria-hidden="true">
              <span />
            </span>
            <h3>{user ? 'Staff workspace' : 'Find your code'}</h3>
            <p>{user ? 'Manage your classes and assignments.' : 'Sign in to find your assigned practice and exam codes.'}</p>
          </Link>}
        </div>
      </section>}

      <footer className="landing-footer">
        <span>GO CERTIFY</span>
        <span>University of the Assumption</span>
      </footer>
    </div>
  );
};

export default Landing;
