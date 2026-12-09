import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { roleHome } from '../roleHome';
import LoadingScreen from './LoadingScreen';

export default function ProtectedRoute({ children, roles, guestOnly = false }) {
  const { user, loading, error, refresh } = useAuth();

  if (loading) return <LoadingScreen label="Checking your account" />;
  if (error) return (
    <div className="workspace-page">
      <p role="alert">{error}</p>
      <button className="text-button" type="button" onClick={refresh}>Try again</button>
    </div>
  );
  if (guestOnly) return user ? <Navigate to={roleHome(user.role)} replace /> : children;
  if (!user) return (
    <div className="workspace-page">
      <h1>Sign in to continue</h1>
      <p>Sign in to see your available codes.</p>
      <Link to="/login">Sign in</Link>
    </div>
  );
  if (roles && !roles.includes(user.role)) return (
    <div className="workspace-page">
      <h1>Access unavailable</h1>
      <p>This page is available to authorized staff only.</p>
      <Link to="/dashboard">Go to your codes</Link>
    </div>
  );
  return children;
}
