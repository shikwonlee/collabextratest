import { getFirebaseDatabaseUrl, initFirebaseAnalytics } from '../lib/firebase';
import {
  LiveChatMessage,
  LiveChatModerator,
  LiveChatProfile,
  LiveChatReplyRef,
} from '../types/liveChat';
import {
  detectSameOriginNodeBackend,
  fetchWithTimeout,
  getOrderedEdgeProxyCandidates,
  hasSameOriginNodeBackendSync,
} from '../utils/streamProtection';

const CHAT_PROFILE_STORAGE_KEY = 'collabextra_live_chat_profile';
const VIEWER_ID_STORAGE_KEY = 'collabextra_live_viewer_id';
const WINDOW_NAME_PREFIX = '__COLLABEXTRA_CHAT_STORE__:';
const IDB_NAME = 'collabextra_live_chat_db';
const IDB_STORE = 'kv';
const CACHE_STORAGE_NAME = 'collabextra-chat-store-v1';
const MAX_LIVE_CHAT_MESSAGES = 60;
const ADMIN_TRIGGER_SHA256 =
  'd89cfafd08d435f364abf22f4ffe603bde0d36fedf44478396100ada3fba9207';

function createRandomId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const TAB_SOCKET_ID = createRandomId('tab');
let memoryViewerId: string | null = null;
let memoryChatProfile: LiveChatProfile | null = null;

function readWindowNameMap(): Record<string, string> {
  try {
    if (typeof window === 'undefined' || typeof window.name !== 'string') return {};
    if (!window.name.startsWith(WINDOW_NAME_PREFIX)) return {};
    const parsed = JSON.parse(window.name.slice(WINDOW_NAME_PREFIX.length)) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeWindowNameValue(key: string, value: string): void {
  try {
    if (typeof window === 'undefined') return;
    const currentName = typeof window.name === 'string' ? window.name : '';
    if (currentName && !currentName.startsWith(WINDOW_NAME_PREFIX)) {
      // Preserve non-empty foreign window.name unless both web storages failed
      let webStorageWorks = false;
      try {
        const probeKey = '__ce_probe__';
        window.localStorage.setItem(probeKey, '1');
        webStorageWorks = window.localStorage.getItem(probeKey) === '1';
        window.localStorage.removeItem(probeKey);
      } catch {
        webStorageWorks = false;
      }
      if (webStorageWorks) return;
    }
    const map = readWindowNameMap();
    map[key] = value;
    window.name = `${WINDOW_NAME_PREFIX}${JSON.stringify(map)}`;
  } catch {
    // Ignore window.name write errors
  }
}

function readCookieValue(cookieKey: string): string | null {
  try {
    if (typeof document === 'undefined' || !document.cookie) return null;
    const prefix = `${encodeURIComponent(cookieKey)}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        const decoded = decodeURIComponent(trimmed.slice(prefix.length));
        if (decoded) return decoded;
      }
    }
  } catch {
    // Ignore cookie read errors
  }
  return null;
}

function readStorageValue(key: string): string | null {
  try {
    const val = window.localStorage.getItem(key);
    if (val) return val;
  } catch {
    // Ignore localStorage read errors
  }
  try {
    const val = window.sessionStorage.getItem(key);
    if (val) return val;
  } catch {
    // Ignore sessionStorage read errors
  }
  const fromWindowName = readWindowNameMap()[key];
  if (fromWindowName) return fromWindowName;

  const fromCookie = readCookieValue(key) || readCookieValue(`${key}_p`);
  if (fromCookie) return fromCookie;

  return null;
}

function writeStorageValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore localStorage write errors (e.g. quota exceeded or restricted iframe)
  }
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore sessionStorage write errors
  }
  writeWindowNameValue(key, value);
  try {
    if (typeof document !== 'undefined') {
      const isHttps =
        typeof window !== 'undefined' && window.location?.protocol === 'https:';
      const encodedName = encodeURIComponent(key);
      const encodedVal = encodeURIComponent(value);
      if (isHttps) {
        document.cookie = `${encodedName}=${encodedVal}; path=/; max-age=31536000; SameSite=None; Secure`;
        // CHIPS Partitioned cookie survives cross-site iframes even when 3P cookies are blocked
        document.cookie = `${encodeURIComponent(`${key}_p`)}=${encodedVal}; path=/; max-age=31536000; SameSite=None; Secure; Partitioned`;
      } else {
        document.cookie = `${encodedName}=${encodedVal}; path=/; max-age=31536000; SameSite=Lax`;
      }
    }
  } catch {
    // Ignore cookie write errors
  }
}

async function idbReadValue(key: string): Promise<string | null> {
  try {
    if (typeof window === 'undefined' || !window.indexedDB) return null;
    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (val: string | null) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      const timer = window.setTimeout(() => done(null), 1200);
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => {
        window.clearTimeout(timer);
        done(null);
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const getReq = store.get(key);
          getReq.onsuccess = () => {
            window.clearTimeout(timer);
            db.close();
            done(typeof getReq.result === 'string' ? getReq.result : null);
          };
          getReq.onerror = () => {
            window.clearTimeout(timer);
            db.close();
            done(null);
          };
        } catch {
          window.clearTimeout(timer);
          done(null);
        }
      };
    });
  } catch {
    return null;
  }
}

async function idbWriteValue(key: string, value: string): Promise<void> {
  try {
    if (typeof window === 'undefined' || !window.indexedDB) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = window.setTimeout(done, 1200);
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onerror = () => {
        window.clearTimeout(timer);
        done();
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(value, key);
          tx.oncomplete = () => {
            window.clearTimeout(timer);
            db.close();
            done();
          };
          tx.onerror = () => {
            window.clearTimeout(timer);
            db.close();
            done();
          };
        } catch {
          window.clearTimeout(timer);
          done();
        }
      };
    });
  } catch {
    // Ignore IndexedDB write errors
  }
}

async function cacheReadValue(key: string): Promise<string | null> {
  try {
    if (typeof window === 'undefined' || !('caches' in window)) return null;
    const cache = await window.caches.open(CACHE_STORAGE_NAME);
    const match = await cache.match(`/__collabextra_kv__/${encodeURIComponent(key)}`);
    if (!match) return null;
    const text = await match.text();
    return text || null;
  } catch {
    return null;
  }
}

async function cacheWriteValue(key: string, value: string): Promise<void> {
  try {
    if (typeof window === 'undefined' || !('caches' in window)) return;
    const cache = await window.caches.open(CACHE_STORAGE_NAME);
    await cache.put(
      `/__collabextra_kv__/${encodeURIComponent(key)}`,
      new Response(value, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    );
  } catch {
    // Ignore Cache API write errors
  }
}

function parseChatProfileJson(raw: string | null | undefined): LiveChatProfile | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LiveChatProfile>;
    if (typeof parsed.name === 'string' && parsed.name.trim().length > 0) {
      const cleanViewerId =
        typeof parsed.viewerId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(parsed.viewerId.trim())
          ? parsed.viewerId.trim()
          : getPersistentViewerId();
      return {
        viewerId: cleanViewerId,
        name: sanitizeDisplayName(parsed.name),
        locked: true,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

function commitRestoredProfile(profile: LiveChatProfile): LiveChatProfile {
  memoryViewerId = profile.viewerId;
  memoryChatProfile = profile;
  writeStorageValue(VIEWER_ID_STORAGE_KEY, profile.viewerId);
  writeStorageValue(CHAT_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  return profile;
}

export function getPersistentViewerId(): string {
  if (memoryViewerId) return memoryViewerId;
  const existing = readStorageValue(VIEWER_ID_STORAGE_KEY);
  if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
    memoryViewerId = existing;
    writeStorageValue(VIEWER_ID_STORAGE_KEY, existing);
    return existing;
  }
  const created = createRandomId('v');
  memoryViewerId = created;
  writeStorageValue(VIEWER_ID_STORAGE_KEY, created);
  return created;
}

export function loadSavedChatProfile(): LiveChatProfile | null {
  if (memoryChatProfile && memoryChatProfile.name.trim().length > 0) {
    return memoryChatProfile;
  }
  const parsed = parseChatProfileJson(readStorageValue(CHAT_PROFILE_STORAGE_KEY));
  if (parsed && parsed.name) {
    return commitRestoredProfile(parsed);
  }
  return null;
}

export async function persistChatProfileEverywhere(profile: LiveChatProfile): Promise<void> {
  const serialized = JSON.stringify(profile);
  commitRestoredProfile(profile);

  const tasks: Promise<unknown>[] = [
    idbWriteValue(VIEWER_ID_STORAGE_KEY, profile.viewerId),
    idbWriteValue(CHAT_PROFILE_STORAGE_KEY, serialized),
    cacheWriteValue(VIEWER_ID_STORAGE_KEY, profile.viewerId),
    cacheWriteValue(CHAT_PROFILE_STORAGE_KEY, serialized),
  ];

  // Keep profile persistence local to the browser on Cloudflare Pages / static CDN
  // to avoid Worker + Firebase RTDB calls on every page mount or name save.
  if (hasSameOriginNodeBackendSync()) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch('/api/live-chat/profile', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify({
              viewerId: profile.viewerId,
              name: profile.name,
              savedAt: profile.savedAt,
            }),
          });
          if (!res.ok) {
            const origin = await resolveBackendApiOrigin();
            if (origin) {
              await fetchWithTimeout(
                `${origin}/api/live-chat/profile`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  keepalive: true,
                  body: JSON.stringify({
                    viewerId: profile.viewerId,
                    name: profile.name,
                    savedAt: profile.savedAt,
                  }),
                },
                4000
              );
            }
          }
        } catch {
          // Ignore remote profile backup errors
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
}

export async function hydrateSavedChatProfileAsync(): Promise<LiveChatProfile | null> {
  const syncExisting = loadSavedChatProfile();
  if (syncExisting) {
    void persistChatProfileEverywhere(syncExisting);
    return syncExisting;
  }

  const fromIdb = parseChatProfileJson(await idbReadValue(CHAT_PROFILE_STORAGE_KEY));
  if (fromIdb && fromIdb.name) {
    const committed = commitRestoredProfile(fromIdb);
    void persistChatProfileEverywhere(committed);
    return committed;
  }

  const fromCache = parseChatProfileJson(await cacheReadValue(CHAT_PROFILE_STORAGE_KEY));
  if (fromCache && fromCache.name) {
    const committed = commitRestoredProfile(fromCache);
    void persistChatProfileEverywhere(committed);
    return committed;
  }

  if (!hasSameOriginNodeBackendSync()) {
    return null;
  }

  try {
    const idFromIdb = await idbReadValue(VIEWER_ID_STORAGE_KEY);
    const candidateId =
      idFromIdb && /^[a-zA-Z0-9_-]{8,80}$/.test(idFromIdb)
        ? idFromIdb
        : getPersistentViewerId();
    const qs = new URLSearchParams({ viewerId: candidateId });

    let data: { profile?: Partial<LiveChatProfile> | null } | null = null;
    try {
      const res = await fetchWithTimeout(
        `/api/live-chat/profile?${qs.toString()}`,
        { method: 'GET', credentials: 'same-origin', cache: 'no-store' },
        3500
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('application/json')) {
        data = (await res.json()) as { profile?: Partial<LiveChatProfile> | null };
      }
    } catch {
      // Fall through to remote backend origin
    }

    if (!data?.profile) {
      const origin = await resolveBackendApiOrigin();
      if (origin) {
        const res = await fetchWithTimeout(
          `${origin}/api/live-chat/profile?${qs.toString()}`,
          { method: 'GET', cache: 'no-store' },
          3500
        );
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.includes('application/json')) {
          data = (await res.json()) as { profile?: Partial<LiveChatProfile> | null };
        }
      }
    }

    if (data?.profile && typeof data.profile.name === 'string' && data.profile.name.trim()) {
      const restored: LiveChatProfile = {
        viewerId:
          typeof data.profile.viewerId === 'string' &&
          /^[a-zA-Z0-9_-]{8,80}$/.test(data.profile.viewerId.trim())
            ? data.profile.viewerId.trim()
            : candidateId,
        name: sanitizeDisplayName(data.profile.name),
        locked: true,
        savedAt: typeof data.profile.savedAt === 'number' ? data.profile.savedAt : Date.now(),
      };
      if (restored.name) {
        const committed = commitRestoredProfile(restored);
        void persistChatProfileEverywhere(committed);
        return committed;
      }
    }
  } catch {
    // Ignore remote hydration failures
  }

  return null;
}

export function saveLockedChatProfile(rawName: string): LiveChatProfile {
  const existing = loadSavedChatProfile();
  if (existing) {
    return existing;
  }
  const cleanName = sanitizeDisplayName(rawName);
  if (!cleanName) {
    throw new Error('Please enter a valid display name.');
  }
  const profile: LiveChatProfile = {
    viewerId: getPersistentViewerId(),
    name: cleanName,
    locked: true,
    savedAt: Date.now(),
  };
  commitRestoredProfile(profile);
  void persistChatProfileEverywhere(profile);
  return profile;
}

export function sanitizeDisplayName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

export function sanitizeChatText(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\r?\n+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function sortLiveChatMessages(list: LiveChatMessage[]): LiveChatMessage[] {
  return [...list].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  );
}

export async function isAdminTriggerName(rawName: string): Promise<boolean> {
  const normalized = sanitizeDisplayName(rawName).toLowerCase();
  if (!normalized || typeof crypto === 'undefined' || !crypto.subtle) {
    return false;
  }
  try {
    const encoded = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
    return hex === ADMIN_TRIGGER_SHA256;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Shared Live WebSocket + HTTP/Firestore Fallback Transport
// ---------------------------------------------------------------------------

type CountsListener = (counts: Record<string, number>) => void;

export interface ChatRoomCallbacks {
  onInit: (payload: {
    messages: LiveChatMessage[];
    moderators: LiveChatModerator[];
    isMod: boolean;
  }) => void;
  onMessage: (message: LiveChatMessage) => void;
  onDelete: (messageId: string) => void;
  onModsUpdated: (moderators: LiveChatModerator[], isMod: boolean) => void;
  onConnectionChange?: (connected: boolean) => void;
}

let ws: WebSocket | null = null;
let wsConnecting = false;
let wsConnected = false;
let wsEverConnected = false;
let wsReconnectTimer: number | null = null;
let wsHeartbeatTimer: number | null = null;
let wsRetryAttempt = 0;
let resolvedBackendOrigin: string | null = null;
let activeWatchStreamId: string | null = null;
let latestCounts: Record<string, number> = {};

const wsCapabilityCache = new Map<string, { supported: boolean; checkedAt: number }>();
const countListeners = new Set<CountsListener>();
const watchTokens = new Set<symbol>();

interface ActiveChatSubscription {
  streamId: string;
  viewerId: string;
  viewerName: string;
  callbacks: ChatRoomCallbacks;
}

let activeChatSub: ActiveChatSubscription | null = null;
let rtdbChatCleanupFn: (() => void) | null = null;
let rtdbViewerCleanupFn: (() => void) | null = null;
let rtdbPresenceStreamId: string | null = null;
let triggerRtdbChatSyncFn: (() => void) | null = null;
let resetRtdbChatEtagFn: (() => void) | null = null;
let httpChatPollTimer: number | null = null;
let httpCountsPollTimer: number | null = null;
let httpViewerHeartbeatTimer: number | null = null;

const deletedMessageIdsByStream = new Map<string, Set<string>>();

function recordClientDeletedMessageId(streamId: string, messageId: string): void {
  if (!streamId || !messageId) return;
  let set = deletedMessageIdsByStream.get(streamId);
  if (!set) {
    set = new Set<string>();
    deletedMessageIdsByStream.set(streamId, set);
  }
  set.add(messageId);
}

function filterOutDeletedMessages(
  streamId: string,
  list: LiveChatMessage[]
): LiveChatMessage[] {
  const set = deletedMessageIdsByStream.get(streamId);
  if (!set || set.size === 0) return list;
  return list.filter((m) => !set.has(m.id));
}

// Admin token kept strictly in JS memory (never localStorage/sessionStorage)
let adminBearerToken: string | null = null;
let adminDisplayName = 'Admin';

export function getAdminSession(): { token: string | null; displayName: string } {
  return { token: adminBearerToken, displayName: adminDisplayName };
}

export function clearAdminSession(): void {
  adminBearerToken = null;
  adminDisplayName = 'Admin';
}

async function resolveBackendApiOrigin(): Promise<string> {
  if (resolvedBackendOrigin !== null) {
    return resolvedBackendOrigin;
  }
  const hasSameOrigin = await detectSameOriginNodeBackend();
  const candidates = getOrderedEdgeProxyCandidates(hasSameOrigin);
  if (candidates.length > 0) {
    resolvedBackendOrigin = candidates[0];
    return resolvedBackendOrigin;
  }
  resolvedBackendOrigin = '';
  return '';
}

function toWebSocketUrl(httpOrigin: string): string {
  if (!httpOrigin) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/live`;
  }
  const parsed = new URL(httpOrigin);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const basePath = parsed.pathname.replace(/\/+$/, '');
  return `${wsProto}//${parsed.host}${basePath}/ws/live`;
}

function sendWsPayload(payload: Record<string, unknown>): boolean {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function notifyCountListeners(): void {
  for (const listener of countListeners) {
    listener(latestCounts);
  }
}

function stopFallbackTimers(): void {
  if (rtdbChatCleanupFn) {
    rtdbChatCleanupFn();
    rtdbChatCleanupFn = null;
  }
  triggerRtdbChatSyncFn = null;
  resetRtdbChatEtagFn = null;
  if (rtdbViewerCleanupFn) {
    rtdbViewerCleanupFn();
    rtdbViewerCleanupFn = null;
  }
  if (httpChatPollTimer !== null) {
    window.clearInterval(httpChatPollTimer);
    httpChatPollTimer = null;
  }
  if (httpCountsPollTimer !== null) {
    window.clearInterval(httpCountsPollTimer);
    httpCountsPollTimer = null;
  }
  if (httpViewerHeartbeatTimer !== null) {
    window.clearInterval(httpViewerHeartbeatTimer);
    httpViewerHeartbeatTimer = null;
  }
}

async function checkBackendSupportsLiveWs(origin: string): Promise<boolean> {
  const cached = wsCapabilityCache.get(origin);
  if (cached && Date.now() - cached.checkedAt < 60_000) {
    return cached.supported;
  }
  try {
    const healthUrl = origin ? `${origin}/api/health` : '/api/health';
    const res = await fetchWithTimeout(healthUrl, { method: 'GET', cache: 'no-store' }, 3500);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('application/json')) {
      const data = (await res.json()) as { ok?: unknown; liveWs?: unknown };
      const supported = data?.ok === true && data?.liveWs === true;
      wsCapabilityCache.set(origin, { supported, checkedAt: Date.now() });
      return supported;
    }
  } catch {
    // Fall through
  }
  wsCapabilityCache.set(origin, { supported: false, checkedAt: Date.now() });
  return false;
}

let sameOriginLiveChatConfirmed = false;

async function fetchJsonWithBackendFallback<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const isLiveChatPath = path.startsWith('/api/live-chat');
  const timeoutMs = isLiveChatPath ? 15_000 : 8_000;

  let res: Response | null = null;
  let ct = '';
  let sameOriginNotFound = false;

  if (isLiveChatPath) {
    try {
      const sameOriginRes = await fetchWithTimeout(path, init, timeoutMs);
      const sameCt = (sameOriginRes.headers.get('content-type') || '').toLowerCase();
      if (sameCt.includes('application/json')) {
        sameOriginLiveChatConfirmed = true;
        res = sameOriginRes;
        ct = sameCt;
      } else if (
        sameOriginRes.status === 404 ||
        sameOriginRes.status === 405
      ) {
        sameOriginNotFound = true;
      } else {
        res = sameOriginRes;
        ct = sameCt;
      }
    } catch (err) {
      if (sameOriginLiveChatConfirmed) {
        throw err instanceof Error ? err : new Error('Failed to reach live chat service.');
      }
    }
  }

  if (!res) {
    const origin = await resolveBackendApiOrigin();
    if (isLiveChatPath && !sameOriginNotFound && sameOriginLiveChatConfirmed) {
      throw new Error('Live chat service did not respond in time.');
    }
    const primaryUrl = origin ? `${origin}${path}` : path;
    res = await fetchWithTimeout(primaryUrl, init, timeoutMs);
    ct = (res.headers.get('content-type') || '').toLowerCase();

    if (origin && (!ct.includes('application/json') || res.status === 404 || res.status === 503)) {
      try {
        const sameOriginRes = await fetchWithTimeout(path, init, timeoutMs);
        const sameCt = (sameOriginRes.headers.get('content-type') || '').toLowerCase();
        if (sameCt.includes('application/json') && (sameOriginRes.ok || !res.ok)) {
          if (isLiveChatPath) {
            sameOriginLiveChatConfirmed = true;
          }
          res = sameOriginRes;
          ct = sameCt;
        }
      } catch {
        // Keep original response
      }
    }
  }

  const data = ct.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

function isPersonalModViewerId(viewerId: string | undefined): viewerId is string {
  if (typeof viewerId !== 'string') return false;
  const trimmed = viewerId.trim();
  return (
    Boolean(trimmed) &&
    trimmed !== 'anon' &&
    trimmed !== 'admin' &&
    trimmed !== 'telegram-group' &&
    !trimmed.startsWith('tg:')
  );
}

function checkIsModeratorMatch(
  mods: LiveChatModerator[],
  viewerId: string,
  viewerName: string
): boolean {
  const cleanId = isPersonalModViewerId(viewerId) ? viewerId.trim() : '';
  const cleanName = sanitizeDisplayName(viewerName).toLowerCase();
  return mods.some(
    (m) =>
      (Boolean(cleanId) && isPersonalModViewerId(m.viewerId) && m.viewerId === cleanId) ||
      (Boolean(cleanName) && m.key === cleanName)
  );
}

const RTDB_VIEWER_TTL_MS = 210_000;
const RTDB_SERVER_BUCKET_TTL_MS = 75_000;
const RTDB_VIEWER_HEARTBEAT_MS = 90_000;
const RTDB_SUMMARY_POLL_SMALL_MS = 10_000;
const RTDB_SUMMARY_POLL_MED_MS = 20_000;
const RTDB_SUMMARY_POLL_LARGE_MS = 30_000;
const RTDB_LEGACY_SKEW_GUARD_MS = 15_000;

interface RtdbSummaryEntry {
  c?: number;
  t?: number;
}

interface RtdbServerBucketEntry {
  c?: number;
  t?: number;
}

let rtdbServerOffsetMs = 0;
let hasExactRtdbServerTime = false;

function getRtdbNow(): number {
  return Date.now() + rtdbServerOffsetMs;
}

function syncRtdbClockFromServerTimestamp(ts: unknown): number | null {
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 1_700_000_000_000) {
    rtdbServerOffsetMs = ts - Date.now();
    hasExactRtdbServerTime = true;
    return ts;
  }
  return null;
}

function syncRtdbClockFromResponseHeader(res: Response): void {
  const dateHeader = res.headers.get('date');
  if (!dateHeader) return;
  const parsed = Date.parse(dateHeader);
  if (!Number.isFinite(parsed) || parsed <= 1_700_000_000_000) return;
  if (!hasExactRtdbServerTime || Math.abs(parsed - getRtdbNow()) > 10_000) {
    rtdbServerOffsetMs = parsed - Date.now();
  }
}

function isRtdbSummaryFresh(t: unknown, staleThresholdMs: number, rtdbNow: number): boolean {
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 1_700_000_000_000) {
    return false;
  }
  if (t > rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS) {
    return false;
  }
  return rtdbNow - t < staleThresholdMs;
}

function isRtdbSummaryDisplayValid(t: unknown, rtdbNow: number): boolean {
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 1_700_000_000_000) {
    return false;
  }
  if (t > rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS) {
    return false;
  }
  return rtdbNow - t <= RTDB_VIEWER_TTL_MS * 2;
}

async function computeAndPersistRtdbSummary(
  dbUrl: string,
  streamId: string
): Promise<{ c: number; t: number } | null> {
  const encodedStream = encodeURIComponent(streamId);
  const [v2Res, bucketsRes, legacyRes] = await Promise.all([
    fetch(`${dbUrl}/live_viewers_v2/${encodedStream}.json`).catch(() => null),
    fetch(`${dbUrl}/live_server_buckets/${encodedStream}.json`).catch(() => null),
    fetch(`${dbUrl}/live_viewers/${encodedStream}.json`).catch(() => null),
  ]);

  if (!v2Res || !v2Res.ok) {
    return null;
  }
  syncRtdbClockFromResponseHeader(v2Res);
  if (bucketsRes?.ok) syncRtdbClockFromResponseHeader(bucketsRes);

  const [rawV2, rawBuckets, rawLegacy] = await Promise.all([
    v2Res.json().catch(() => null) as Promise<Record<string, unknown> | null>,
    bucketsRes && bucketsRes.ok
      ? (bucketsRes.json().catch(() => null) as Promise<Record<string, RtdbServerBucketEntry> | null>)
      : Promise.resolve(null),
    legacyRes && legacyRes.ok
      ? (legacyRes.json().catch(() => null) as Promise<Record<string, unknown> | null>)
      : Promise.resolve(null),
  ]);

  const rtdbNow = getRtdbNow();
  const activeDirectIds = new Set<string>();
  const staleV2Keys: string[] = [];

  if (rawV2 && typeof rawV2 === 'object') {
    for (const [key, val] of Object.entries(rawV2)) {
      if (
        typeof val === 'number' &&
        Number.isFinite(val) &&
        rtdbNow - val <= RTDB_VIEWER_TTL_MS &&
        val <= rtdbNow + 60_000
      ) {
        activeDirectIds.add(key);
      } else {
        staleV2Keys.push(key);
      }
    }
  }

  // Merge sane-clock entries from legacy /live_viewers during rollout (ignores skewed future ghosts)
  if (rawLegacy && typeof rawLegacy === 'object') {
    for (const [key, val] of Object.entries(rawLegacy)) {
      if (activeDirectIds.has(key)) continue;
      if (
        typeof val === 'number' &&
        Number.isFinite(val) &&
        rtdbNow - val <= RTDB_VIEWER_TTL_MS &&
        val <= rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS
      ) {
        activeDirectIds.add(key);
      }
    }
  }

  let serverBucketCount = 0;
  const staleBucketKeys: string[] = [];
  if (rawBuckets && typeof rawBuckets === 'object') {
    for (const [srvId, entry] of Object.entries(rawBuckets)) {
      const c =
        entry && typeof entry === 'object' && typeof entry.c === 'number' && Number.isFinite(entry.c)
          ? Math.max(0, Math.floor(entry.c))
          : 0;
      const t =
        entry && typeof entry === 'object' && typeof entry.t === 'number' && Number.isFinite(entry.t)
          ? entry.t
          : 0;
      if (
        c > 0 &&
        t > 1_700_000_000_000 &&
        rtdbNow - t <= RTDB_SERVER_BUCKET_TTL_MS &&
        t <= rtdbNow + 60_000
      ) {
        serverBucketCount += c;
      } else {
        staleBucketKeys.push(srvId);
      }
    }
  }

  let activeCount = activeDirectIds.size + serverBucketCount;
  if (activeWatchStreamId === streamId && activeCount === 0) {
    activeCount = 1;
  }

  for (const staleKey of staleV2Keys.slice(0, 8)) {
    void fetch(
      `${dbUrl}/live_viewers_v2/${encodedStream}/${encodeURIComponent(staleKey)}.json`,
      { method: 'DELETE' }
    ).catch(() => {});
  }
  for (const staleSrv of staleBucketKeys.slice(0, 4)) {
    void fetch(
      `${dbUrl}/live_server_buckets/${encodedStream}/${encodeURIComponent(staleSrv)}.json`,
      { method: 'DELETE' }
    ).catch(() => {});
  }

  const putRes = await fetch(`${dbUrl}/live_viewer_counts_v2/${encodedStream}.json`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ c: activeCount, t: { '.sv': 'timestamp' } }),
  });
  let savedT = getRtdbNow();
  if (putRes.ok) {
    const saved = (await putRes.json().catch(() => null)) as RtdbSummaryEntry | null;
    const synced = syncRtdbClockFromServerTimestamp(saved?.t);
    if (synced !== null) {
      savedT = synced;
    }
  }

  return { c: activeCount, t: savedT };
}

function sendRtdbPresenceDelete(
  dbUrl: string,
  streamId: string,
  refreshSummaryIfSmall = false
): void {
  const url = `${dbUrl}/live_viewers_v2/${encodeURIComponent(streamId)}/${encodeURIComponent(
    TAB_SOCKET_ID
  )}.json`;
  try {
    void fetch(url, { method: 'DELETE', keepalive: true })
      .then(() => {
        if (!refreshSummaryIfSmall || wsConnected) return;
        const prevCount = latestCounts[streamId] ?? 0;
        if (prevCount > 0 && prevCount < 25) {
          void computeAndPersistRtdbSummary(dbUrl, streamId)
            .then((summary) => {
              if (summary && !wsConnected) {
                latestCounts = { ...latestCounts, [streamId]: summary.c };
                notifyCountListeners();
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  } catch {
    // Ignore unload delete failure
  }
}

function startRtdbViewerFallbacks(dbUrl: string): void {
  if (rtdbViewerCleanupFn) {
    rtdbViewerCleanupFn();
    rtdbViewerCleanupFn = null;
  }

  let stopped = false;
  let countsEtag: string | null = null;
  let latestSummaryByStream: Record<string, RtdbSummaryEntry> = {};
  const refreshInFlightStreams = new Set<string>();
  let lastInitialBeatStreamId: string | null = null;
  let didBootstrapV2Summary = false;
  let rtdbViewerUnavailable = false;
  let consecutiveFailures = 0;
  let countPollTimer: number | null = null;
  let currentPollIntervalMs = RTDB_SUMMARY_POLL_SMALL_MS;

  const startHttpViewerFallback = () => {
    if (httpCountsPollTimer !== null || httpViewerHeartbeatTimer !== null) return;
    const pollCountsHttp = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const data = await fetchJsonWithBackendFallback<{ counts?: Record<string, number> }>(
          '/api/viewers',
          { method: 'GET' }
        );
        if (data?.counts && typeof data.counts === 'object') {
          latestCounts = data.counts;
          notifyCountListeners();
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    if (countListeners.size > 0) {
      void pollCountsHttp();
      httpCountsPollTimer = window.setInterval(() => void pollCountsHttp(), 60_000);
    }
    if (activeWatchStreamId) {
      const sendBeatHttp = () => {
        if (document.visibilityState === 'hidden' || !activeWatchStreamId) return;
        void fetchJsonWithBackendFallback<{ counts?: Record<string, number> }>(
          '/api/viewers/heartbeat',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              streamId: activeWatchStreamId,
              viewerId: TAB_SOCKET_ID,
            }),
          }
        )
          .then((data) => {
            if (data?.counts) {
              latestCounts = data.counts;
              notifyCountListeners();
            }
          })
          .catch(() => {});
      };
      sendBeatHttp();
      httpViewerHeartbeatTimer = window.setInterval(sendBeatHttp, 75_000);
    }
  };

  const getDesiredPollIntervalMs = (countsMap: Record<string, number>): number => {
    let maxCount = 0;
    for (const val of Object.values(countsMap)) {
      if (typeof val === 'number' && val > maxCount) {
        maxCount = val;
      }
    }
    if (maxCount < 25) return RTDB_SUMMARY_POLL_SMALL_MS;
    if (maxCount < 200) return RTDB_SUMMARY_POLL_MED_MS;
    return RTDB_SUMMARY_POLL_LARGE_MS;
  };

  const syncPollInterval = (countsMap: Record<string, number>) => {
    if (stopped || countPollTimer === null) return;
    const desired = getDesiredPollIntervalMs(countsMap);
    if (desired !== currentPollIntervalMs) {
      window.clearInterval(countPollTimer);
      currentPollIntervalMs = desired;
      countPollTimer = window.setInterval(() => void pollCountsRtdb(), currentPollIntervalMs);
    }
  };

  const maybeRefreshSummary = async (streamId: string, jitterMs = 0, force = false) => {
    if (stopped || rtdbViewerUnavailable || refreshInFlightStreams.has(streamId)) return;
    const cachedSummary = latestSummaryByStream[streamId];
    const currentCount = typeof cachedSummary?.c === 'number' ? cachedSummary.c : 0;
    const staleThreshold = currentCount < 25 ? 15_000 : 75_000;
    const rtdbNowPre = getRtdbNow();
    if (!force && isRtdbSummaryFresh(cachedSummary?.t, staleThreshold, rtdbNowPre)) {
      return;
    }
    if (!force && currentCount >= 25) {
      const sampleProb = Math.min(1, 15 / currentCount);
      if (Math.random() > sampleProb) {
        return;
      }
    }

    refreshInFlightStreams.add(streamId);
    try {
      if (jitterMs > 0) {
        await new Promise((r) => window.setTimeout(r, jitterMs));
      }
      if (stopped || rtdbViewerUnavailable) return;

      // Tiny 13-byte freshness check before scanning active presence entries
      if (!force) {
        const checkRes = await fetch(
          `${dbUrl}/live_viewer_counts_v2/${encodeURIComponent(streamId)}/t.json`
        );
        if (checkRes.ok) {
          syncRtdbClockFromResponseHeader(checkRes);
          const remoteT = (await checkRes.json()) as unknown;
          if (isRtdbSummaryFresh(remoteT, staleThreshold, getRtdbNow())) {
            return;
          }
        }
      }

      const nextSummary = await computeAndPersistRtdbSummary(dbUrl, streamId);
      if (!nextSummary || stopped || rtdbViewerUnavailable) return;

      latestSummaryByStream[streamId] = nextSummary;
      latestCounts = { ...latestCounts, [streamId]: nextSummary.c };
      countsEtag = null;
      notifyCountListeners();
      syncPollInterval(latestCounts);
    } catch {
      // Ignore summary refresh errors
    } finally {
      refreshInFlightStreams.delete(streamId);
    }
  };

  const pollCountsRtdb = async () => {
    if (stopped || rtdbViewerUnavailable || document.visibilityState === 'hidden') return;
    try {
      const headers: Record<string, string> = { 'X-Firebase-ETag': 'true' };
      if (countsEtag) headers['If-None-Match'] = countsEtag;
      const res = await fetch(`${dbUrl}/live_viewer_counts_v2.json`, {
        method: 'GET',
        headers,
      });
      if (res.status === 304) {
        consecutiveFailures = 0;
        syncRtdbClockFromResponseHeader(res);
        if (activeWatchStreamId) {
          void maybeRefreshSummary(activeWatchStreamId, 350);
        }
        return;
      }
      if (!res.ok) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 2) {
          rtdbViewerUnavailable = true;
          startHttpViewerFallback();
        }
        return;
      }
      consecutiveFailures = 0;
      syncRtdbClockFromResponseHeader(res);
      const nextTag = res.headers.get('ETag');
      if (nextTag) countsEtag = nextTag;

      const raw = (await res.json()) as Record<string, RtdbSummaryEntry> | null;
      const nextCounts: Record<string, number> = {};
      const nextSummaries: Record<string, RtdbSummaryEntry> = {};
      const rtdbNow = getRtdbNow();
      const staleNonZeroStreams: string[] = [];

      if (raw && typeof raw === 'object') {
        for (const [streamId, entry] of Object.entries(raw)) {
          if (!entry || typeof entry !== 'object') continue;
          const t = typeof entry.t === 'number' && Number.isFinite(entry.t) ? entry.t : 0;
          const c =
            typeof entry.c === 'number' && Number.isFinite(entry.c) && entry.c >= 0
              ? Math.floor(entry.c)
              : 0;
          nextSummaries[streamId] = { c, t };
          const valid = isRtdbSummaryDisplayValid(t, rtdbNow);
          nextCounts[streamId] = valid ? c : 0;
          if (c > 0 && (!valid || rtdbNow - t > 75_000)) {
            staleNonZeroStreams.push(streamId);
          }
        }
      }

      latestSummaryByStream = nextSummaries;
      latestCounts = nextCounts;
      notifyCountListeners();
      syncPollInterval(nextCounts);

      if (activeWatchStreamId) {
        const s = nextSummaries[activeWatchStreamId];
        const countNow = typeof s?.c === 'number' ? s.c : 0;
        const staleLimit = countNow < 25 ? 15_000 : 75_000;
        if (!s || !isRtdbSummaryFresh(s.t, staleLimit, rtdbNow)) {
          const jitter = countNow < 25 ? 150 : 1000 + Math.floor(Math.random() * 5000);
          void maybeRefreshSummary(activeWatchStreamId, jitter);
        }
      } else if (staleNonZeroStreams.length > 0) {
        // Recover counts on Live/Home view when the last watcher disconnected via tab close
        const target = staleNonZeroStreams[0];
        void maybeRefreshSummary(target, 1000 + Math.floor(Math.random() * 5000));
      } else if (!didBootstrapV2Summary && (!raw || !raw['live-pbb-extra'])) {
        // Bootstrap v2 summary once from active legacy viewers on initial rollout
        didBootstrapV2Summary = true;
        void maybeRefreshSummary('live-pbb-extra', 300 + Math.floor(Math.random() * 1500));
      }
    } catch {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 2) {
        rtdbViewerUnavailable = true;
        startHttpViewerFallback();
      }
    }
  };

  const sendPresenceBeat = async () => {
    if (stopped || rtdbViewerUnavailable || !activeWatchStreamId) return;
    if (document.visibilityState === 'hidden') return;
    const streamId = activeWatchStreamId;
    if (rtdbPresenceStreamId && rtdbPresenceStreamId !== streamId) {
      sendRtdbPresenceDelete(dbUrl, rtdbPresenceStreamId, true);
    }
    rtdbPresenceStreamId = streamId;
    const isInitialForStream = lastInitialBeatStreamId !== streamId;
    lastInitialBeatStreamId = streamId;
    try {
      const res = await fetch(
        `${dbUrl}/live_viewers_v2/${encodeURIComponent(streamId)}/${encodeURIComponent(
          TAB_SOCKET_ID
        )}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ '.sv': 'timestamp' }),
        }
      );
      if (res.ok) {
        syncRtdbClockFromResponseHeader(res);
        const serverTs = (await res.json().catch(() => null)) as unknown;
        syncRtdbClockFromServerTimestamp(serverTs);

        const current = latestCounts[streamId] ?? 0;
        const forceRefresh = isInitialForStream && current < 25;
        const jitter = forceRefresh ? 0 : current < 25 ? 200 : 1000 + Math.floor(Math.random() * 5000);
        void maybeRefreshSummary(streamId, jitter, forceRefresh);
      }
    } catch {
      // Ignore transient heartbeat write failures
    }
  };

  if (countListeners.size > 0 || activeWatchStreamId) {
    void pollCountsRtdb();
  }
  if (activeWatchStreamId) {
    void sendPresenceBeat();
  }

  currentPollIntervalMs = getDesiredPollIntervalMs(latestCounts);
  countPollTimer =
    countListeners.size > 0 || activeWatchStreamId
      ? window.setInterval(() => void pollCountsRtdb(), currentPollIntervalMs)
      : null;
  const beatTimer = activeWatchStreamId
    ? window.setInterval(() => void sendPresenceBeat(), RTDB_VIEWER_HEARTBEAT_MS)
    : null;

  const onVis = () => {
    if (document.visibilityState === 'visible') {
      void pollCountsRtdb();
      if (activeWatchStreamId) {
        void sendPresenceBeat();
      }
    }
  };
  const onUnload = () => {
    if (rtdbPresenceStreamId) {
      sendRtdbPresenceDelete(dbUrl, rtdbPresenceStreamId, false);
      rtdbPresenceStreamId = null;
    }
  };

  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onUnload);
  window.addEventListener('beforeunload', onUnload);

  rtdbViewerCleanupFn = () => {
    if (stopped) return;
    stopped = true;
    if (countPollTimer !== null) window.clearInterval(countPollTimer);
    if (beatTimer !== null) window.clearInterval(beatTimer);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', onUnload);
    window.removeEventListener('beforeunload', onUnload);
  };
}

function startStaticOrHttpFallbacks(): void {
  stopFallbackTimers();

  const dbUrl = getFirebaseDatabaseUrl();
  if (dbUrl) {
    if (countListeners.size > 0 || activeWatchStreamId) {
      startRtdbViewerFallbacks(dbUrl);
    }
  } else {
    // Fallback HTTP count polling only if Firebase RTDB URL is unavailable
    const pollCounts = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const data = await fetchJsonWithBackendFallback<{ counts?: Record<string, number> }>(
          '/api/viewers',
          { method: 'GET' }
        );
        if (data?.counts && typeof data.counts === 'object') {
          latestCounts = data.counts;
          notifyCountListeners();
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    if (countListeners.size > 0) {
      void pollCounts();
      httpCountsPollTimer = window.setInterval(() => {
        void pollCounts();
      }, 60_000);
    }

    if (activeWatchStreamId) {
      const sendBeat = () => {
        if (document.visibilityState === 'hidden' || !activeWatchStreamId) return;
        void fetchJsonWithBackendFallback<{ counts?: Record<string, number> }>(
          '/api/viewers/heartbeat',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              streamId: activeWatchStreamId,
              viewerId: TAB_SOCKET_ID,
            }),
          }
        )
          .then((data) => {
            if (data?.counts) {
              latestCounts = data.counts;
              notifyCountListeners();
            }
          })
          .catch(() => {});
      };
      sendBeat();
      httpViewerHeartbeatTimer = window.setInterval(sendBeat, 75_000);
    }
  }

  if (!activeChatSub) return;

  // Prefer direct Firebase RTDB REST with ETag delta pointers (0 simultaneous RTDB connections, 0 Cloudflare requests)
  if (dbUrl) {
    const sub = activeChatSub;
    const encodedStream = encodeURIComponent(sub.streamId);
    const baseChatUrl = `${dbUrl}/live_chats/${encodedStream}`;

    interface RtdbChatMeta {
      seq?: number;
      lastId?: string;
      prevId?: string;
      last?: Partial<LiveChatMessage>;
      delAt?: number;
      delId?: string;
    }

    let stopped = false;
    let msgsEtag: string | null = null;
    let deletedEtag: string | null = null;
    let modsEtag: string | null = null;
    let metaEtag: string | null = null;
    let hasMetaOnce = false;
    let lastMetaDelAt = 0;
    let lastMsgId = '';
    let latestMsgs: LiveChatMessage[] = [];
    let latestMods: LiveChatModerator[] = [];
    let hasMsgs = false;
    let consecutiveFailures = 0;
    let pollGeneration = 0;
    let pollInFlight = false;
    let pollPending = false;
    let msgTimer: number | null = null;

    const parseRtdbEntry = (
      msgKey: string,
      d: Partial<LiveChatMessage> | null | undefined
    ): LiveChatMessage | null => {
      if (!d || typeof d.text !== 'string' || typeof d.senderName !== 'string') return null;
      const id = typeof d.id === 'string' && d.id ? d.id : msgKey;
      const deletedSet = deletedMessageIdsByStream.get(sub.streamId);
      if (deletedSet?.has(id) || deletedSet?.has(msgKey)) return null;
      return {
        id,
        streamId: sub.streamId,
        viewerId: typeof d.viewerId === 'string' ? d.viewerId : 'anon',
        senderName: d.senderName,
        role: d.role || 'viewer',
        text: d.text,
        ...(d.replyTo ? { replyTo: d.replyTo } : {}),
        ...(typeof d.telegramMessageId === 'number'
          ? { telegramMessageId: d.telegramMessageId }
          : {}),
        createdAt: typeof d.createdAt === 'number' ? d.createdAt : 0,
      };
    };

    const setMsgsList = (list: LiveChatMessage[]) => {
      const deduped = new Map<string, LiveChatMessage>();
      for (const m of filterOutDeletedMessages(sub.streamId, list)) {
        deduped.set(m.id, m);
      }
      latestMsgs = sortLiveChatMessages(Array.from(deduped.values())).slice(
        -MAX_LIVE_CHAT_MESSAGES
      );
      lastMsgId = latestMsgs.length > 0 ? latestMsgs[latestMsgs.length - 1].id : '';
    };

    const emitInit = () => {
      if (stopped || !activeChatSub || activeChatSub.streamId !== sub.streamId || !hasMsgs) return;
      const isMod = checkIsModeratorMatch(
        latestMods,
        activeChatSub.viewerId,
        activeChatSub.viewerName
      );
      sub.callbacks.onInit({
        messages: filterOutDeletedMessages(sub.streamId, latestMsgs),
        moderators: latestMods,
        isMod,
      });
      sub.callbacks.onConnectionChange?.(true);
    };

    const pollMods = async () => {
      if (stopped || document.visibilityState === 'hidden') return;
      try {
        const headers: Record<string, string> = { 'X-Firebase-ETag': 'true' };
        if (modsEtag) headers['If-None-Match'] = modsEtag;
        const res = await fetch(`${dbUrl}/live_chat_moderators.json`, {
          method: 'GET',
          headers,
        });
        if (res.status === 304) return;
        if (!res.ok) return;
        const nextTag = res.headers.get('ETag');
        if (nextTag) modsEtag = nextTag;
        const raw = (await res.json()) as Record<string, Partial<LiveChatModerator>> | null;
        const mods: LiveChatModerator[] = [];
        if (raw && typeof raw === 'object') {
          for (const [docKey, d] of Object.entries(raw)) {
            if (!d || typeof d.name !== 'string') continue;
            mods.push({
              key: typeof d.key === 'string' && d.key ? d.key : decodeURIComponent(docKey),
              name: d.name,
              ...(typeof d.viewerId === 'string' && d.viewerId ? { viewerId: d.viewerId } : {}),
              addedAt: typeof d.addedAt === 'number' ? d.addedAt : Date.now(),
              addedBy: typeof d.addedBy === 'string' ? d.addedBy : 'Admin',
            });
          }
        }
        latestMods = mods;
        if (hasMsgs && activeChatSub && activeChatSub.streamId === sub.streamId) {
          const isMod = checkIsModeratorMatch(
            latestMods,
            activeChatSub.viewerId,
            activeChatSub.viewerName
          );
          sub.callbacks.onModsUpdated(latestMods, isMod);
        }
      } catch {
        // Ignore transient mod poll errors
      }
    };

    const loadFullChatAndMeta = async (reqGen: number) => {
      const delHeaders: Record<string, string> = { 'X-Firebase-ETag': 'true' };
      if (deletedEtag) delHeaders['If-None-Match'] = deletedEtag;
      const msgHeaders: Record<string, string> = { 'X-Firebase-ETag': 'true' };
      if (msgsEtag) msgHeaders['If-None-Match'] = msgsEtag;
      const metaHeaders: Record<string, string> = { 'X-Firebase-ETag': 'true' };
      if (metaEtag) metaHeaders['If-None-Match'] = metaEtag;

      const [resDel, resMsgs, resMeta] = await Promise.all([
        fetch(`${baseChatUrl}/deleted.json`, { method: 'GET', headers: delHeaders }).catch(
          () => null
        ),
        fetch(`${baseChatUrl}/messages.json`, { method: 'GET', headers: msgHeaders }),
        fetch(`${baseChatUrl}/meta.json`, { method: 'GET', headers: metaHeaders }).catch(
          () => null
        ),
      ]);
      if (stopped || reqGen !== pollGeneration) return;

      let newlyRecordedDeletes = false;
      if (resDel && resDel.ok) {
        const nextDelTag = resDel.headers.get('ETag');
        if (nextDelTag) deletedEtag = nextDelTag;
        const rawDel = (await resDel.json().catch(() => null)) as Record<string, unknown> | null;
        if (stopped || reqGen !== pollGeneration) return;
        if (rawDel && typeof rawDel === 'object') {
          for (const [delKey, val] of Object.entries(rawDel)) {
            if (val) {
              const decodedId = decodeURIComponent(delKey);
              if (!deletedMessageIdsByStream.get(sub.streamId)?.has(decodedId)) {
                recordClientDeletedMessageId(sub.streamId, decodedId);
                newlyRecordedDeletes = true;
              }
            }
          }
        }
      }

      let metaRaw: RtdbChatMeta | null = null;
      if (resMeta && resMeta.ok) {
        const nextMetaTag = resMeta.headers.get('ETag');
        if (nextMetaTag) metaEtag = nextMetaTag;
        metaRaw = (await resMeta.json().catch(() => null)) as RtdbChatMeta | null;
        if (stopped || reqGen !== pollGeneration) return;
        if (metaRaw && typeof metaRaw === 'object') {
          hasMetaOnce = true;
          if (typeof metaRaw.delAt === 'number' && metaRaw.delAt > lastMetaDelAt) {
            lastMetaDelAt = metaRaw.delAt;
            if (typeof metaRaw.delId === 'string' && metaRaw.delId) {
              if (!deletedMessageIdsByStream.get(sub.streamId)?.has(metaRaw.delId)) {
                recordClientDeletedMessageId(sub.streamId, metaRaw.delId);
                newlyRecordedDeletes = true;
              }
            }
          }
        }
      }

      if (resMsgs.status === 304) {
        consecutiveFailures = 0;
        if (newlyRecordedDeletes && hasMsgs) {
          setMsgsList(latestMsgs);
          emitInit();
        }
        return;
      }

      if (!resMsgs.ok) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 2 && !hasMsgs) {
          stopRtdb();
          startHttpChatPolling();
        }
        return;
      }

      consecutiveFailures = 0;
      const nextMsgTag = resMsgs.headers.get('ETag');
      if (nextMsgTag) msgsEtag = nextMsgTag;
      const raw = (await resMsgs.json()) as Record<string, Partial<LiveChatMessage>> | null;
      if (stopped || reqGen !== pollGeneration) return;

      const msgs: LiveChatMessage[] = [];
      if (raw && typeof raw === 'object') {
        for (const [msgKey, d] of Object.entries(raw)) {
          const parsed = parseRtdbEntry(msgKey, d);
          if (parsed) msgs.push(parsed);
        }
      }
      if (metaRaw?.last) {
        const tailMsg = parseRtdbEntry(metaRaw.lastId || '', metaRaw.last);
        if (tailMsg && !msgs.some((m) => m.id === tailMsg.id)) {
          msgs.push(tailMsg);
        }
      }
      setMsgsList(msgs);
      hasMsgs = true;
      emitInit();
    };

    const pollMetaDelta = async (reqGen: number) => {
      const headers: Record<string, string> = { 'X-Firebase-ETag': 'true' };
      if (metaEtag) headers['If-None-Match'] = metaEtag;
      const res = await fetch(`${baseChatUrl}/meta.json`, { method: 'GET', headers });
      if (stopped || reqGen !== pollGeneration) return;
      if (res.status === 304) {
        consecutiveFailures = 0;
        return;
      }
      if (!res.ok) {
        consecutiveFailures += 1;
        return;
      }
      consecutiveFailures = 0;
      const nextTag = res.headers.get('ETag');
      if (nextTag) metaEtag = nextTag;

      const meta = (await res.json().catch(() => null)) as RtdbChatMeta | null;
      if (stopped || reqGen !== pollGeneration || !meta || typeof meta !== 'object') return;

      if (typeof meta.delAt === 'number' && meta.delAt > lastMetaDelAt) {
        lastMetaDelAt = meta.delAt;
        if (typeof meta.delId === 'string' && meta.delId) {
          recordClientDeletedMessageId(sub.streamId, meta.delId);
          const beforeLen = latestMsgs.length;
          setMsgsList(latestMsgs.filter((m) => m.id !== meta.delId));
          if (latestMsgs.length !== beforeLen && activeChatSub?.streamId === sub.streamId) {
            sub.callbacks.onDelete(meta.delId);
          }
        }
      }

      if (!meta.last) return;
      const lastMsg = parseRtdbEntry(meta.lastId || '', meta.last);
      if (!lastMsg || latestMsgs.some((m) => m.id === lastMsg.id)) return;

      if (!lastMsgId || meta.prevId === lastMsgId) {
        setMsgsList([...latestMsgs, lastMsg]);
        if (activeChatSub?.streamId === sub.streamId) {
          sub.callbacks.onMessage(lastMsg);
        }
        return;
      }

      // Multi-message burst since last poll: pull only messages starting at lastMsgId (never combined with ETag header)
      const burstUrl = lastMsgId.startsWith('m_')
        ? `${baseChatUrl}/messages.json?orderBy=${encodeURIComponent('"$key"')}&startAt=${encodeURIComponent(
            JSON.stringify(lastMsgId)
          )}`
        : `${baseChatUrl}/messages.json`;
      const burstRes = await fetch(burstUrl, { method: 'GET' });
      if (stopped || reqGen !== pollGeneration) return;

      const existingIds = new Set(latestMsgs.map((m) => m.id));
      const newOnes: LiveChatMessage[] = [];
      if (burstRes.ok) {
        const rawBurst = (await burstRes.json().catch(() => null)) as Record<
          string,
          Partial<LiveChatMessage>
        > | null;
        if (stopped || reqGen !== pollGeneration) return;
        if (rawBurst && typeof rawBurst === 'object') {
          for (const [msgKey, entry] of Object.entries(rawBurst)) {
            const parsed = parseRtdbEntry(msgKey, entry);
            if (parsed && !existingIds.has(parsed.id)) {
              existingIds.add(parsed.id);
              newOnes.push(parsed);
            }
          }
        }
      }
      if (!existingIds.has(lastMsg.id)) {
        newOnes.push(lastMsg);
      }
      if (newOnes.length === 0) return;

      const orderedNew = sortLiveChatMessages(newOnes);
      setMsgsList([...latestMsgs, ...orderedNew]);
      if (activeChatSub?.streamId === sub.streamId) {
        for (const msg of orderedNew) {
          sub.callbacks.onMessage(msg);
        }
      }
    };

    const getChatPollDelayMs = () => {
      const currentViewers = latestCounts[sub.streamId] ?? 0;
      return currentViewers >= 50 ? 7_500 : 5_000;
    };

    const scheduleNextMsgPoll = () => {
      if (stopped) return;
      if (msgTimer !== null) {
        window.clearTimeout(msgTimer);
      }
      msgTimer = window.setTimeout(() => {
        msgTimer = null;
        void pollMsgs();
      }, getChatPollDelayMs());
    };

    const pollMsgs = async () => {
      if (stopped || document.visibilityState === 'hidden') return;
      if (pollInFlight) {
        pollPending = true;
        return;
      }
      pollInFlight = true;
      const reqGen = pollGeneration;
      try {
        if (hasMsgs && hasMetaOnce) {
          await pollMetaDelta(reqGen);
        } else {
          await loadFullChatAndMeta(reqGen);
        }
      } catch {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 2 && !hasMsgs) {
          stopRtdb();
          startHttpChatPolling();
          return;
        }
      } finally {
        pollInFlight = false;
        if (!stopped) {
          if (pollPending) {
            pollPending = false;
            void pollMsgs();
          } else {
            scheduleNextMsgPoll();
          }
        }
      }
    };

    resetRtdbChatEtagFn = () => {
      pollGeneration += 1;
      msgsEtag = null;
      deletedEtag = null;
      metaEtag = null;
    };

    triggerRtdbChatSyncFn = () => {
      void pollMods();
      void pollMsgs();
    };

    void pollMods();
    void pollMsgs();

    const modTimer = window.setInterval(() => {
      void pollMods();
    }, 45_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void pollMsgs();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    const stopRtdb = () => {
      if (stopped) return;
      stopped = true;
      if (msgTimer !== null) {
        window.clearTimeout(msgTimer);
        msgTimer = null;
      }
      window.clearInterval(modTimer);
      document.removeEventListener('visibilitychange', onVis);
    };
    rtdbChatCleanupFn = stopRtdb;
    return;
  }

  startHttpChatPolling();
}

function startHttpChatPolling(): void {
  if (!activeChatSub || httpChatPollTimer !== null) return;
  const sub = activeChatSub;
  const syncOnce = async () => {
    if (document.visibilityState === 'hidden' || !activeChatSub) return;
    try {
      const qs = new URLSearchParams({
        streamId: sub.streamId,
        viewerId: sub.viewerId,
        name: sub.viewerName,
      });
      const data = await fetchJsonWithBackendFallback<{
        messages?: LiveChatMessage[];
        moderators?: LiveChatModerator[];
        isMod?: boolean;
      }>(`/api/live-chat/messages?${qs.toString()}`, { method: 'GET' });
      if (activeChatSub && activeChatSub.streamId === sub.streamId) {
        const filtered = filterOutDeletedMessages(
          sub.streamId,
          Array.isArray(data.messages) ? data.messages : []
        );
        sub.callbacks.onInit({
          messages: sortLiveChatMessages(filtered).slice(-MAX_LIVE_CHAT_MESSAGES),
          moderators: Array.isArray(data.moderators) ? data.moderators : [],
          isMod: Boolean(data.isMod),
        });
        sub.callbacks.onConnectionChange?.(true);
      }
    } catch {
      // Ignore transient poll errors
    }
  };
  void syncOnce();
  httpChatPollTimer = window.setInterval(() => {
    void syncOnce();
  }, 4500);
}

function scheduleReconnect(): void {
  if (wsReconnectTimer !== null) return;
  if (countListeners.size === 0 && watchTokens.size === 0 && !activeChatSub) {
    return;
  }
  if (!wsEverConnected && wsRetryAttempt >= 2) {
    return;
  }
  const baseDelay = Math.min(10_000, 1000 * Math.pow(1.6, wsRetryAttempt));
  const jitter = Math.floor(Math.random() * 400);
  wsRetryAttempt += 1;
  wsReconnectTimer = window.setTimeout(() => {
    wsReconnectTimer = null;
    void ensureLiveWebSocket();
  }, baseDelay + jitter);
}

function syncSubscriptionsOverWs(): void {
  if (!wsConnected) return;
  if (countListeners.size > 0) {
    sendWsPayload({ type: 'subscribe_counts' });
  }
  if (activeWatchStreamId) {
    sendWsPayload({
      type: 'watch',
      streamId: activeWatchStreamId,
      viewerId: TAB_SOCKET_ID,
    });
  } else {
    sendWsPayload({ type: 'unwatch', viewerId: TAB_SOCKET_ID });
  }
  if (activeChatSub) {
    sendWsPayload({
      type: 'join_chat',
      streamId: activeChatSub.streamId,
      viewerId: activeChatSub.viewerId,
      name: activeChatSub.viewerName,
    });
  }
}

async function ensureLiveWebSocket(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (wsConnecting) return;

  wsConnecting = true;
  try {
    void initFirebaseAnalytics();
    // Only connect WebSocket when same-origin hosts both chat API & /ws/live (prevents split-brain with external DASH proxy origins)
    const hasSameOrigin = await detectSameOriginNodeBackend();
    const supportsSameOriginWs = hasSameOrigin && (await checkBackendSupportsLiveWs(''));
    if (!supportsSameOriginWs) {
      wsConnecting = false;
      startStaticOrHttpFallbacks();
      return;
    }

    const wsUrl = toWebSocketUrl('');
    const socket = new WebSocket(wsUrl);
    ws = socket;

    socket.onopen = () => {
      wsConnecting = false;
      wsConnected = true;
      wsEverConnected = true;
      wsRetryAttempt = 0;
      stopFallbackTimers();
      syncSubscriptionsOverWs();
      activeChatSub?.callbacks.onConnectionChange?.(true);

      if (wsHeartbeatTimer !== null) {
        window.clearInterval(wsHeartbeatTimer);
      }
      wsHeartbeatTimer = window.setInterval(() => {
        sendWsPayload({ type: 'ping' });
      }, 25_000);
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          counts?: Record<string, number>;
          streamId?: string;
          messages?: LiveChatMessage[];
          moderators?: LiveChatModerator[];
          isMod?: boolean;
          message?: LiveChatMessage;
          messageId?: string;
        };

        if (msg.type === 'viewer_counts' && msg.counts) {
          latestCounts = msg.counts;
          notifyCountListeners();
        } else if (
          msg.type === 'chat_init' &&
          activeChatSub &&
          msg.streamId === activeChatSub.streamId
        ) {
          const filtered = filterOutDeletedMessages(
            activeChatSub.streamId,
            Array.isArray(msg.messages) ? msg.messages : []
          );
          activeChatSub.callbacks.onInit({
            messages: sortLiveChatMessages(filtered).slice(-MAX_LIVE_CHAT_MESSAGES),
            moderators: Array.isArray(msg.moderators) ? msg.moderators : [],
            isMod: Boolean(msg.isMod),
          });
        } else if (
          msg.type === 'chat_message' &&
          activeChatSub &&
          msg.message &&
          msg.message.streamId === activeChatSub.streamId
        ) {
          if (!deletedMessageIdsByStream.get(activeChatSub.streamId)?.has(msg.message.id)) {
            activeChatSub.callbacks.onMessage(msg.message);
          }
        } else if (
          msg.type === 'chat_delete' &&
          activeChatSub &&
          msg.streamId === activeChatSub.streamId &&
          typeof msg.messageId === 'string'
        ) {
          recordClientDeletedMessageId(activeChatSub.streamId, msg.messageId);
          resetRtdbChatEtagFn?.();
          activeChatSub.callbacks.onDelete(msg.messageId);
        } else if (msg.type === 'mods_updated' && activeChatSub) {
          activeChatSub.callbacks.onModsUpdated(
            Array.isArray(msg.moderators) ? msg.moderators : [],
            Boolean(msg.isMod)
          );
        }
      } catch {
        // Ignore malformed WS payloads
      }
    };

    socket.onclose = () => {
      wsConnecting = false;
      wsConnected = false;
      if (ws === socket) {
        ws = null;
      }
      if (wsHeartbeatTimer !== null) {
        window.clearInterval(wsHeartbeatTimer);
        wsHeartbeatTimer = null;
      }
      activeChatSub?.callbacks.onConnectionChange?.(false);
      if (countListeners.size > 0 || watchTokens.size > 0 || activeChatSub) {
        startStaticOrHttpFallbacks();
        scheduleReconnect();
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect + fallback
    };
  } catch {
    wsConnecting = false;
    startStaticOrHttpFallbacks();
    scheduleReconnect();
  }
}

function cleanupConnectionIfIdle(): void {
  if (countListeners.size > 0 || watchTokens.size > 0 || activeChatSub) {
    return;
  }
  stopFallbackTimers();
  if (wsReconnectTimer !== null) {
    window.clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (wsHeartbeatTimer !== null) {
    window.clearInterval(wsHeartbeatTimer);
    wsHeartbeatTimer = null;
  }
  if (ws) {
    try {
      ws.close();
    } catch {
      // Ignore close errors
    }
    ws = null;
  }
  wsConnected = false;
}

// ---------------------------------------------------------------------------
// Public API: Viewer Counter (1,000+ viewers, 0 Supabase / CF free-tier drain)
// ---------------------------------------------------------------------------

export function subscribeRealtimeLiveViewerCounts(listener: CountsListener): () => void {
  countListeners.add(listener);
  listener(latestCounts);
  if (wsConnected) {
    sendWsPayload({ type: 'subscribe_counts' });
  } else {
    void ensureLiveWebSocket();
  }

  return () => {
    countListeners.delete(listener);
    cleanupConnectionIfIdle();
  };
}

export function trackRealtimeLiveWatcher(streamId: string): () => void {
  const token = Symbol(streamId);
  watchTokens.add(token);
  activeWatchStreamId = streamId;
  if (wsConnected) {
    sendWsPayload({ type: 'watch', streamId, viewerId: TAB_SOCKET_ID });
  } else {
    void ensureLiveWebSocket();
    if (!wsConnecting && rtdbViewerCleanupFn) {
      const dbUrl = getFirebaseDatabaseUrl();
      if (dbUrl) startRtdbViewerFallbacks(dbUrl);
    }
  }

  return () => {
    watchTokens.delete(token);
    if (watchTokens.size === 0) {
      const prevStream = activeWatchStreamId;
      activeWatchStreamId = null;
      if (wsConnected) {
        sendWsPayload({ type: 'unwatch', viewerId: TAB_SOCKET_ID });
      } else {
        const dbUrl = getFirebaseDatabaseUrl();
        if (dbUrl && prevStream) {
          sendRtdbPresenceDelete(dbUrl, prevStream, true);
          rtdbPresenceStreamId = null;
        }
      }
    }
    cleanupConnectionIfIdle();
  };
}

// ---------------------------------------------------------------------------
// Public API: Live Chat Subscription & Mutations
// ---------------------------------------------------------------------------

export function subscribeLiveChatRoom(
  streamId: string,
  viewerId: string,
  viewerName: string,
  callbacks: ChatRoomCallbacks
): () => void {
  activeChatSub = { streamId, viewerId, viewerName, callbacks };

  if (wsConnected) {
    callbacks.onConnectionChange?.(true);
    sendWsPayload({ type: 'join_chat', streamId, viewerId, name: viewerName });
  } else {
    void ensureLiveWebSocket();
  }

  return () => {
    if (activeChatSub?.streamId === streamId) {
      if (wsConnected) {
        sendWsPayload({ type: 'leave_chat', streamId });
      }
      activeChatSub = null;
      if (rtdbChatCleanupFn) {
        rtdbChatCleanupFn();
        rtdbChatCleanupFn = null;
      }
      triggerRtdbChatSyncFn = null;
      resetRtdbChatEtagFn = null;
      if (httpChatPollTimer !== null) {
        window.clearInterval(httpChatPollTimer);
        httpChatPollTimer = null;
      }
    }
    cleanupConnectionIfIdle();
  };
}

export function updateLiveChatIdentity(viewerId: string, viewerName: string): void {
  if (!activeChatSub) return;
  activeChatSub.viewerId = viewerId;
  activeChatSub.viewerName = viewerName;
  if (wsConnected) {
    sendWsPayload({
      type: 'join_chat',
      streamId: activeChatSub.streamId,
      viewerId,
      name: viewerName,
    });
  } else {
    triggerRtdbChatSyncFn?.();
  }
}

export async function sendLiveChatMessage(params: {
  streamId: string;
  streamTitle: string;
  viewerId: string;
  senderName: string;
  text: string;
  replyTo?: LiveChatReplyRef;
}): Promise<LiveChatMessage> {
  const cleanText = sanitizeChatText(params.text);
  if (!cleanText) {
    throw new Error('Message cannot be empty.');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminBearerToken) {
    headers.Authorization = `Bearer ${adminBearerToken}`;
  }

  const res = await fetchJsonWithBackendFallback<{ ok: boolean; message: LiveChatMessage }>(
    '/api/live-chat/messages',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        streamId: params.streamId,
        streamTitle: params.streamTitle,
        viewerId: params.viewerId,
        senderName: adminBearerToken ? adminDisplayName : sanitizeDisplayName(params.senderName),
        text: cleanText,
        replyTo: params.replyTo,
      }),
    }
  );
  resetRtdbChatEtagFn?.();
  triggerRtdbChatSyncFn?.();
  return res.message;
}

export async function deleteLiveChatMessage(params: {
  streamId: string;
  messageId: string;
  viewerId: string;
  senderName: string;
}): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminBearerToken) {
    headers.Authorization = `Bearer ${adminBearerToken}`;
  }
  const cleanSenderName = sanitizeDisplayName(params.senderName);
  const qs = new URLSearchParams({
    streamId: params.streamId,
    ...(params.viewerId ? { viewerId: params.viewerId } : {}),
    ...(cleanSenderName ? { senderName: cleanSenderName } : {}),
  });

  await fetchJsonWithBackendFallback<{ ok: boolean }>(
    `/api/live-chat/messages/${encodeURIComponent(params.messageId)}?${qs.toString()}`,
    {
      method: 'DELETE',
      headers,
      body: JSON.stringify({
        viewerId: params.viewerId,
        senderName: cleanSenderName,
      }),
    }
  );
  recordClientDeletedMessageId(params.streamId, params.messageId);
  resetRtdbChatEtagFn?.();
  triggerRtdbChatSyncFn?.();
}

export async function verifyLiveChatAdminCode(
  code: string,
  preferredDisplayName?: string
): Promise<{ displayName: string }> {
  const data = await fetchJsonWithBackendFallback<{
    ok: boolean;
    adminToken: string;
    displayName: string;
  }>('/api/live-chat/admin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      displayName: sanitizeDisplayName(preferredDisplayName || '') || 'Admin',
    }),
  });

  adminBearerToken = data.adminToken;
  adminDisplayName = data.displayName || 'Admin';
  return { displayName: adminDisplayName };
}

export async function addLiveChatModerator(params: {
  name: string;
  viewerId?: string;
}): Promise<LiveChatModerator[]> {
  if (!adminBearerToken) {
    throw new Error('Admin verification required.');
  }
  const safeViewerId = isPersonalModViewerId(params.viewerId)
    ? params.viewerId.trim()
    : undefined;
  const data = await fetchJsonWithBackendFallback<{
    ok: boolean;
    moderators: LiveChatModerator[];
  }>('/api/live-chat/moderators', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminBearerToken}`,
    },
    body: JSON.stringify({
      name: sanitizeDisplayName(params.name),
      ...(safeViewerId ? { viewerId: safeViewerId } : {}),
    }),
  });
  return data.moderators;
}

export async function removeLiveChatModerator(key: string): Promise<LiveChatModerator[]> {
  if (!adminBearerToken) {
    throw new Error('Admin verification required.');
  }
  const data = await fetchJsonWithBackendFallback<{
    ok: boolean;
    moderators: LiveChatModerator[];
  }>(`/api/live-chat/moderators/${encodeURIComponent(key)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminBearerToken}`,
    },
  });
  return data.moderators;
}


