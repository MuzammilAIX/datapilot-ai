import { describe, expect, it } from 'vitest';
import {
  generateResetToken,
  generateSixDigitCode,
  hashPassword,
  hashResetSecret,
  signSessionToken,
  timingSafeHexEqual,
  verifyPassword,
  verifySessionToken,
} from '../authCrypto.ts';

describe('authCrypto security primitives', () => {
  it('hashes and verifies passwords with per-user scrypt salts', () => {
    const hashA = hashPassword('StrongPass!99');
    const hashB = hashPassword('StrongPass!99');
    expect(hashA).not.toBe(hashB);
    expect(verifyPassword('StrongPass!99', hashA)).toBe(true);
    expect(verifyPassword('WrongPass!99', hashA)).toBe(false);
    expect(verifyPassword('StrongPass!99', 'malformed')).toBe(false);
  });

  it('signs and verifies custom session Bearer tokens and rejects tampered tokens', () => {
    const token = signSessionToken({
      uid: 'local-123',
      email: 'analyst@example.com',
      displayName: 'analyst_bi',
      username: 'analyst_bi',
      phone: '+923001234567',
    });

    const verified = verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.uid).toBe('local-123');
    expect(verified?.username).toBe('analyst_bi');

    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(verifySessionToken(tampered)).toBeNull();
  });

  it('generates 6-digit codes, random reset tokens, and timing-safe HMAC verification', () => {
    const code = generateSixDigitCode();
    expect(code).toMatch(/^\d{6}$/);

    const codeHash = hashResetSecret(code);
    expect(timingSafeHexEqual(codeHash, hashResetSecret(code))).toBe(true);
    expect(timingSafeHexEqual(codeHash, hashResetSecret('000000'))).toBe(false);

    const tokenA = generateResetToken();
    const tokenB = generateResetToken();
    expect(tokenA).not.toBe(tokenB);
    expect(tokenA.length).toBeGreaterThanOrEqual(32);
  });
});
