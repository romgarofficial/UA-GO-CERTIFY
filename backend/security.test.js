// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { decryptCode, encryptCode, hashPassword, isUaEmail, normalizeEmail, validPassword, verifyPassword } from './security.js';

describe('credential protection', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('accepts only UA email addresses and passwords meeting the new requirements', () => {
    expect(isUaEmail(normalizeEmail(' Student@UA.EDU.PH '))).toBe(true);
    for (const email of ['student@example.com', 'student@sub.ua.edu.ph', 'student@ua.edu.ph.example.com']) {
      expect(isUaEmail(normalizeEmail(email))).toBe(false);
    }
    expect(validPassword('Abc1234')).toBe(false);
    expect(validPassword('abcdefgh1')).toBe(false);
    expect(validPassword('Abcdefgh')).toBe(false);
    expect(validPassword('Abcdefg1')).toBe(false);
    expect(validPassword('Abcdefg1!')).toBe(true);
    expect(validPassword(`A1${'é'.repeat(64)}`)).toBe(false);
  });

  it('salts password hashes and verifies the password', async () => {
    const first = await hashPassword('correct horse battery staple');
    const second = await hashPassword('correct horse battery staple');
    expect(first).not.toBe(second);
    expect(await verifyPassword('correct horse battery staple', first)).toBe(true);
    expect(await verifyPassword('incorrect password', first)).toBe(false);
  });

  it('encrypts assignments with authentication and detects tampering', () => {
    vi.stubEnv('MONGODB_URI', 'mongodb://127.0.0.1/test');
    vi.stubEnv('APP_SECRET', 'test-secret-with-more-than-thirty-two-bytes');
    vi.stubEnv('APP_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('ADMIN_EMAIL', undefined);
    const encrypted = encryptCode('example-code');
    expect(encrypted).not.toContain('example-code');
    expect(decryptCode(encrypted)).toBe('example-code');
    expect(decryptCode('AAAAAAAAAAAAAAAA.8or5M-71UD36sUROzvJa1Q.9yT8oJ0pKKqmhVo')).toBe('legacy-code');
    const parts = encrypted.split('.');
    parts[2] = `${parts[2][0] === 'A' ? 'B' : 'A'}${parts[2].slice(1)}`;
    expect(() => decryptCode(parts.join('.'))).toThrow();
  });

  it('logs configuration errors without exposing values to clients or logs', async () => {
    vi.stubEnv('MONGODB_URI', 'mongodb://127.0.0.1/test');
    vi.stubEnv('APP_SECRET', 'short-secret');
    vi.stubEnv('APP_ORIGIN', 'https://example.com');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await request(createApp()).get('/api/auth/me').expect(500);
    expect(response.body.error).toBe('The service could not complete your request. Please try again later.');
    expect(log).toHaveBeenCalledWith('GO CERTIFY configuration error:', 'APP_SECRET must be at least 32 bytes.');
    expect(JSON.stringify(log.mock.calls)).not.toContain('short-secret');
    expect(JSON.stringify(response.body)).not.toContain('short-secret');
  });

});
