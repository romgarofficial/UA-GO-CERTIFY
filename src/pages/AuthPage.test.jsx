import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AuthPage from './AuthPage';

const mocks = vi.hoisted(() => ({ api: vi.fn(), setUser: vi.fn(), navigate: vi.fn() }));
vi.mock('../services/api', () => ({ api: mocks.api }));
vi.mock('../AuthContext', () => ({ useAuth: () => ({ setUser: mocks.setUser }) }));
vi.mock('../components/MotionPress', () => ({ default: ({ children }) => children, motionEnabled: true }));
vi.mock('react-router-dom', async (importOriginal) => ({
  ...await importOriginal(),
  useNavigate: () => mocks.navigate,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('authentication response', () => {
  it('offers Google sign-up without a manual registration form', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.api.mockImplementation((path) => (
      String(path).startsWith('/auth/options')
        ? Promise.resolve({ google: true, passwordSignup: false })
        : Promise.resolve({})
    ));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<MemoryRouter><AuthPage mode="register" /></MemoryRouter>));
      await vi.waitFor(() => expect(container.querySelector('a[href="/api/auth/google/start"]')).not.toBeNull());
      expect(container.querySelector('#auth-first-name')).toBeNull();
      expect(container.querySelector('#auth-password')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('shows accurate password length, byte limit, and matching feedback', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.api.mockResolvedValue({ fullName: 'Test User', email: 'test@ua.edu.ph', firstName: 'Test', lastName: 'User' });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<MemoryRouter><AuthPage mode="confirm" /></MemoryRouter>));
      await vi.waitFor(() => expect(container.querySelector('#auth-password')).not.toBeNull());
      expect(container.querySelector('#auth-full-name').value).toBe('TEST USER');
      const setValue = async (id, value) => {
        await act(async () => {
          const input = container.querySelector(`#${id}`);
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
      };
      await setValue('auth-password', 'short');
      expect(container.querySelector('#password-requirements').textContent).toContain('NeededAt least 8 characters');
      await setValue('auth-password', 'é'.repeat(65));
      expect(container.querySelector('#password-length-error').textContent).toBe('Password is too long. Use fewer characters.');
      await setValue('auth-password', 'password123');
      expect(container.querySelector('#password-requirements').textContent).toContain('NeededAt least one capital letter');
      await setValue('auth-password', 'Password');
      expect(container.querySelector('#password-requirements').textContent).toContain('NeededAt least one number');
      await setValue('auth-password', 'Password1');
      expect(container.querySelector('#password-requirements').textContent).toContain('NeededAt least one special character');
      await setValue('auth-password', 'Password123!');
      await setValue('auth-confirm-password', 'different');
      expect(container.querySelector('#password-match').textContent).toContain('Passwords do not match.');
      await setValue('auth-confirm-password', 'Password123!');
      expect(container.querySelector('#password-match').textContent).toContain('Passwords match.');
      expect(container.querySelector('#password-requirements').textContent).toContain('MetAt least 8 characters');
      await vi.waitFor(() => expect(container.querySelector('.password-strength-heading').textContent).toContain('Weak'));
      await setValue('auth-password', 'Correct horse battery staple 1');
      await vi.waitFor(() => expect(container.querySelector('.password-strength-heading').textContent).toContain('Strong'));
      expect(container.querySelector('.password-strength-fill').style.width).toBe('100%');
      await setValue('auth-password', 'é'.repeat(65));
      expect(container.querySelector('.password-strength-heading').textContent).toContain('Requirements not met');
      expect(container.querySelector('.password-strength-fill').style.width).toBe('0%');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
