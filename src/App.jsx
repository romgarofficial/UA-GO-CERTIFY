import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './App.css';
import { AuthProvider } from './AuthContext';
import AppNavbar from './components/AppNavbar';
import LoadingScreen from './components/LoadingScreen';
import ProtectedRoute from './components/ProtectedRoute';
import WorkspaceShell from './components/WorkspaceShell';
import NotFound from './pages/NotFound';

const Landing = lazy(() => import('./pages/Landing'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Manage = lazy(() => import('./pages/Manage'));
const ClassDetail = lazy(() => import('./pages/ClassDetail'));
const Imports = lazy(() => import('./pages/Imports'));
const Reports = lazy(() => import('./pages/Reports'));
const Admin = lazy(() => import('./pages/Admin'));
const Users = lazy(() => import('./pages/Users'));
const Vouchers = lazy(() => import('./pages/Vouchers'));
const RateLimits = lazy(() => import('./pages/RateLimits'));
const Profile = lazy(() => import('./pages/Profile'));
const Notifications = lazy(() => import('./pages/Notifications'));

function getInitialTheme() {
  const savedTheme = window.localStorage.getItem('ua-gmetrix-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    return savedTheme;
  }

  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function App() {
  const [theme, setTheme] = useState(getInitialTheme);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem('ua-gmetrix-theme', theme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.content = theme === 'dark' ? '#0e1420' : '#f5f3ed';
    }
  }, [theme]);

  return (
    <BrowserRouter>
      <AuthProvider>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <AppNavbar
        theme={theme}
        onThemeToggle={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
      />
      <WorkspaceShell><main id="main-content" tabIndex="-1">
        <Suspense fallback={<LoadingScreen label="Opening page" />}>
        <Routes>
          <Route path="/" element={<ProtectedRoute guestOnly><Landing /></ProtectedRoute>} />
          <Route path="/sign-up" element={<ProtectedRoute guestOnly><AuthPage mode="register" /></ProtectedRoute>} />
          <Route path="/sign-up/confirm" element={<ProtectedRoute guestOnly><AuthPage mode="confirm" /></ProtectedRoute>} />
          <Route path="/login" element={<ProtectedRoute guestOnly><AuthPage mode="login" /></ProtectedRoute>} />
          <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
          <Route path="/notifications" element={<ProtectedRoute><Notifications /></ProtectedRoute>} />
          <Route path="/manage" element={<ProtectedRoute roles={['teacher', 'admin']}><Manage /></ProtectedRoute>} />
          <Route path="/manage/imports" element={<ProtectedRoute roles={['teacher', 'admin']}><Imports /></ProtectedRoute>} />
          <Route path="/manage/classes/:id" element={<ProtectedRoute roles={['teacher', 'admin']}><ClassDetail /></ProtectedRoute>} />
          <Route path="/manage/classes/:id/:panel" element={<ProtectedRoute roles={['teacher', 'admin']}><ClassDetail /></ProtectedRoute>} />
          <Route path="/admin" element={<ProtectedRoute roles={['admin']}><Admin /></ProtectedRoute>} />
          <Route path="/admin/users" element={<ProtectedRoute roles={['admin']}><Users /></ProtectedRoute>} />
          <Route path="/admin/vouchers" element={<ProtectedRoute roles={['admin']}><Vouchers /></ProtectedRoute>} />
          <Route path="/admin/rate-limits" element={<ProtectedRoute roles={['admin']}><RateLimits /></ProtectedRoute>} />
          <Route path="/admin/:section" element={<ProtectedRoute roles={['admin']}><Admin /></ProtectedRoute>} />
          <Route path="/reports" element={<ProtectedRoute roles={['teacher', 'admin']}><Reports /></ProtectedRoute>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
      </main></WorkspaceShell>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
