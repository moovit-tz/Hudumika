// Runs once when the Next server starts (Node runtime only).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') await import('./lib/visitor-intl');
}
