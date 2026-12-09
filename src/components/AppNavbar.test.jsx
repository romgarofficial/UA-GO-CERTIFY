import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppNavbar from './AppNavbar';

const auth = vi.hoisted(() => ({ user: null, loading: false, signOut: vi.fn() }));
vi.mock('../AuthContext', () => ({ useAuth: () => auth }));
vi.mock('./MotionPress', () => ({
  default: ({ children }) => children,
  motionEnabled: false,
}));
const feedback = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock('../services/feedback', () => feedback);

function Location() {
  const { pathname } = useLocation();
  return <span data-testid="location">{pathname}</span>;
}

afterEach(() => {
  auth.user = null;
  auth.loading = false;
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function renderNavbar(path = '/') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(
    <MemoryRouter initialEntries={[path]}>
      <AppNavbar theme="light" onThemeToggle={() => {}} />
      <Location />
    </MemoryRouter>
  ));
  return {
    container,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe('AppNavbar', () => {
  it.each([
    [null, ['/login', '/sign-up'], ['/dashboard', '/manage', '/reports']],
    ['student', ['/dashboard'], ['/login', '/sign-up', '/manage', '/reports']],
    ['teacher', ['/dashboard', '/manage', '/reports'], ['/login', '/sign-up']],
    ['admin', ['/dashboard', '/manage', '/reports'], ['/login', '/sign-up']],
  ])('shows navigation permitted for %s', async (role, shown, hidden) => {
    auth.user = role ? { role } : null;
    const { container, cleanup } = await renderNavbar();
    try {
      for (const path of shown) expect(container.querySelector(`.app-nav a[href="${path}"]`)).not.toBeNull();
      for (const path of hidden) expect(container.querySelector(`.app-nav a[href="${path}"]`)).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('updates and closes the mobile navigation after selecting a link', async () => {
    const { container, cleanup } = await renderNavbar();
    try {
      const toggle = container.querySelector('[aria-controls="primary-navigation"]');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      await act(async () => toggle.click());
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      await act(async () => container.querySelector('.app-nav a[href="/"]').click());
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      await act(async () => toggle.click());
      await act(async () => container.querySelector('.app-nav a[href="/login"]').click());
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector('[data-testid="location"]').textContent).toBe('/login');
    } finally {
      await cleanup();
    }
  });

  it('redirects home after signing out and shows a dialog when sign-out fails', async () => {
    auth.user = { role: 'student' };
    auth.signOut.mockRejectedValueOnce(new Error('Sign out failed')).mockResolvedValueOnce();
    const { container, cleanup } = await renderNavbar('/dashboard');
    try {
      const signOut = async () => {
        const toggle = container.querySelector('#profile-menu');
        await act(async () => toggle.click());
        const item = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Sign out'));
        await act(async () => item.click());
      };
      await signOut();
      expect(feedback.notifyError).toHaveBeenCalledWith('Sign out failed', 'Unable to sign out');
      expect(container.querySelector('[data-testid="location"]').textContent).toBe('/dashboard');
      await signOut();
      expect(container.querySelector('[data-testid="location"]').textContent).toBe('/');
    } finally {
      await cleanup();
    }
  });
});
