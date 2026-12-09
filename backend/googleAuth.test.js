// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { passwordSignupAllowed, safeEqual, verifyGoogleIdToken } from './googleAuth.js';

describe('Google sign-in guards', () => {
  it('compares SSO state without accepting a different length', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual(undefined, 'abc')).toBe(false);
  });

  it('rejects a malformed identity token before contacting Google', async () => {
    await expect(verifyGoogleIdToken('not-a-token', { audience: 'client', nonce: 'nonce' })).rejects.toThrow();
  });

  it('keeps password sign-up available until SSO is required', () => {
    const previous = process.env.SSO_REQUIRED;
    delete process.env.SSO_REQUIRED;
    expect(passwordSignupAllowed()).toBe(true);
    process.env.SSO_REQUIRED = 'true';
    expect(passwordSignupAllowed()).toBe(false);
    if (previous === undefined) delete process.env.SSO_REQUIRED;
    else process.env.SSO_REQUIRED = previous;
  });
});