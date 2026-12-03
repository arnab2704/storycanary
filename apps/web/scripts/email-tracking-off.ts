/**
 * npm run email:tracking-off — turns off Resend's open and click tracking for EMAIL_FROM's domain.
 * Resend sets tracking per domain (there is no per-email switch), so run this once after adding the domain.
 * Needs RESEND_API_KEY to be a full-access key for this one run (a sending-only key can't change domains).
 */
import { emailEnv } from '../lib/config';
import { turnOffResendTracking } from '../lib/email/resend-sender';

const env = emailEnv();
if (!env.resendApiKey || !process.env.EMAIL_FROM) {
  console.error('Set RESEND_API_KEY and EMAIL_FROM in .env first.');
  process.exit(1);
}
try {
  console.log(await turnOffResendTracking({ apiKey: env.resendApiKey, from: env.from }));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
