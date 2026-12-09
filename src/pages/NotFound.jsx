import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { roleHome } from '../roleHome';

export default function NotFound() {
  const { user } = useAuth();
  const home = user ? roleHome(user.role) : '/';

  useEffect(() => {
    document.title = 'GO CERTIFY - Page not found';
  }, []);

  return (
    <div className="not-found-page">
      <section className="access-card not-found-card" aria-labelledby="not-found-title">
        <p className="eyebrow">404</p>
        <h1 id="not-found-title">Page not found</h1>
        <p>That address does not match a page in GO CERTIFY. Check the link, or go back to a page you can open.</p>
        <Link className="action-button" to={home}>
          {user ? 'Back to your workspace' : 'Return home'}
          <span className="button-arrow" aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
