const DVR_DB_NAME = 'collabextra_live_dvr_db';
const DVR_DB_VERSION = 2;
const DVR_CHUNK_STORE = 'chunks';
const DVR_META_STORE = 'chunk_meta';
const DVR_SESSION_STORE = 'sessions';
const DVR_ACTIVE_SESSION_KEY = 'collabextra_live_dvr_active';

// 24 GB target per session (covers ~12+ hours at 1080p + audio) when disk allows
const MAX_DVR_BYTES_PER_SESSION = 24_000_000_000;
const MEMORY_FALLBACK_MAX_BYTES = 250_000_000;
const STORAGE_SAFETY_MARGIN_BYTES = 300_000_000;
const MIN_DYNAMIC_BUDGET_BYTES = 250_000_000;
const SAME_STREAM_RESUME_WINDOW_MS = 120_000; // Resume across reloads / brief exits without CDN gaps
const QUOTA_CHECK_INTERVAL_MS = 30_000;

interface StoredDvrChunk {
  id: string;
  sessionId: string;
  chunkKey: string;
  data: ArrayBuffer;
  contentType: string;
  byteLength: number;
  isInit: boolean;
  createdAt: number;
}

interface StoredDvrChunkMeta {
  id: string;
  sessionId: string;
  chunkKey: string;
  byteLength: number;
  isInit: boolean;
  createdAt: number;
}

export interface StoredDvrSessionSnapshot {
  sessionId: string;
  streamId: string;
  updatedAt: number;
  hlsTimelines?: unknown;
}

export interface ActiveDvrSessionMeta {
  sessionId: string;
  streamId: string;
  startedAt: number;
  lastActiveAt: number;
  originPeriodSec?: number;
  anchorPeriodSec?: number;
  minAvailablePeriodSec?: number;
}

interface EvictableEntry {
  id: string;
  chunkKey: string;
  bytes: number;
}

interface SessionMemoryTracker {
  bytes: number;
  chunkSizes: Map<string, number>;
  evictableKeys: EvictableEntry[];
  evictableHead: number;
  pendingChain: Promise<void>;
  hydrated: boolean;
  maxBudgetBytes: number;
  lastQuotaCheckAt: number;
}

export type DvrEvictionListener = (evictedChunkKeys: string[]) => void;

const sessionTrackers = new Map<string, SessionMemoryTracker>();
const evictionListeners = new Map<string, Set<DvrEvictionListener>>();
const memoryFallback = new Map<string, Map<string, { data: ArrayBuffer; contentType: string }>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let persistenceRequested = false;

function generateDvrSessionId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function requestPersistentStorageOnce(): void {
  if (persistenceRequested || typeof navigator === 'undefined') return;
  persistenceRequested = true;
  try {
    const persistFn = navigator.storage?.persist;
    if (typeof persistFn === 'function') {
      void persistFn.call(navigator.storage).catch(() => {});
    }
  } catch {
    // Ignore storage persistence errors
  }
}

async function computeDynamicSessionBudget(tracker: SessionMemoryTracker): Promise<number> {
  const now = Date.now();
  if (now - tracker.lastQuotaCheckAt < QUOTA_CHECK_INTERVAL_MS) {
    return tracker.maxBudgetBytes;
  }
  tracker.lastQuotaCheckAt = now;

  if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
    return tracker.maxBudgetBytes;
  }

  try {
    const est = await navigator.storage.estimate();
    const quota = typeof est.quota === 'number' && Number.isFinite(est.quota) ? est.quota : 0;
    const usage = typeof est.usage === 'number' && Number.isFinite(est.usage) ? est.usage : 0;
    if (quota > 0) {
      const otherUsage = Math.max(0, usage - tracker.bytes);
      const available = quota - otherUsage - STORAGE_SAFETY_MARGIN_BYTES;
      tracker.maxBudgetBytes = Math.min(
        MAX_DVR_BYTES_PER_SESSION,
        Math.max(MIN_DYNAMIC_BUDGET_BYTES, Math.floor(available))
      );
    }
  } catch {
    // Keep existing budget on estimate errors
  }

  return tracker.maxBudgetBytes;
}

function getTracker(sessionId: string): SessionMemoryTracker {
  let tracker = sessionTrackers.get(sessionId);
  if (!tracker) {
    tracker = {
      bytes: 0,
      chunkSizes: new Map(),
      evictableKeys: [],
      evictableHead: 0,
      pendingChain: Promise.resolve(),
      hydrated: false,
      maxBudgetBytes: MAX_DVR_BYTES_PER_SESSION,
      lastQuotaCheckAt: 0,
    };
    sessionTrackers.set(sessionId, tracker);
  }
  return tracker;
}

function hasEvictable(tracker: SessionMemoryTracker): boolean {
  return tracker.evictableHead < tracker.evictableKeys.length;
}

function shiftEvictable(tracker: SessionMemoryTracker): EvictableEntry | undefined {
  if (tracker.evictableHead >= tracker.evictableKeys.length) {
    return undefined;
  }
  const entry = tracker.evictableKeys[tracker.evictableHead];
  tracker.evictableHead += 1;
  if (tracker.evictableHead >= 1024 && tracker.evictableHead * 2 >= tracker.evictableKeys.length) {
    tracker.evictableKeys = tracker.evictableKeys.slice(tracker.evictableHead);
    tracker.evictableHead = 0;
  }
  return entry;
}

function notifyEvicted(sessionId: string, chunkKeys: string[]): void {
  if (chunkKeys.length === 0) return;
  const listeners = evictionListeners.get(sessionId);
  if (!listeners || listeners.size === 0) return;
  listeners.forEach((fn) => {
    try {
      fn(chunkKeys);
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribeDvrEvictions(
  sessionId: string,
  listener: DvrEvictionListener
): () => void {
  if (!sessionId) return () => {};
  let set = evictionListeners.get(sessionId);
  if (!set) {
    set = new Set();
    evictionListeners.set(sessionId, set);
  }
  set.add(listener);
  return () => {
    const current = evictionListeners.get(sessionId);
    if (current) {
      current.delete(listener);
      if (current.size === 0) {
        evictionListeners.delete(sessionId);
      }
    }
  };
}

function openDvrDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DVR_DB_NAME, DVR_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DVR_CHUNK_STORE)) {
          const store = db.createObjectStore(DVR_CHUNK_STORE, { keyPath: 'id' });
          store.createIndex('by_session', 'sessionId', { unique: false });
        }
        if (!db.objectStoreNames.contains(DVR_META_STORE)) {
          const metaStore = db.createObjectStore(DVR_META_STORE, { keyPath: 'id' });
          metaStore.createIndex('by_session', 'sessionId', { unique: false });
        }
        if (!db.objectStoreNames.contains(DVR_SESSION_STORE)) {
          db.createObjectStore(DVR_SESSION_STORE, { keyPath: 'sessionId' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function writeActiveSessionMeta(meta: ActiveDvrSessionMeta | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!meta) {
      window.localStorage.removeItem(DVR_ACTIVE_SESSION_KEY);
    } else {
      window.localStorage.setItem(DVR_ACTIVE_SESSION_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore localStorage quota/access errors
  }
}

export function getActiveLiveDvrMeta(): ActiveDvrSessionMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DVR_ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveDvrSessionMeta>;
    if (
      typeof parsed?.sessionId === 'string' &&
      typeof parsed?.streamId === 'string' &&
      typeof parsed?.startedAt === 'number'
    ) {
      return {
        sessionId: parsed.sessionId,
        streamId: parsed.streamId,
        startedAt: parsed.startedAt,
        lastActiveAt:
          typeof parsed.lastActiveAt === 'number' && Number.isFinite(parsed.lastActiveAt)
            ? parsed.lastActiveAt
            : parsed.startedAt,
        ...(typeof parsed.originPeriodSec === 'number' && Number.isFinite(parsed.originPeriodSec)
          ? { originPeriodSec: parsed.originPeriodSec }
          : {}),
        ...(typeof parsed.anchorPeriodSec === 'number' && Number.isFinite(parsed.anchorPeriodSec)
          ? { anchorPeriodSec: parsed.anchorPeriodSec }
          : {}),
        ...(typeof parsed.minAvailablePeriodSec === 'number' &&
        Number.isFinite(parsed.minAvailablePeriodSec)
          ? { minAvailablePeriodSec: parsed.minAvailablePeriodSec }
          : {}),
      };
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

export function updateLiveDvrSessionMeta(
  sessionId: string,
  patch: Partial<
    Pick<
      ActiveDvrSessionMeta,
      'lastActiveAt' | 'originPeriodSec' | 'anchorPeriodSec' | 'minAvailablePeriodSec'
    >
  >
): void {
  if (!sessionId) return;
  const active = getActiveLiveDvrMeta();
  if (!active || active.sessionId !== sessionId) return;
  writeActiveSessionMeta({
    ...active,
    ...patch,
    lastActiveAt: patch.lastActiveAt ?? Date.now(),
  });
}

export function markLiveDvrSessionPaused(sessionId?: string | null): void {
  if (!sessionId) return;
  updateLiveDvrSessionMeta(sessionId, { lastActiveAt: Date.now() });
}

function idbDeleteByKey(db: IDBDatabase, id: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const storeNames = db.objectStoreNames.contains(DVR_META_STORE)
        ? [DVR_CHUNK_STORE, DVR_META_STORE]
        : [DVR_CHUNK_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(DVR_CHUNK_STORE).delete(id);
      if (db.objectStoreNames.contains(DVR_META_STORE)) {
        tx.objectStore(DVR_META_STORE).delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbDeleteKeysBatch(db: IDBDatabase, ids: string[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const hasMeta = db.objectStoreNames.contains(DVR_META_STORE);
      const storeNames = hasMeta ? [DVR_CHUNK_STORE, DVR_META_STORE] : [DVR_CHUNK_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      const chunkStore = tx.objectStore(DVR_CHUNK_STORE);
      const metaStore = hasMeta ? tx.objectStore(DVR_META_STORE) : null;
      for (const id of ids) {
        chunkStore.delete(id);
        metaStore?.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbClearAll(db: IDBDatabase): Promise<void> {
  return new Promise((resolve) => {
    try {
      const names = [DVR_CHUNK_STORE];
      if (db.objectStoreNames.contains(DVR_META_STORE)) names.push(DVR_META_STORE);
      if (db.objectStoreNames.contains(DVR_SESSION_STORE)) names.push(DVR_SESSION_STORE);
      const tx = db.transaction(names, 'readwrite');
      for (const name of names) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbDeleteSession(db: IDBDatabase, sessionId: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const hasMeta = db.objectStoreNames.contains(DVR_META_STORE);
      const hasSessions = db.objectStoreNames.contains(DVR_SESSION_STORE);
      const names = [DVR_CHUNK_STORE];
      if (hasMeta) names.push(DVR_META_STORE);
      if (hasSessions) names.push(DVR_SESSION_STORE);

      const tx = db.transaction(names, 'readwrite');
      const deleteFromStoreBySession = (storeName: string) => {
        const store = tx.objectStore(storeName);
        const index = store.index('by_session');
        const cursorReq = index.openKeyCursor(IDBKeyRange.only(sessionId));
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      };

      deleteFromStoreBySession(DVR_CHUNK_STORE);
      if (hasMeta) deleteFromStoreBySession(DVR_META_STORE);
      if (hasSessions) tx.objectStore(DVR_SESSION_STORE).delete(sessionId);

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbGetChunk(
  db: IDBDatabase,
  id: string
): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DVR_CHUNK_STORE, 'readonly');
      const req = tx.objectStore(DVR_CHUNK_STORE).get(id);
      req.onsuccess = () => {
        const entry = req.result as StoredDvrChunk | undefined;
        if (entry && entry.data instanceof ArrayBuffer) {
          resolve({
            data: entry.data.slice(0),
            contentType: entry.contentType || 'video/mp4',
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPutChunk(
  db: IDBDatabase,
  record: StoredDvrChunk,
  metaRecord: StoredDvrChunkMeta
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const hasMeta = db.objectStoreNames.contains(DVR_META_STORE);
      const storeNames = hasMeta ? [DVR_CHUNK_STORE, DVR_META_STORE] : [DVR_CHUNK_STORE];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(DVR_CHUNK_STORE).put(record);
      if (hasMeta) {
        tx.objectStore(DVR_META_STORE).put(metaRecord);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function idbDeleteOtherSessions(db: IDBDatabase, keepSessionId: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const hasMeta = db.objectStoreNames.contains(DVR_META_STORE);
      const hasSessions = db.objectStoreNames.contains(DVR_SESSION_STORE);
      const names = [DVR_CHUNK_STORE];
      if (hasMeta) names.push(DVR_META_STORE);
      if (hasSessions) names.push(DVR_SESSION_STORE);

      const tx = db.transaction(names, 'readwrite');

      const pruneByKeyCursor = (storeName: string) => {
        const store = tx.objectStore(storeName);
        const index = store.index('by_session');
        const cursorReq = index.openKeyCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            if (cursor.key !== keepSessionId) {
              store.delete(cursor.primaryKey);
            }
            cursor.continue();
          }
        };
      };

      pruneByKeyCursor(DVR_CHUNK_STORE);
      if (hasMeta) {
        pruneByKeyCursor(DVR_META_STORE);
      }
      if (hasSessions) {
        const sessionStore = tx.objectStore(DVR_SESSION_STORE);
        const sReq = sessionStore.openKeyCursor();
        sReq.onsuccess = () => {
          const cursor = sReq.result;
          if (cursor) {
            if (cursor.primaryKey !== keepSessionId) {
              sessionStore.delete(cursor.primaryKey);
            }
            cursor.continue();
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbLoadSessionMetaList(db: IDBDatabase, sessionId: string): Promise<StoredDvrChunkMeta[]> {
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(DVR_META_STORE)) {
        resolve([]);
        return;
      }
      const tx = db.transaction(DVR_META_STORE, 'readonly');
      const index = tx.objectStore(DVR_META_STORE).index('by_session');
      const req = index.getAll(IDBKeyRange.only(sessionId));
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as StoredDvrChunkMeta[]) : [];
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function hydrateTrackerFromIdb(
  sessionId: string,
  tracker: SessionMemoryTracker
): Promise<void> {
  if (tracker.hydrated) return;
  tracker.hydrated = true;

  const db = await openDvrDatabase();
  if (!db) return;

  const items = await idbLoadSessionMetaList(db, sessionId);
  if (items.length === 0) return;

  items.sort((a, b) => a.createdAt - b.createdAt);
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || typeof item.byteLength !== 'number') continue;
    if (tracker.chunkSizes.has(item.id)) continue;
    tracker.chunkSizes.set(item.id, item.byteLength);
    tracker.bytes += item.byteLength;
    if (!item.isInit) {
      tracker.evictableKeys.push({
        id: item.id,
        chunkKey: item.chunkKey,
        bytes: item.byteLength,
      });
    }
  }
}

export async function saveDvrSessionSnapshot(
  snapshot: StoredDvrSessionSnapshot
): Promise<void> {
  if (!snapshot?.sessionId) return;
  const db = await openDvrDatabase();
  if (!db || !db.objectStoreNames.contains(DVR_SESSION_STORE)) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DVR_SESSION_STORE, 'readwrite');
      tx.objectStore(DVR_SESSION_STORE).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadDvrSessionSnapshot(
  sessionId: string
): Promise<StoredDvrSessionSnapshot | null> {
  if (!sessionId) return null;
  const db = await openDvrDatabase();
  if (!db || !db.objectStoreNames.contains(DVR_SESSION_STORE)) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DVR_SESSION_STORE, 'readonly');
      const req = tx.objectStore(DVR_SESSION_STORE).get(sessionId);
      req.onsuccess = () => {
        const res = req.result as StoredDvrSessionSnapshot | undefined;
        resolve(res ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function ensureLiveDvrSessionActive(sessionId: string, streamId: string): void {
  if (!sessionId) return;
  requestPersistentStorageOnce();
  const active = getActiveLiveDvrMeta();
  const now = Date.now();
  if (!active || active.sessionId !== sessionId) {
    writeActiveSessionMeta({
      sessionId,
      streamId,
      startedAt: now,
      lastActiveAt: now,
    });
  } else {
    writeActiveSessionMeta({
      ...active,
      lastActiveAt: now,
    });
  }
  const tracker = getTracker(sessionId);
  if (!tracker.hydrated) {
    tracker.pendingChain = tracker.pendingChain
      .then(() => hydrateTrackerFromIdb(sessionId, tracker))
      .catch(() => {});
  }
}

export function createLiveDvrSessionSync(streamId: string): string {
  requestPersistentStorageOnce();
  const now = Date.now();
  const sessionId = `${streamId}_${now}_${generateDvrSessionId()}`;
  writeActiveSessionMeta({
    sessionId,
    streamId,
    startedAt: now,
    lastActiveAt: now,
  });
  const tracker = getTracker(sessionId);
  tracker.hydrated = true;
  return sessionId;
}

export function openOrResumeLiveDvrSessionSync(streamId: string): {
  sessionId: string;
  resumed: boolean;
  meta: ActiveDvrSessionMeta;
} {
  requestPersistentStorageOnce();
  const now = Date.now();
  const existing = getActiveLiveDvrMeta();
  if (
    existing &&
    existing.streamId === streamId &&
    now - existing.lastActiveAt <= SAME_STREAM_RESUME_WINDOW_MS
  ) {
    const updated: ActiveDvrSessionMeta = {
      ...existing,
      lastActiveAt: now,
    };
    writeActiveSessionMeta(updated);
    const tracker = getTracker(updated.sessionId);
    if (!tracker.hydrated) {
      tracker.pendingChain = tracker.pendingChain
        .then(() => hydrateTrackerFromIdb(updated.sessionId, tracker))
        .catch(() => {});
    }
    return { sessionId: updated.sessionId, resumed: true, meta: updated };
  }

  const sessionId = createLiveDvrSessionSync(streamId);
  const meta = getActiveLiveDvrMeta() ?? {
    sessionId,
    streamId,
    startedAt: now,
    lastActiveAt: now,
  };
  return { sessionId, resumed: false, meta };
}

export async function clearOtherLiveDvrSessions(keepSessionId: string): Promise<void> {
  for (const existingId of Array.from(sessionTrackers.keys())) {
    if (existingId !== keepSessionId) {
      sessionTrackers.delete(existingId);
    }
  }
  for (const existingId of Array.from(memoryFallback.keys())) {
    if (existingId !== keepSessionId) {
      memoryFallback.delete(existingId);
    }
  }

  const db = await openDvrDatabase();
  if (db) {
    await idbDeleteOtherSessions(db, keepSessionId);
  }
}

export async function clearAllLiveDvrSessions(): Promise<void> {
  sessionTrackers.clear();
  memoryFallback.clear();
  writeActiveSessionMeta(null);

  const db = await openDvrDatabase();
  if (db) {
    await idbClearAll(db);
  }
}

export async function clearLiveDvrSession(sessionId?: string | null): Promise<void> {
  if (!sessionId) {
    await clearAllLiveDvrSessions();
    return;
  }

  sessionTrackers.delete(sessionId);
  memoryFallback.delete(sessionId);

  const active = getActiveLiveDvrMeta();
  if (active && active.sessionId === sessionId) {
    writeActiveSessionMeta(null);
  }

  const db = await openDvrDatabase();
  if (db) {
    await idbDeleteSession(db, sessionId);
  }
}

export async function openLiveDvrSession(streamId: string): Promise<string> {
  const sid = createLiveDvrSessionSync(streamId);
  await clearOtherLiveDvrSessions(sid);
  return sid;
}

export async function putDvrChunk(
  sessionId: string,
  chunkKey: string,
  data: ArrayBuffer,
  contentType: string,
  isInit = false
): Promise<void> {
  if (!sessionId || !chunkKey || data.byteLength === 0) return;
  const active = getActiveLiveDvrMeta();
  if (active && active.sessionId !== sessionId) return;

  const tracker = sessionTrackers.get(sessionId);
  if (!tracker) return;

  const copy = data.slice(0);
  const id = `${sessionId}::${chunkKey}`;

  tracker.pendingChain = tracker.pendingChain
    .then(async () => {
      if (!sessionTrackers.has(sessionId)) return;

      const db = await openDvrDatabase();
      if (!db) {
        let mem = memoryFallback.get(sessionId);
        if (!mem) {
          mem = new Map();
          memoryFallback.set(sessionId, mem);
        }
        const evictedKeys: string[] = [];
        const prevBytes = tracker.chunkSizes.get(id);
        if (typeof prevBytes === 'number') {
          tracker.bytes = Math.max(0, tracker.bytes - prevBytes + copy.byteLength);
          tracker.chunkSizes.set(id, copy.byteLength);
        } else {
          tracker.bytes += copy.byteLength;
          tracker.chunkSizes.set(id, copy.byteLength);
          if (!isInit) {
            tracker.evictableKeys.push({ id, chunkKey, bytes: copy.byteLength });
          }
        }
        while (tracker.bytes > MEMORY_FALLBACK_MAX_BYTES && hasEvictable(tracker)) {
          const oldest = shiftEvictable(tracker);
          if (oldest && mem.delete(oldest.chunkKey)) {
            tracker.bytes = Math.max(0, tracker.bytes - oldest.bytes);
            tracker.chunkSizes.delete(oldest.id);
            evictedKeys.push(oldest.chunkKey);
          }
        }
        mem.set(chunkKey, { data: copy, contentType });
        notifyEvicted(sessionId, evictedKeys);
        return;
      }

      const budgetBytes = await computeDynamicSessionBudget(tracker);
      const prevBytes = tracker.chunkSizes.get(id) ?? 0;
      const projectedAddedBytes = Math.max(0, copy.byteLength - prevBytes);

      const evictedIds: string[] = [];
      const evictedChunkKeys: string[] = [];

      while (tracker.bytes + projectedAddedBytes > budgetBytes && hasEvictable(tracker)) {
        const oldest = shiftEvictable(tracker);
        if (oldest) {
          evictedIds.push(oldest.id);
          evictedChunkKeys.push(oldest.chunkKey);
          tracker.bytes = Math.max(0, tracker.bytes - oldest.bytes);
          tracker.chunkSizes.delete(oldest.id);
        }
      }

      if (evictedIds.length === 1) {
        await idbDeleteByKey(db, evictedIds[0]);
      } else if (evictedIds.length > 1) {
        await idbDeleteKeysBatch(db, evictedIds);
      }

      const now = Date.now();
      const record: StoredDvrChunk = {
        id,
        sessionId,
        chunkKey,
        data: copy,
        contentType,
        byteLength: copy.byteLength,
        isInit,
        createdAt: now,
      };
      const metaRecord: StoredDvrChunkMeta = {
        id,
        sessionId,
        chunkKey,
        byteLength: copy.byteLength,
        isInit,
        createdAt: now,
      };

      let stored = await idbPutChunk(db, record, metaRecord);
      let retryRound = 0;
      while (!stored && hasEvictable(tracker) && retryRound < 4) {
        retryRound += 1;
        const batchIds: string[] = [];
        for (let i = 0; i < 24 && hasEvictable(tracker); i += 1) {
          const oldest = shiftEvictable(tracker);
          if (oldest) {
            batchIds.push(oldest.id);
            evictedChunkKeys.push(oldest.chunkKey);
            tracker.bytes = Math.max(0, tracker.bytes - oldest.bytes);
            tracker.chunkSizes.delete(oldest.id);
          }
        }
        if (batchIds.length > 0) {
          await idbDeleteKeysBatch(db, batchIds);
        }
        stored = await idbPutChunk(db, record, metaRecord);
      }

      if (stored) {
        const hadExisting = tracker.chunkSizes.has(id);
        tracker.bytes = Math.max(0, tracker.bytes - prevBytes + copy.byteLength);
        tracker.chunkSizes.set(id, copy.byteLength);
        if (!hadExisting && !isInit) {
          tracker.evictableKeys.push({ id, chunkKey, bytes: copy.byteLength });
        }
      }

      notifyEvicted(sessionId, evictedChunkKeys);
    })
    .catch(() => {
      // Never let a single IDB write failure stall subsequent DVR chunk saves
    });

  await tracker.pendingChain;
}

export async function getDvrChunk(
  sessionId: string,
  chunkKey: string
): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  if (!sessionId || !chunkKey) {
    return null;
  }

  const tracker = sessionTrackers.get(sessionId);
  if (!tracker) {
    return null;
  }

  const mem = memoryFallback.get(sessionId);
  const memHit = mem?.get(chunkKey);
  if (memHit) {
    return {
      data: memHit.data.slice(0),
      contentType: memHit.contentType,
    };
  }

  const id = `${sessionId}::${chunkKey}`;
  if (tracker.hydrated && !tracker.chunkSizes.has(id)) {
    return null;
  }

  const db = await openDvrDatabase();
  if (!db) return null;

  return idbGetChunk(db, id);
}
