/**
 * Armory Ledger — Zero-Knowledge Web Crypto Engine
 * Uses PBKDF2-HMAC-SHA256 (600,000 iterations) + AES-256-GCM authenticated encryption.
 * Every vault save generates a fresh random 96-bit IV.
 */
(function (global) {
  'use strict';

  const VAULT_FORMAT = 'armory-ledger-vault';
  const FORMAT_VERSION = 1;
  const PBKDF2_ITERATIONS = 600000;

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function isCryptoAvailable() {
    return Boolean(global.crypto && global.crypto.subtle && global.crypto.getRandomValues);
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function randomBytes(length) {
    const arr = new Uint8Array(length);
    global.crypto.getRandomValues(arr);
    return arr;
  }

  async function deriveAesKey(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
    if (!isCryptoAvailable()) {
      throw new Error(
        'Web Crypto API requires HTTPS or localhost. Please open this app over HTTPS (such as GitHub Pages) or localhost.'
      );
    }
    const keyMaterial = await global.crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return global.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /**
   * Encrypts a JS object into a portable, authenticated AES-256-GCM envelope.
   */
  async function encryptVault(payloadObj, password, existingSaltB64 = null) {
    const salt = existingSaltB64 ? base64ToBytes(existingSaltB64) : randomBytes(16);
    const iv = randomBytes(12);
    const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);
    const plaintext = encoder.encode(JSON.stringify(payloadObj));

    const cipherBuffer = await global.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plaintext
    );

    return {
      format: VAULT_FORMAT,
      version: FORMAT_VERSION,
      kdf: 'PBKDF2-HMAC-SHA256',
      iterations: PBKDF2_ITERATIONS,
      cipher: 'AES-256-GCM',
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      updatedAt: new Date().toISOString(),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    };
  }

  /**
   * Decrypts a vault envelope using the user-supplied master password.
   * Throws a clear error if password is wrong or data is corrupted.
   */
  async function decryptVault(envelope, password) {
    if (!envelope || envelope.format !== VAULT_FORMAT || !envelope.ciphertext || !envelope.salt || !envelope.iv) {
      throw new Error('Invalid vault file format.');
    }
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const iterations = Number(envelope.iterations) || PBKDF2_ITERATIONS;

    const key = await deriveAesKey(password, salt, iterations);

    try {
      const plainBuffer = await global.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        ciphertext
      );
      return JSON.parse(decoder.decode(plainBuffer));
    } catch (_err) {
      throw new Error('Incorrect vault password or corrupted vault file.');
    }
  }

  /**
   * Evaluates password strength for the user-chosen master passphrase.
   */
  function evaluatePasswordStrength(password) {
    if (!password) {
      return { score: 0, label: 'Enter a master password', color: 'var(--border-strong)', percent: 0 };
    }
    let score = 0;
    if (password.length >= 8) score += 1;
    if (password.length >= 12) score += 1;
    if (password.length >= 16) score += 1;
    if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
    if (/\d/.test(password)) score += 1;
    if (/[^A-Za-z0-9]/.test(password)) score += 1;

    if (password.length < 8) {
      return { score: 1, label: 'Too short (use at least 8 characters)', color: 'var(--status-danger)', percent: 20 };
    }
    if (score <= 2) {
      return { score: 2, label: 'Weak — add length or mixed characters', color: 'var(--status-danger)', percent: 38 };
    }
    if (score <= 4) {
      return { score: 3, label: 'Good — a longer passphrase is even safer', color: 'var(--status-warn)', percent: 68 };
    }
    return { score: 4, label: 'Strong master passphrase', color: 'var(--status-ok)', percent: 100 };
  }

  function generateId(prefix = 'fa') {
    if (global.crypto && global.crypto.getRandomValues) {
      const bytes = randomBytes(6);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${prefix}_${hex}`;
    }
    return `${prefix}_${Math.random().toString(16).slice(2, 14)}`;
  }

  global.VaultCrypto = {
    VAULT_FORMAT,
    FORMAT_VERSION,
    PBKDF2_ITERATIONS,
    isCryptoAvailable,
    encryptVault,
    decryptVault,
    evaluatePasswordStrength,
    generateId,
  };
})(window);
