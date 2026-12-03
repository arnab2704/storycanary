/** Runs once when the server starts. In production, warn about site settings that are still missing from .env. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production') return;
  const { siteInfo, siteConfigWarnings } = await import('./lib/config');
  for (const w of siteConfigWarnings(siteInfo())) console.warn(`[config] ${w}`);
}
