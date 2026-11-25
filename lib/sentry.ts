import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';

function readDsn(): string {
  const fromExtra = Constants.expoConfig?.extra?.sentryDsn;
  if (typeof fromExtra === 'string' && fromExtra.startsWith('http')) return fromExtra;
  const fromEnv = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (typeof fromEnv === 'string' && fromEnv.startsWith('http')) return fromEnv;
  return '';
}

let started = false;

/** No-op when DSN is missing so local demos stay quiet. */
export function initSentry(): void {
  if (started) return;
  const dsn = readDsn();
  if (!dsn) return;

  Sentry.init({
    dsn,
    tracesSampleRate: 0.2,
  });
  started = true;
}

export { Sentry };
