import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { maskToken, maskWebhookUrl } from '@psmile/core';

const ALGO = 'aes-256-gcm';
const ENCRYPTED_PREFIX = 'enc:v1:';

export class LocalSecretCipher {
  private readonly key: Buffer;

  constructor(keyFilePath: string | null) {
    if (!keyFilePath) {
      this.key = randomBytes(32);
      return;
    }

    const dir = path.dirname(keyFilePath);
    fs.mkdirSync(dir, { recursive: true });

    if (fs.existsSync(keyFilePath)) {
      const existing = fs.readFileSync(keyFilePath, 'utf8').trim();
      const decoded = Buffer.from(existing, 'hex');
      if (decoded.length === 32) {
        this.key = decoded;
        return;
      }
    }

    const generated = randomBytes(32);
    fs.writeFileSync(keyFilePath, generated.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
    this.key = generated;
  }

  encrypt(plaintext: string | null | undefined): string | null {
    const trimmed = (plaintext ?? '').trim();
    if (!trimmed) return null;

    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGO, this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(trimmed, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${ENCRYPTED_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(stored: string | null | undefined): string | null {
    if (!stored) return null;
    if (!stored.startsWith(ENCRYPTED_PREFIX)) {
      return null;
    }

    const rest = stored.slice(ENCRYPTED_PREFIX.length);
    const parts = rest.split(':');
    if (parts.length !== 3) return null;

    try {
      const iv = Buffer.from(parts[0], 'hex');
      const tag = Buffer.from(parts[1], 'hex');
      const ciphertext = Buffer.from(parts[2], 'hex');
      const decipher = createDecipheriv(ALGO, this.key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  }
}

export function maskSecretUrl(url: string | null | undefined): string | null {
  return maskWebhookUrl(url);
}

export function maskSecretToken(token: string | null | undefined): string | null {
  return maskToken(token);
}
