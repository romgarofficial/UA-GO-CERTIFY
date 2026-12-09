import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getConfig } from './config.js';

const scrypt = promisify(scryptCallback);

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isUaEmail(email) {
  return email.length <= 254 && /^[a-z0-9._%+-]+@ua\.edu\.ph$/.test(email);
}

export function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && Buffer.byteLength(password) <= 128 &&
    /[A-Z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);
}

export function defaultPassword(lastName) {
  const suffix = String(lastName || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return suffix ? `GOCERTIFY${suffix}` : '';
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  const parts = storedHash.split(':');
  if (parts.length !== 2 || !/^[0-9a-f]{32}$/.test(parts[0]) || !/^[0-9a-f]{128}$/.test(parts[1])) {
    throw new Error('Stored password hash has an invalid format.');
  }
  const expected = Buffer.from(parts[1], 'hex');
  const actual = await scrypt(password, Buffer.from(parts[0], 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

export const randomToken = () => randomBytes(32).toString('hex');
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
export const codeDigest = (code) => hashToken(String(code).trim());
function codeKey() {
  // Keep the original label to decrypt data created before the rebrand.
  return createHmac('sha256', getConfig().secret).update('ua-certify-code-encryption-v1').digest();
}

export function encryptCode(code) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', codeKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
}

export function decryptCode(value) {
  const [iv, tag, ciphertext] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', codeKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
