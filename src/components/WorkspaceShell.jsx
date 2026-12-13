import React, { useEffect, useState } from 'react';
import {
  Award, BarChart3, Bell, CalendarRange, ClipboardCheck, Gauge, GraduationCap, KeyRound,
  LayoutDashboard, School, Settings, Ticket, Upload, Users,
} from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { api } from '../services/api';
import { motionEnabled } from './MotionPress';

const icons = {
  '/admin': LayoutDashboard,
  '/admin/school-years': CalendarRange,
  '/admin/certifications': Award,
  '/admin/vouchers': Ticket,
  '/admin/users': Users,
  '/admin/applications': ClipboardCheck,
  '/admin/classes': School,
  '/admin/rate-limits': Gauge,
  '/manage': GraduationCap,
  '/manage/imports': Upload,
  '/reports': BarChart3,
  '/dashboard': KeyRound,
  '/notifications': Bell,
  '/profile': Settings,
};

function ShellLink({ to, end, children }) {
  const Icon = icons[to];
  return (
    <NavLink to={to} end={end} className="workspace-nav-link">
      {Icon && <Icon className="nav-icon" size={16} strokeWidth={1.8} aria-hidden="true" />}
      <span>{children}</span>
    </NavLink>
  );
}

export default function WorkspaceShell({ children }) {
  const { user } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [unread, setUnread] = useState(0);
  const location = useLocation();

  useEffect(() => { setExpanded(false); }, [location.pathname]);

  useEffect(() => {
    if (!user) return undefined;
    let ignore = false;
    const load = () => api('/notifications').then((data) => {
      if (!ignore) setUnread(data.unread || 0);
    }).catch(() => {});
    load();
    window.addEventListener('updates-changed', load);
    return () => {
      ignore = true;
      window.removeEventListener('updates-changed', load);
    };
  }, [location.pathname, user]);

  useEffect(() => {
    if (!motionEnabled || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    document.documentElement.classList.add('motion-on');
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        entry.target.classList.toggle('is-revealed', entry.isIntersecting);
      });
    }, { threshold: 0.18, rootMargin: '0px 0px -8% 0px' });
    const watch = () => {
      document.querySelectorAll('.workspace-heading, .workspace-card, .report-stats').forEach((node) => observer.observe(node));
    };
    watch();
    const mutations = new MutationObserver(watch);
    mutations.observe(document.getElementById('main-content') || document.body, { childList: true, subtree: true });
    return () => {
      mutations.disconnect();
      observer.disconnect();
      document.documentElement.classList.remove('motion-on');
    };
  }, [location.pathname, user]);

  if (!user) return children;

  const admin = user.role === 'admin';
  const staff = admin || user.role === 'teacher';
  const primary = admin ? [
    { to: '/admin', label: 'Overview', end: true },
    { to: '/admin/school-years', label: 'School years' },
    { to: '/admin/certifications', label: 'Certifications' },
    { to: '/admin/vouchers', label: 'Exam vouchers' },
    { to: '/admin/users', label: 'Users' },
    { to: '/admin/applications', label: 'Teacher applications' },
    { to: '/admin/classes', label: 'Class oversight' },
    { to: '/admin/rate-limits', label: 'Rate limits' },
  ] : user.role === 'student' ? [
    { to: '/dashboard', label: 'My codes' },
  ] : [
    { to: '/dashboard', label: 'My codes' },
    { to: '/manage', label: 'Classes', end: true },
    { to: '/manage/imports', label: 'Imports' },
    { to: '/reports', label: 'Reports' },
  ];
  const links = admin ? [
    { to: '/dashboard', label: 'My codes' },
    { to: '/manage', label: 'Classes', end: true },
    { to: '/manage/imports', label: 'Imports' },
    { to: '/reports', label: 'Reports' },
  ] : [];

  return (
    <div className="workspace-shell">
      <aside className="workspace-sidebar">
        <button type="button" className="workspace-sidebar-toggle" aria-controls="workspace-navigation"
          aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
          Workspace menu <span aria-hidden="true">{expanded ? '-' : '+'}</span>
        </button>
        <nav id="workspace-navigation" className={`workspace-navigation${expanded ? ' is-expanded' : ''}`} aria-label="Workspace navigation">
          <p className="workspace-nav-label">{admin ? 'Administration' : staff ? 'Teaching' : 'Student workspace'}</p>
          {primary.map((link) => <ShellLink key={link.to} to={link.to} end={link.end}>{link.label}</ShellLink>)}
          {links.length > 0 && <>
            <p className="workspace-nav-label">Workspace</p>
            {links.map((link) => <ShellLink key={link.to} to={link.to} end={link.end}>{link.label}</ShellLink>)}
          </>}
          <p className="workspace-nav-label">Account</p>
          <ShellLink to="/notifications">{unread ? `Updates (${unread})` : 'Updates'}</ShellLink>
          <ShellLink to="/profile">Profile settings</ShellLink>
        </nav>
      </aside>
      <div className="workspace-shell-content" key={location.pathname}>{children}</div>
    </div>
  );
}