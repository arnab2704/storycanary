import { createHash } from 'node:crypto';

/** Same address however it was typed: trimmed and lower-case. */
export const normaliseEmail = (email: string) => email.trim().toLowerCase();

/**
 * A one-way fingerprint of an address (SHA-256 of the normalised address). Limits, the send log and the
 * "left the list" record use it, so they don't need to keep the address itself.
 */
export const emailHash = (email: string) => createHash('sha256').update(normaliseEmail(email)).digest('hex');

/** "owner@shop.example" → "o***@shop.example", for logs that a person reads. */
export function maskEmail(email: string): string {
  const [local, domain] = normaliseEmail(email).split('@');
  return domain ? `${local.slice(0, 1)}***@${domain}` : '***';
}
