export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  databaseURL: string;
}

export const DEFAULT_FIREBASE_CONFIG: FirebaseClientConfig = {
  apiKey: 'AIzaSyA_9vWXfOe5IdVZGlzagoRiig4CTZ_ymE8',
  authDomain: 'collabextra-d26f8.firebaseapp.com',
  projectId: 'collabextra-d26f8',
  storageBucket: 'collabextra-d26f8.firebasestorage.app',
  messagingSenderId: '956824102076',
  appId: '1:956824102076:web:9049a9a1ba535a3480dcb9',
  measurementId: 'G-W6BHEHR0SY',
  databaseURL: 'https://collabextra-d26f8-default-rtdb.asia-southeast1.firebasedatabase.app',
};

function readEnv(key: string): string {
  const env = (typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env
    : {}) as Record<string, string | undefined>;
  return (env[key] || '').trim();
}

export function getFirebaseClientConfig(): FirebaseClientConfig {
  const projectId = readEnv('VITE_FIREBASE_PROJECT_ID') || DEFAULT_FIREBASE_CONFIG.projectId;
  const apiKey = readEnv('VITE_FIREBASE_API_KEY') || DEFAULT_FIREBASE_CONFIG.apiKey;
  const appId = readEnv('VITE_FIREBASE_APP_ID') || DEFAULT_FIREBASE_CONFIG.appId;
  const databaseURL = (
    readEnv('VITE_FIREBASE_DATABASE_URL') || DEFAULT_FIREBASE_CONFIG.databaseURL
  ).replace(/\/+$/, '');

  return {
    apiKey,
    authDomain: readEnv('VITE_FIREBASE_AUTH_DOMAIN') || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: readEnv('VITE_FIREBASE_STORAGE_BUCKET') || `${projectId}.firebasestorage.app`,
    messagingSenderId:
      readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || DEFAULT_FIREBASE_CONFIG.messagingSenderId,
    appId,
    measurementId:
      readEnv('VITE_FIREBASE_MEASUREMENT_ID') || DEFAULT_FIREBASE_CONFIG.measurementId,
    databaseURL,
  };
}

export function getFirebaseDatabaseUrl(): string {
  return getFirebaseClientConfig().databaseURL;
}

let analyticsInitPromise: Promise<boolean> | null = null;

export async function initFirebaseAnalytics(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (analyticsInitPromise) return analyticsInitPromise;

  analyticsInitPromise = new Promise<boolean>((resolve) => {
    try {
      const measurementId = getFirebaseClientConfig().measurementId?.trim();
      if (!measurementId) {
        resolve(false);
        return;
      }

      const win = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      win.dataLayer = win.dataLayer || [];
      if (typeof win.gtag !== 'function') {
        win.gtag = (...args: unknown[]) => {
          win.dataLayer?.push(args);
        };
      }
      win.gtag('js', new Date());
      win.gtag('config', measurementId, { send_page_view: true });

      const existing = document.querySelector(
        `script[src*="googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}"]`
      );
      if (!existing) {
        const script = document.createElement('script');
        script.async = true;
        script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
        document.head.appendChild(script);
      }
      resolve(true);
    } catch {
      resolve(false);
    }
  });

  return analyticsInitPromise;
}
