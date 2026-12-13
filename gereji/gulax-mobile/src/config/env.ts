export interface MobileEnvConfig {
  appEnv: 'development' | 'staging' | 'production';
  hudumikaApiUrl: string;
  gulaxApiUrl: string;
  ondiIssuer: string;
  ondiClientId: string;
}

export function loadMobileEnv(env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}): MobileEnvConfig {
  const appEnv = (env.EXPO_PUBLIC_APP_ENV as MobileEnvConfig['appEnv']) || 'development';
  const hudumikaApiUrl = (env.EXPO_PUBLIC_HUDUMIKA_API_URL ?? '').trim().replace(/\/+$/, '');
  const gulaxApiUrl = (env.EXPO_PUBLIC_GULAX_API_URL ?? env.EXPO_PUBLIC_GEREJI_API_URL ?? '').trim().replace(/\/+$/, '');
  const ondiIssuer = (env.EXPO_PUBLIC_ONDI_ISSUER ?? '').trim().replace(/\/+$/, '');
  const ondiClientId = (env.EXPO_PUBLIC_ONDI_CLIENT_ID ?? 'hudumika-gereji').trim();

  if (appEnv === 'production' || appEnv === 'staging') {
    for (const [key, val] of [
      ['EXPO_PUBLIC_HUDUMIKA_API_URL', hudumikaApiUrl],
      ['EXPO_PUBLIC_GULAX_API_URL', gulaxApiUrl],
      ['EXPO_PUBLIC_ONDI_ISSUER', ondiIssuer],
    ]) {
      if (!val || val.includes('localhost') || val.includes('127.0.0.1') || !val.startsWith('https://')) {
        throw new Error(`${key} must be an https:// origin in ${appEnv}`);
      }
    }
  }

  return {
    appEnv,
    hudumikaApiUrl: hudumikaApiUrl || 'http://127.0.0.1:3001',
    gulaxApiUrl: gulaxApiUrl || 'http://127.0.0.1:3003',
    ondiIssuer: ondiIssuer || 'http://127.0.0.1:3001',
    ondiClientId,
  };
}
