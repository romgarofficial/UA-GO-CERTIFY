import React, { useEffect, useState } from 'react';
import { Container, Dropdown, Nav, Navbar } from 'react-bootstrap';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import MotionPress, { motionEnabled } from './MotionPress';
import { personName } from '../personName';
import UA from '../images/ua.png';
import { useAuth } from '../AuthContext';
import { notifyError } from '../services/feedback';
import { roleHome } from '../roleHome';

function ThemeIcon({ theme, animate }) {
  if (theme === 'dark') {
    return (
      <svg className={animate ? 'theme-icon-animated' : undefined} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
      </svg>
    );
  }

  return (
    <svg className={animate ? 'theme-icon-animated' : undefined} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20.2 15.4A8.5 8.5 0 0 1 8.6 3.8 8.5 8.5 0 1 0 20.2 15.4Z" />
      <path d="M16.5 3.5v3m-1.5-1.5h3" />
    </svg>
  );
}

export default function AppNavbar({ theme, onThemeToggle }) {
  const [themeWasToggled, setThemeWasToggled] = useState(false);
  const [navExpanded, setNavExpanded] = useState(false);
  const { user, loading, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const nextTheme = theme === 'dark' ? 'light' : 'dark';

  useEffect(() => {
    setNavExpanded(false);
  }, [location.pathname]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      setNavExpanded(false);
      navigate('/', { replace: true });
    } catch (error) {
      await notifyError(error.message || 'Unable to sign out. Please try again.', 'Unable to sign out');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Navbar expand="lg" expanded={navExpanded} onToggle={setNavExpanded} className="app-navbar sticky-top">
      <Container className="navbar-inner">
        <Navbar.Brand as={Link} to={user ? roleHome(user.role) : '/'} className="app-wordmark" aria-label="GO CERTIFY" onClick={() => setNavExpanded(false)}>
          <img className="wordmark-seal" src={UA} alt="" />
          <span className="wordmark-text">
            <strong>GO CERTIFY</strong>
            <small>{user?.role === 'admin' ? 'ADMIN ACCESS' : user?.role === 'teacher' ? 'TEACHER ACCESS' : 'STUDENT ACCESS'}</small>
          </span>
        </Navbar.Brand>

        <Navbar.Collapse id="primary-navigation">
          <Nav className="app-nav ms-lg-auto" aria-label="Primary navigation">
            {!user && !loading && <Nav.Link as={NavLink} to="/" end onClick={() => setNavExpanded(false)}>Home</Nav.Link>}
            {user ? (
              <>
                <Nav.Link as={NavLink} to="/dashboard" onClick={() => setNavExpanded(false)}>My codes</Nav.Link>
                {(user.role === 'teacher' || user.role === 'admin') && <Nav.Link as={NavLink} to="/manage" onClick={() => setNavExpanded(false)}>Staff</Nav.Link>}
                {user.role === 'admin' && <Nav.Link as={NavLink} to="/admin" onClick={() => setNavExpanded(false)}>Admin</Nav.Link>}
                {(user.role === 'teacher' || user.role === 'admin') && <Nav.Link as={NavLink} to="/reports" onClick={() => setNavExpanded(false)}>Reports</Nav.Link>}
              </>
            ) : !loading && (
              <>
                <Nav.Link as={NavLink} to="/login" onClick={() => setNavExpanded(false)}>Sign in</Nav.Link>
                <Nav.Link as={NavLink} to="/sign-up" onClick={() => setNavExpanded(false)}>Sign up</Nav.Link>
              </>
            )}
          </Nav>
        </Navbar.Collapse>

        <div className="navbar-actions">
          {user && (() => {
            const fullName = personName(user.firstName, user.lastName, '');
            const displayName = fullName || user.email || 'Account';
            return (
            <Dropdown align="end">
              <Dropdown.Toggle id="profile-menu" className="profile-toggle" aria-label={`Open profile menu for ${displayName}`}>
                <span className="profile-mark" aria-hidden="true">{displayName.charAt(0).toUpperCase()}</span>
                <span className="profile-name text-uppercase">{displayName}</span>
              </Dropdown.Toggle>
              <Dropdown.Menu className="profile-menu">
                <Dropdown.Header>
                  <strong className="text-uppercase">{displayName}</strong>
                  {fullName && <small>{user.email}</small>}
                </Dropdown.Header>
                <Dropdown.Item as={Link} to="/notifications">Updates</Dropdown.Item>
                <Dropdown.Item as={Link} to="/profile">Profile settings</Dropdown.Item>
                <Dropdown.Divider />
                <Dropdown.Item as="button" type="button" onClick={handleSignOut} disabled={signingOut}>
                  {signingOut ? 'Signing out...' : 'Sign out'}
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown>
            );
          })()}
          <Navbar.Toggle
            aria-controls="primary-navigation"
            aria-label="Toggle navigation"
            aria-expanded={navExpanded}
          />
          <MotionPress>
            <button
              className="theme-toggle"
              type="button"
              aria-label={`Switch to ${nextTheme} mode`}
              aria-pressed={theme === 'dark'}
              title={`Switch to ${nextTheme} mode`}
              onClick={() => {
                setThemeWasToggled(true);
                onThemeToggle();
              }}
            >
              <ThemeIcon key={theme} theme={theme} animate={motionEnabled && themeWasToggled} />
            </button>
          </MotionPress>
        </div>
      </Container>
    </Navbar>
  );
}
