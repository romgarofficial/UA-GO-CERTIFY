import { createPublicKey, createVerify, timingSafeEqual } from 'node:crypto';
import { isUaEmail, normalizeEmail } from './security.js';

const HOSTED_DOMAIN = 'ua.edu.ph';
let certCache = { keys: [], expires: 0 };

export function googleConfigured() {
  const id = process.env.GOOGLE_CLIENT_ID || '';
  const secret = process.env.GOOGLE_CLIENT_SECRET || '';
  return id.length >= 10 && secret.length >= 10;
}

export function passwordSignupAllowed() {
  return process.env.SSO_REQUIRED !== 'true';
}

export function googleRedirectUri(origin) {
  return `${origin}/api/auth/google/callback`;
}

export function googleAuthorizationUrl({ clientId, origin, state, nonce }) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', googleRedirectUri(origin));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('hd', HOSTED_DOMAIN);
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('access_type', 'online');
  return url.toString();
}

export function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  return timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

export async function exchangeGoogleCode({ code, origin, clientId, clientSecret }) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: googleRedirectUri(origin),
      grant_type: 'authorization_code',
    }),
  });
  if (!response.ok) throw new Error('exchange');
  const body = await response.json();
  if (!body || typeof body.id_token !== 'string') throw new Error('exchange');
  return body.id_token;
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

async function googleCerts() {
  if (certCache.expires > Date.now() && certCache.keys.length) return certCache.keys;
  const response = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!response.ok) throw new Error('certs');
  const body = await response.json();
  if (!Array.isArray(body.keys)) throw new Error('certs');
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1] || 3600);
  certCache = { keys: body.keys, expires: Date.now() + Math.min(maxAge, 86400) * 1000 };
  return body.keys;
}

function cleanName(value, fallback) {
  const cleaned = typeof value === 'string' ? value.replace(/[\r\n]/g, ' ').trim().slice(0, 100) : '';
  return cleaned || fallback;
}

export async function verifyGoogleIdToken(idToken, { audience, nonce }) {
  if (typeof idToken !== 'string') throw new Error('token');
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error('token');
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('alg');
  const jwk = (await googleCerts()).find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw new Error('kid');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  if (!verifier.verify(createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) {
    throw new Error('sig');
  }
  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') throw new Error('iss');
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(audience)) throw new Error('aud');
  if (typeof payload.exp !== 'number' || payload.exp < now) throw new Error('exp');
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255) throw new Error('sub');
  if (payload.nonce !== nonce) throw new Error('nonce');
  if (payload.email_verified !== true) throw new Error('email');
  const email = normalizeEmail(payload.email);
  if (!isUaEmail(email) || payload.hd !== HOSTED_DOMAIN) throw new Error('domain');
  const local = email.split('@')[0].replace(/[^a-z0-9 .'-]/gi, ' ').trim().slice(0, 100) || 'Student';
  return {
    sub: payload.sub,
    email,
    firstName: cleanName(payload.given_name, local),
    lastName: cleanName(payload.family_name, 'Student'),
  };
}
