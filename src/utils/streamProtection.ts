export const VIRTUAL_STREAM_HOST = 'stream.collabextra.local';
export const DEFAULT_MANIFEST_TTL_MS = 45_000;

export type StreamKind = 'hls' | 'dash';

interface ChildPlaylistEntry {
  realUrl: string;
  exp: number;
  loadedOnce: boolean;
}

interface StreamSessionEntry {
  sid: string;
  kind: StreamKind;
  originalUrl: string;
  origin: string;
  isLive: boolean;
  ttlMs: number;
  exp: number;
  active: boolean;
  manifestReadCount: number;
  lastActivityAt: number;
  childUrls: Map<string, ChildPlaylistEntry>;
}

export interface ProtectedStreamSession {
  sid: string;
  kind: StreamKind;
  virtualManifestUrl: string;
  refreshManifestUrl: (extraParams?: Record<string, string>) => string;
  touch: () => void;
  revoke: () => void;
}

function generateRandomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Per-tab runtime secret kept strictly in module closure memory (never persisted or exposed on window)
const RUNTIME_SECRET = generateRandomHex(24);
const activeSessions = new Map<string, StreamSessionEntry>();

function getCurrentOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'http://localhost';
}

function signStreamToken(
  sid: string,
  kind: StreamKind,
  resourceKey: string,
  exp: number,
  origin: string
): string {
  const payload = `${RUNTIME_SECRET}|${origin}|${sid}|${kind}|${resourceKey}|${exp}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i += 1) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + ((i & 0xff) << 3);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(36)}${h2.toString(36)}`;
}

function buildVirtualUrl(
  sid: string,
  kind: StreamKind,
  pathSegment: string,
  exp: number,
  sig: string,
  extraParams?: Record<string, string>
): string {
  const url = new URL(`https://${VIRTUAL_STREAM_HOST}/v1/${kind}/${sid}/${pathSegment}`);
  url.searchParams.set('exp', String(exp));
  url.searchParams.set('sig', sig);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

export function isHlsStreamUrl(url: string | undefined): boolean {
  if (!url) return false;
  const clean = url.split('#')[0].split('?')[0].trim().toLowerCase();
  return clean.endsWith('.m3u8');
}

export function isDashStreamUrl(url: string | undefined, streamType?: string): boolean {
  if (streamType === 'dash-shaka') return true;
  if (!url) return false;
  const clean = url.split('#')[0].split('?')[0].trim().toLowerCase();
  return clean.endsWith('.mpd');
}

export function isProtectedVirtualUrl(url: string): boolean {
  try {
    const parsed = new URL(url, getCurrentOrigin());
    return parsed.hostname === VIRTUAL_STREAM_HOST;
  } catch {
    return false;
  }
}

export type EdgeCamId = '1' | '2' | '3';

export function extractEdgeCamIdFromUrl(rawUrl?: string): EdgeCamId | null {
  if (!rawUrl) return null;
  const match = rawUrl.match(/\/api\/edge-fetch\/(1|2|3)(?:\/|$)/);
  return match ? (match[1] as EdgeCamId) : null;
}

export function isDynamicHlsFeedUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  return /^\/api\/edge-fetch\/(hls2)\/master\.m3u8(?:\?.*)?$/.test(rawUrl.trim());
}

const PROXY_COOLDOWN_MS = 60_000;
const UNSUPPORTED_URL_TTL_MS = 10 * 60_000;
const failedEdgeProxyAt = new Map<string, number>();
const unsupportedProxyUrlAt = new Map<string, number>();

function getUnsupportedUrlKey(origin: string, rawUrl: string): string {
  return `${origin}|${rawUrl.split('?')[0].trim()}`;
}

function isProxyUrlUnsupported(origin: string, rawUrl: string): boolean {
  const key = getUnsupportedUrlKey(origin, rawUrl);
  const ts = unsupportedProxyUrlAt.get(key);
  if (ts === undefined) return false;
  if (Date.now() - ts >= UNSUPPORTED_URL_TTL_MS) {
    unsupportedProxyUrlAt.delete(key);
    return false;
  }
  return true;
}

function markProxyUrlUnsupported(origin: string, rawUrl: string): void {
  unsupportedProxyUrlAt.set(getUnsupportedUrlKey(origin, rawUrl), Date.now());
}

function normalizeEdgeProxyEntry(rawEntry: string): string | null {
  const trimmed = rawEntry.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function getConfiguredEdgeProxyOrigins(camId?: EdgeCamId | null): string[] {
  const camSpecificSources: Array<string | undefined> =
    camId === '1' || camId === '3'
      ? [
          import.meta.env.VITE_EDGE_PROXY_CAM1_URL as string | undefined,
          import.meta.env.VITE_EDGE_PROXY_CAM1_FALLBACK_URL as string | undefined,
        ]
      : camId === '2'
        ? [
            import.meta.env.VITE_EDGE_PROXY_CAM2_URL as string | undefined,
            import.meta.env.VITE_EDGE_PROXY_CAM2_FALLBACK_URL as string | undefined,
          ]
        : [];

  const sharedSources: Array<string | undefined> = [
    import.meta.env.VITE_EDGE_PROXY_URL as string | undefined,
    import.meta.env.VITE_EDGE_PROXY_FALLBACK_URL as string | undefined,
    import.meta.env.VITE_EDGE_PROXY_FALLBACK as string | undefined,
    import.meta.env.VITE_EDGE_PROXY_URL_2 as string | undefined,
    import.meta.env.VITE_EDGE_PROXY_URL_3 as string | undefined,
    ...(!camId
      ? [
          import.meta.env.VITE_EDGE_PROXY_CAM1_URL as string | undefined,
          import.meta.env.VITE_EDGE_PROXY_CAM1_FALLBACK_URL as string | undefined,
          import.meta.env.VITE_EDGE_PROXY_CAM2_URL as string | undefined,
          import.meta.env.VITE_EDGE_PROXY_CAM2_FALLBACK_URL as string | undefined,
        ]
      : []),
  ];

  const rawSources = [...camSpecificSources, ...sharedSources];

  const origins: string[] = [];
  const seen = new Set<string>();

  for (const rawSource of rawSources) {
    if (!rawSource) continue;
    const parts = rawSource.split(/[\s,;]+/);
    for (const part of parts) {
      const normalized = normalizeEdgeProxyEntry(part);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        origins.push(normalized);
      }
    }
  }

  return origins;
}

export function markEdgeProxyFailed(origin: string): void {
  failedEdgeProxyAt.set(origin, Date.now());
}

export function markEdgeProxyHealthy(origin: string): void {
  failedEdgeProxyAt.delete(origin);
}

export function getOrderedEdgeProxyCandidates(
  includeSameOrigin = false,
  options?: {
    includeCooledDown?: boolean;
    camId?: EdgeCamId | null;
    preferSameOriginFirst?: boolean;
  }
): string[] {
  const includeCooledDown = options?.includeCooledDown ?? true;
  const configured = getConfiguredEdgeProxyOrigins(options?.camId);
  const candidates =
    includeSameOrigin && options?.preferSameOriginFirst
      ? ['', ...configured]
      : [...configured];
  if (includeSameOrigin && !candidates.includes('')) {
    candidates.push('');
  }

  const now = Date.now();
  const healthy: string[] = [];
  const cooledDown: Array<{ origin: string; failedAt: number }> = [];

  for (const origin of candidates) {
    const failedAt = failedEdgeProxyAt.get(origin);
    if (failedAt !== undefined && now - failedAt < PROXY_COOLDOWN_MS) {
      cooledDown.push({ origin, failedAt });
    } else {
      if (failedAt !== undefined) {
        failedEdgeProxyAt.delete(origin);
      }
      healthy.push(origin);
    }
  }

  if (!includeCooledDown) {
    return healthy;
  }

  cooledDown.sort((a, b) => a.failedAt - b.failedAt);
  return [...healthy, ...cooledDown.map((item) => item.origin)];
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 8000,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut && !externalSignal?.aborted) {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

let sameOriginBackendCache: boolean | null = null;
let sameOriginBackendCheckedAt = 0;
let sameOriginBackendPromise: Promise<boolean> | null = null;
const SAME_ORIGIN_NEGATIVE_TTL_MS = 15_000;

function isKnownSameOriginNodeHostname(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.run.app') ||
    host.endsWith('.ai.studio') ||
    host.endsWith('.onrender.com') ||
    host.endsWith('.hf.space')
  );
}

export function hasSameOriginNodeBackendSync(): boolean {
  if (sameOriginBackendCache !== null) return sameOriginBackendCache;
  return isKnownSameOriginNodeHostname();
}

export async function detectSameOriginNodeBackend(): Promise<boolean> {
  if (isKnownSameOriginNodeHostname()) {
    sameOriginBackendCache = true;
    return true;
  }
  if (sameOriginBackendCache === true) return true;
  // On static CDN/Cloudflare Pages hosts configured with VITE_EDGE_PROXY_*, avoid burning a Worker request on /api/health
  if (getConfiguredEdgeProxyOrigins().length > 0) {
    sameOriginBackendCache = false;
    sameOriginBackendCheckedAt = Date.now();
    return false;
  }
  if (
    sameOriginBackendCache === false &&
    Date.now() - sameOriginBackendCheckedAt < SAME_ORIGIN_NEGATIVE_TTL_MS
  ) {
    return false;
  }
  if (sameOriginBackendPromise) return sameOriginBackendPromise;

  sameOriginBackendPromise = (async () => {
    try {
      const res = await fetchWithTimeout('/api/health', { method: 'GET', cache: 'no-store' }, 3500);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as { ok?: unknown };
        if (data?.ok === true) {
          sameOriginBackendCache = true;
          sameOriginBackendCheckedAt = Date.now();
          return true;
        }
      }
      sameOriginBackendCache = false;
      sameOriginBackendCheckedAt = Date.now();
      return false;
    } catch {
      // Do not permanently poison cache on transient timeout/cold-start failure
      return false;
    }
  })();

  try {
    return await sameOriginBackendPromise;
  } finally {
    sameOriginBackendPromise = null;
  }
}

export function isNodeBackendHost(camId?: EdgeCamId | null): boolean {
  if (getConfiguredEdgeProxyOrigins(camId).length > 0) return true;
  if (sameOriginBackendCache !== null) return sameOriginBackendCache;
  return isKnownSameOriginNodeHostname();
}

export async function detectNodeBackendHost(camId?: EdgeCamId | null): Promise<boolean> {
  if (getConfiguredEdgeProxyOrigins(camId).length > 0) {
    return true;
  }
  return detectSameOriginNodeBackend();
}

export interface ServerStreamSessionResponse {
  sid: string;
  manifestUrl: string;
  expiresAt: number;
  proxyOrigin: string;
  directMasterManifest?: string;
  isEventPlayback?: boolean;
}

const DIRECT_HLS_SESSION_CACHE_KEY = 'cx:direct_hls_session:v1';
const DIRECT_HLS_SESSION_CACHE_TTL_MS = 2 * 60_000;
const directHlsSessionMemoryCache = new Map<
  string,
  { response: ServerStreamSessionResponse; cachedAt: number }
>();

function readCachedDirectHlsSession(sourceUrl: string): ServerStreamSessionResponse | null {
  const now = Date.now();
  const mem = directHlsSessionMemoryCache.get(sourceUrl);
  if (
    mem &&
    now - mem.cachedAt < DIRECT_HLS_SESSION_CACHE_TTL_MS &&
    now < mem.response.expiresAt - 30_000
  ) {
    return mem.response;
  }
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(DIRECT_HLS_SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      sourceUrl?: string;
      cachedAt?: number;
      response?: ServerStreamSessionResponse;
    };
    if (
      parsed.sourceUrl === sourceUrl &&
      typeof parsed.cachedAt === 'number' &&
      now - parsed.cachedAt < DIRECT_HLS_SESSION_CACHE_TTL_MS &&
      parsed.response &&
      typeof parsed.response.directMasterManifest === 'string' &&
      typeof parsed.response.expiresAt === 'number' &&
      now < parsed.response.expiresAt - 30_000
    ) {
      directHlsSessionMemoryCache.set(sourceUrl, {
        response: parsed.response,
        cachedAt: parsed.cachedAt,
      });
      return parsed.response;
    }
  } catch {
    // Ignore storage error
  }
  return null;
}

function writeCachedDirectHlsSession(sourceUrl: string, response: ServerStreamSessionResponse): void {
  if (!response.directMasterManifest || !response.isEventPlayback) return;
  const cachedAt = Date.now();
  directHlsSessionMemoryCache.set(sourceUrl, { response, cachedAt });
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(
        DIRECT_HLS_SESSION_CACHE_KEY,
        JSON.stringify({ sourceUrl, cachedAt, response })
      );
    }
  } catch {
    // Ignore quota/storage error
  }
}

export function clearCachedDirectHlsSession(sourceUrl?: string): void {
  if (sourceUrl) {
    directHlsSessionMemoryCache.delete(sourceUrl);
  } else {
    directHlsSessionMemoryCache.clear();
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(DIRECT_HLS_SESSION_CACHE_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

export async function requestServerStreamSession(params: {
  url: string;
  kind: StreamKind;
  isLive?: boolean;
  resync?: boolean;
  signal?: AbortSignal;
  onErrorStatus?: (status: number) => void;
}): Promise<ServerStreamSessionResponse | null> {
  const camId = extractEdgeCamIdFromUrl(params.url);
  const isDynamicHls = isDynamicHlsFeedUrl(params.url);
  if (isDynamicHls && !params.resync) {
    const cached = readCachedDirectHlsSession(params.url);
    if (cached) {
      return cached;
    }
  }
  if (isDynamicHls && params.resync) {
    clearCachedDirectHlsSession(params.url);
  }

  const isSameOriginNode = isDynamicHls ? true : await detectSameOriginNodeBackend();
  const allCandidates = isDynamicHls
    ? ['']
    : getOrderedEdgeProxyCandidates(isSameOriginNode, {
        camId,
        preferSameOriginFirst: isSameOriginNode,
      });
  const candidates = allCandidates.filter((origin) => !isProxyUrlUnsupported(origin, params.url));
  const finalCandidates = candidates.length > 0 ? candidates : allCandidates;
  if (finalCandidates.length === 0) return null;

  let reportedStatus: number | null = null;
  const recordStatus = (status: number) => {
    if (
      reportedStatus === null ||
      (reportedStatus === 400 && status !== 400) ||
      status === 404
    ) {
      reportedStatus = status;
      params.onErrorStatus?.(status);
    }
  };

  for (const origin of finalCandidates) {
    if (params.signal?.aborted) return null;

    const endpoint = origin ? `${origin}/api/stream-session` : '/api/stream-session';
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            url: params.url,
            kind: params.kind,
            isLive: Boolean(params.isLive),
            resync: Boolean(params.resync),
          }),
        },
        6500,
        params.signal
      );

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('application/json')) {
        const status = res.status || 502;
        recordStatus(status);
        if (status === 400 && origin) {
          markProxyUrlUnsupported(origin, params.url);
        } else {
          markEdgeProxyFailed(origin);
        }
        continue;
      }

      const data = (await res.json()) as Partial<ServerStreamSessionResponse>;
      if (
        typeof data.sid === 'string' &&
        typeof data.manifestUrl === 'string' &&
        typeof data.expiresAt === 'number'
      ) {
        markEdgeProxyHealthy(origin);
        const manifestUrl = origin ? `${origin}${data.manifestUrl}` : data.manifestUrl;
        const result: ServerStreamSessionResponse = {
          sid: data.sid,
          manifestUrl,
          expiresAt: data.expiresAt,
          proxyOrigin: origin,
          ...(typeof data.directMasterManifest === 'string' && data.directMasterManifest
            ? {
                directMasterManifest: data.directMasterManifest,
                isEventPlayback: Boolean(data.isEventPlayback),
              }
            : {}),
        };
        if (isDynamicHls && result.directMasterManifest && result.isEventPlayback) {
          writeCachedDirectHlsSession(params.url, result);
        }
        return result;
      }

      recordStatus(502);
      markEdgeProxyFailed(origin);
    } catch {
      if (params.signal?.aborted) return null;
      recordStatus(502);
      markEdgeProxyFailed(origin);
    }
  }

  return null;
}

export function createProtectedStreamSession(
  originalUrl: string,
  options?: {
    kind?: StreamKind;
    isLive?: boolean;
    ttlMs?: number;
  }
): ProtectedStreamSession {
  const kind: StreamKind =
    options?.kind ?? (isDashStreamUrl(originalUrl) ? 'dash' : 'hls');
  const ttlMs = options?.ttlMs ?? DEFAULT_MANIFEST_TTL_MS;
  const sid = generateRandomHex(8);
  const origin = getCurrentOrigin();
  const now = Date.now();
  const exp = now + ttlMs;

  const entry: StreamSessionEntry = {
    sid,
    kind,
    originalUrl,
    origin,
    isLive: Boolean(options?.isLive),
    ttlMs,
    exp,
    active: true,
    manifestReadCount: 0,
    lastActivityAt: now,
    childUrls: new Map(),
  };

  activeSessions.set(sid, entry);

  const rootFile = kind === 'dash' ? 'manifest.mpd' : 'master.m3u8';
  const makeUrl = (extraParams?: Record<string, string>) => {
    const nextExp = Date.now() + entry.ttlMs;
    entry.exp = nextExp;
    entry.lastActivityAt = Date.now();
    const sig = signStreamToken(sid, kind, rootFile, nextExp, origin);
    return buildVirtualUrl(sid, kind, rootFile, nextExp, sig, extraParams);
  };

  const initialSig = signStreamToken(sid, kind, rootFile, exp, origin);
  const virtualManifestUrl = buildVirtualUrl(sid, kind, rootFile, exp, initialSig);

  return {
    sid,
    kind,
    virtualManifestUrl,
    refreshManifestUrl: makeUrl,
    touch: () => {
      if (!entry.active) return;
      const t = Date.now();
      entry.lastActivityAt = t;
      entry.exp = t + entry.ttlMs;
    },
    revoke: () => {
      entry.active = false;
      entry.childUrls.clear();
      activeSessions.delete(sid);
    },
  };
}

function mintChildPlaylistUrl(sid: string, realUrl: string): string {
  const entry = activeSessions.get(sid);
  if (!entry || !entry.active) {
    return realUrl;
  }

  // Reuse an existing child ID if this exact realUrl was already mapped in the session
  for (const [existingChildId, child] of entry.childUrls.entries()) {
    if (child.realUrl === realUrl) {
      const nextExp = Date.now() + entry.ttlMs;
      child.exp = nextExp;
      const resourceKey = `p/${existingChildId}.m3u8`;
      const sig = signStreamToken(sid, 'hls', resourceKey, nextExp, entry.origin);
      return buildVirtualUrl(sid, 'hls', resourceKey, nextExp, sig);
    }
  }

  const childId = generateRandomHex(6);
  const nextExp = Date.now() + entry.ttlMs;
  entry.childUrls.set(childId, {
    realUrl,
    exp: nextExp,
    loadedOnce: false,
  });
  const resourceKey = `p/${childId}.m3u8`;
  const sig = signStreamToken(sid, 'hls', resourceKey, nextExp, entry.origin);
  return buildVirtualUrl(sid, 'hls', resourceKey, nextExp, sig);
}

export type ResolvedDashRequest =
  | {
      ok: true;
      isManifest: boolean;
      sid: string;
      originalUrl: string;
      fileName: string;
      searchParams: URLSearchParams;
    }
  | {
      ok: false;
      reason: 'invalid' | 'expired' | 'revoked';
    };

export function resolveProtectedDashRequest(virtualUrl: string): ResolvedDashRequest {
  let parsed: URL;
  try {
    parsed = new URL(virtualUrl, getCurrentOrigin());
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (parsed.hostname !== VIRTUAL_STREAM_HOST) {
    return { ok: false, reason: 'invalid' };
  }

  const match = parsed.pathname.match(/^\/v1\/dash\/([a-f0-9]+)\/([^/?#]+)$/);
  if (!match) {
    return { ok: false, reason: 'invalid' };
  }

  const [, sid, fileName] = match;
  const entry = activeSessions.get(sid);
  if (!entry || !entry.active || entry.kind !== 'dash') {
    return { ok: false, reason: 'revoked' };
  }

  if (entry.origin !== getCurrentOrigin()) {
    return { ok: false, reason: 'invalid' };
  }

  const now = Date.now();
  if (fileName === 'manifest.mpd') {
    const exp = Number(parsed.searchParams.get('exp') || '0');
    const sig = parsed.searchParams.get('sig') || '';
    const expectedSig = signStreamToken(sid, 'dash', 'manifest.mpd', exp, entry.origin);
    if (!sig || sig !== expectedSig) {
      return { ok: false, reason: 'invalid' };
    }

    // Strict expiry on initial load; active live manifest refreshes slide while mounted
    const isActiveLiveRefresh = entry.manifestReadCount > 0 && entry.isLive;
    if (!isActiveLiveRefresh && now > exp) {
      return { ok: false, reason: 'expired' };
    }

    entry.manifestReadCount += 1;
    entry.lastActivityAt = now;
    entry.exp = now + entry.ttlMs;
    return {
      ok: true,
      isManifest: true,
      sid,
      originalUrl: entry.originalUrl,
      fileName,
      searchParams: parsed.searchParams,
    };
  }

  // Segment / init requests issued by the active Shaka instance
  const maxSegmentIdle =
    entry.manifestReadCount > 0 ? 24 * 60 * 60_000 : Math.max(entry.ttlMs * 4, 180_000);
  if (now - entry.lastActivityAt > maxSegmentIdle && now > entry.exp) {
    return { ok: false, reason: 'expired' };
  }

  entry.lastActivityAt = now;
  entry.exp = now + entry.ttlMs;
  return {
    ok: true,
    isManifest: false,
    sid,
    originalUrl: entry.originalUrl,
    fileName,
    searchParams: parsed.searchParams,
  };
}

export type ResolvedHlsRequest =
  | {
      ok: true;
      sid: string;
      realUrl: string;
      isMaster: boolean;
    }
  | {
      ok: false;
      reason: 'invalid' | 'expired' | 'revoked';
    };

export function resolveProtectedHlsRequest(virtualUrl: string): ResolvedHlsRequest {
  let parsed: URL;
  try {
    parsed = new URL(virtualUrl, getCurrentOrigin());
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (parsed.hostname !== VIRTUAL_STREAM_HOST) {
    return { ok: false, reason: 'invalid' };
  }

  const masterMatch = parsed.pathname.match(/^\/v1\/hls\/([a-f0-9]+)\/master\.m3u8$/);
  const childMatch = parsed.pathname.match(/^\/v1\/hls\/([a-f0-9]+)\/p\/([a-f0-9]+)\.m3u8$/);
  if (!masterMatch && !childMatch) {
    return { ok: false, reason: 'invalid' };
  }

  const sid = (masterMatch || childMatch)![1];
  const entry = activeSessions.get(sid);
  if (!entry || !entry.active || entry.kind !== 'hls') {
    return { ok: false, reason: 'revoked' };
  }

  if (entry.origin !== getCurrentOrigin()) {
    return { ok: false, reason: 'invalid' };
  }

  const exp = Number(parsed.searchParams.get('exp') || '0');
  const sig = parsed.searchParams.get('sig') || '';
  const now = Date.now();

  if (masterMatch) {
    const expectedSig = signStreamToken(sid, 'hls', 'master.m3u8', exp, entry.origin);
    if (!sig || sig !== expectedSig) {
      return { ok: false, reason: 'invalid' };
    }
    const isActiveLiveRefresh = entry.manifestReadCount > 0 && entry.isLive;
    if (!isActiveLiveRefresh && now > exp) {
      return { ok: false, reason: 'expired' };
    }
    entry.manifestReadCount += 1;
    entry.lastActivityAt = now;
    entry.exp = now + entry.ttlMs;
    return {
      ok: true,
      sid,
      realUrl: entry.originalUrl,
      isMaster: true,
    };
  }

  const childId = childMatch![2];
  const resourceKey = `p/${childId}.m3u8`;
  const expectedSig = signStreamToken(sid, 'hls', resourceKey, exp, entry.origin);
  if (!sig || sig !== expectedSig) {
    return { ok: false, reason: 'invalid' };
  }

  const child = entry.childUrls.get(childId);
  if (!child) {
    return { ok: false, reason: 'revoked' };
  }

  // First open must happen before initial exp; once the active session is mounted and master opened, allow ABR switches
  if (!child.loadedOnce && entry.manifestReadCount === 0 && now > exp && now > entry.exp) {
    return { ok: false, reason: 'expired' };
  }

  child.loadedOnce = true;
  entry.lastActivityAt = now;
  entry.exp = now + entry.ttlMs;

  return {
    ok: true,
    sid,
    realUrl: child.realUrl,
    isMaster: false,
  };
}

function resolveAbsoluteUri(rawUri: string, baseUrl: string): string {
  if (rawUri.startsWith('https://') || rawUri.startsWith('http://')) {
    return rawUri;
  }
  try {
    return new URL(rawUri, baseUrl).toString();
  } catch {
    return rawUri;
  }
}

export function rewriteHlsManifest(
  manifestText: string,
  basePlaylistUrl: string,
  sid?: string
): string {
  const lines = manifestText.split(/\r?\n/);
  const output: string[] = [];
  let nextLineIsStreamVariant = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      output.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      nextLineIsStreamVariant = trimmed.startsWith('#EXT-X-STREAM-INF');

      if (trimmed.includes('URI="')) {
        const isPlaylistTag =
          trimmed.startsWith('#EXT-X-MEDIA') ||
          trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF') ||
          trimmed.startsWith('#EXT-X-CONTENT-STEERING');

        const rewrittenTag = line.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
          const abs = resolveAbsoluteUri(rawUri, basePlaylistUrl);
          if (sid && (isPlaylistTag || isHlsStreamUrl(abs))) {
            return `URI="${mintChildPlaylistUrl(sid, abs)}"`;
          }
          return `URI="${abs}"`;
        });
        output.push(rewrittenTag);
      } else {
        output.push(line);
      }
      continue;
    }

    const absUrl = resolveAbsoluteUri(trimmed, basePlaylistUrl);
    const shouldVirtualizePlaylist =
      Boolean(sid) && (nextLineIsStreamVariant || isHlsStreamUrl(absUrl));
    nextLineIsStreamVariant = false;

    if (shouldVirtualizePlaylist && sid) {
      output.push(mintChildPlaylistUrl(sid, absUrl));
    } else {
      output.push(absUrl);
    }
  }

  return output.join('\n');
}

export function injectMpdBaseUrlIfNeeded(xml: string, manifestUrl: string): string {
  if (/<BaseURL[\s>]/i.test(xml)) {
    return xml;
  }
  try {
    const parsed = new URL(manifestUrl, getCurrentOrigin());
    const baseDir = `${parsed.origin}${parsed.pathname.replace(/[^/]+$/, '')}`;
    return xml.replace(/(<MPD\b[^>]*>)/i, `$1\n  <BaseURL>${baseDir}</BaseURL>`);
  } catch {
    return xml;
  }
}

interface HlsLoaderStats {
  aborted: boolean;
  loaded: number;
  retry: number;
  total: number;
  chunkCount: number;
  bwEstimate: number;
  loading: { start: number; first: number; end: number };
  parsing: { start: number; end: number };
  buffering: { start: number; first: number; end: number };
}

interface HlsLoaderContext {
  url: string;
  responseType?: string;
}

interface HlsLoaderCallbacks {
  onSuccess: (
    response: { url: string; data: string; code: number },
    stats: HlsLoaderStats,
    context: HlsLoaderContext,
    networkDetails: unknown
  ) => void;
  onError: (
    error: { code: number; text: string },
    context: HlsLoaderContext,
    networkDetails: unknown,
    stats: HlsLoaderStats
  ) => void;
  onTimeout?: (
    stats: HlsLoaderStats,
    context: HlsLoaderContext,
    networkDetails: unknown
  ) => void;
}

export function createProtectedHlsPlaylistLoaderClass() {
  return class ProtectedHlsPlaylistLoader {
    context: HlsLoaderContext | null = null;
    stats: HlsLoaderStats;
    private abortController: AbortController | null = null;
    private responseHeaders: Headers | null = null;

    constructor(_config?: unknown) {
      const now = performance.now();
      this.stats = {
        aborted: false,
        loaded: 0,
        retry: 0,
        total: 0,
        chunkCount: 0,
        bwEstimate: 0,
        loading: { start: now, first: now, end: now },
        parsing: { start: 0, end: 0 },
        buffering: { start: 0, first: 0, end: 0 },
      };
    }

    abort(): void {
      this.stats.aborted = true;
      this.abortController?.abort();
      this.abortController = null;
    }

    destroy(): void {
      this.abort();
      this.context = null;
      this.responseHeaders = null;
    }

    getCacheAge(): number | null {
      const age = this.responseHeaders?.get('age');
      return age ? Number.parseFloat(age) : null;
    }

    getResponseHeader(name: string): string | null {
      return this.responseHeaders?.get(name) ?? null;
    }

    load(context: HlsLoaderContext, _config: unknown, callbacks: HlsLoaderCallbacks): void {
      this.context = context;
      const startTime = performance.now();
      this.stats = {
        aborted: false,
        loaded: 0,
        retry: 0,
        total: 0,
        chunkCount: 0,
        bwEstimate: 0,
        loading: { start: startTime, first: startTime, end: startTime },
        parsing: { start: 0, end: 0 },
        buffering: { start: 0, first: 0, end: 0 },
      };

      const controller = new AbortController();
      this.abortController = controller;

      let targetUrl = context.url;
      let sid: string | undefined;

      if (isProtectedVirtualUrl(context.url)) {
        const resolved = resolveProtectedHlsRequest(context.url);
        if (!resolved.ok) {
          callbacks.onError(
            {
              code: 403,
              text:
                resolved.reason === 'expired'
                  ? 'Manifest link expired'
                  : 'Unauthorized manifest link',
            },
            context,
            null,
            this.stats
          );
          return;
        }
        targetUrl = resolved.realUrl;
        sid = resolved.sid;
      }

      void fetch(targetUrl, {
        method: 'GET',
        signal: controller.signal,
      })
        .then(async (res) => {
          this.responseHeaders = res.headers;
          const firstByteTime = performance.now();
          this.stats.loading.first = firstByteTime;

          if (!res.ok) {
            callbacks.onError(
              { code: res.status || 502, text: res.statusText || 'Playlist load failed' },
              context,
              res,
              this.stats
            );
            return;
          }

          const rawText = await res.text();
          if (this.stats.aborted || controller.signal.aborted) {
            return;
          }

          const endTime = performance.now();
          const finalUpstreamUrl = res.url || targetUrl;
          const rewritten = rewriteHlsManifest(rawText, finalUpstreamUrl, sid);

          this.stats.loaded = rewritten.length;
          this.stats.total = rewritten.length;
          this.stats.loading.end = endTime;

          callbacks.onSuccess(
            {
              url: context.url,
              data: rewritten,
              code: res.status,
            },
            this.stats,
            context,
            res
          );
        })
        .catch((err) => {
          if (this.stats.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            return;
          }
          callbacks.onError(
            { code: 0, text: err instanceof Error ? err.message : 'Network error' },
            context,
            null,
            this.stats
          );
        });
    }
  };
}

function parseHlsMediaVariantKey(line: string, index: number): string {
  const typeMatch = line.match(/TYPE=([^,\s]+)/i)?.[1]?.toUpperCase() || 'MEDIA';
  const groupMatch = line.match(/GROUP-ID="([^"]+)"/i)?.[1] || '';
  const langMatch = line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '';
  const nameMatch = line.match(/NAME="([^"]+)"/i)?.[1] || '';
  return `m:${typeMatch}:${groupMatch}:${langMatch || nameMatch || index}`;
}

function parseHlsStreamVariantKey(streamInfLine: string, index: number): string {
  const videoMatch = streamInfLine.match(/VIDEO="([^"]+)"/i)?.[1] || '';
  const resMatch = streamInfLine.match(/RESOLUTION=(\d+x\d+)/i)?.[1] || '';
  const bwMatch = streamInfLine.match(/BANDWIDTH=(\d+)/i)?.[1] || '';
  return `v:${videoMatch || resMatch || bwMatch || index}`;
}

export interface DynamicHlsPlaylistTracker {
  isMasterRequestUrl: (requestUrl: string) => boolean;
  ownsPlaylistUrl: (requestUrl: string) => boolean;
  getInitialMasterManifest: () => string | undefined;
  onMasterLoaded: (manifestText: string, masterBaseUrl: string) => void;
  resolvePlaylistFetchUrl: (requestUrl: string) => Promise<string>;
  refreshAfterAuthFailure: (requestUrl: string) => Promise<string | null>;
  processChildManifest: (requestUrl: string, rawText: string) => Promise<string>;
}

function extractLastSegmentToken(manifestText: string): string {
  const lines = manifestText.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (trimmed && !trimmed.startsWith('#')) {
      return trimmed;
    }
  }
  return '';
}

function stripEndListDirective(manifestText: string): string {
  return manifestText
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '#EXT-X-ENDLIST')
    .join('\n');
}

export function createDynamicHlsPlaylistTracker(options: {
  sourceUrl: string;
  initialMasterUrl: string;
  initialExpiresAt: number;
  initialMasterManifest?: string;
  isLive?: boolean;
}): DynamicHlsPlaylistTracker {
  let currentMasterUrl = options.initialMasterUrl;
  let currentMasterExpiresAt = options.initialExpiresAt;
  const cachedMasterManifest = options.initialMasterManifest;
  let nextRefreshAt = Date.now() + 3.5 * 60_000;
  let refreshPromise: Promise<boolean> | null = null;
  let hasIndexedInitialMaster = false;
  let lastTailSegment = '';
  let lastAdvancedAtMs = Date.now();
  let lastLivenessCheckAtMs = 0;
  let streamEnded = false;
  const urlToVariantKey = new Map<string, string>();
  const latestUrlByVariantKey = new Map<string, string>();

  const indexMasterVariants = (
    manifestText: string,
    masterBaseUrl: string,
    registerInitialUrls: boolean
  ) => {
    const usedKeys = new Set<string>();
    const uniqueKey = (rawKey: string) => {
      let key = rawKey;
      let n = 1;
      while (usedKeys.has(key)) {
        n += 1;
        key = `${rawKey}#${n}`;
      }
      usedKeys.add(key);
      return key;
    };

    const lines = manifestText.split(/\r?\n/);
    let pendingStreamKey: string | null = null;
    let streamIdx = 0;
    let mediaIdx = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('#')) {
        if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
          pendingStreamKey = uniqueKey(parseHlsStreamVariantKey(trimmed, streamIdx));
          streamIdx += 1;
        } else {
          pendingStreamKey = null;
          if (trimmed.includes('URI="') && trimmed.startsWith('#EXT-X-MEDIA')) {
            const uriMatch = trimmed.match(/URI="([^"]+)"/);
            if (uriMatch) {
              const rawUri = uriMatch[1];
              const absUri = resolveAbsoluteUri(rawUri, masterBaseUrl);
              const mKey = uniqueKey(parseHlsMediaVariantKey(trimmed, mediaIdx));
              mediaIdx += 1;
              latestUrlByVariantKey.set(mKey, absUri);
              if (registerInitialUrls) {
                urlToVariantKey.set(absUri, mKey);
                urlToVariantKey.set(rawUri, mKey);
              }
            }
          }
        }
        continue;
      }

      const absUrl = resolveAbsoluteUri(trimmed, masterBaseUrl);
      if (pendingStreamKey) {
        latestUrlByVariantKey.set(pendingStreamKey, absUrl);
        if (registerInitialUrls) {
          urlToVariantKey.set(absUrl, pendingStreamKey);
          urlToVariantKey.set(trimmed, pendingStreamKey);
        }
        pendingStreamKey = null;
      } else if (isHlsStreamUrl(absUrl)) {
        const key = uniqueKey(`v:${streamIdx}`);
        streamIdx += 1;
        latestUrlByVariantKey.set(key, absUrl);
        if (registerInitialUrls) {
          urlToVariantKey.set(absUrl, key);
          urlToVariantKey.set(trimmed, key);
        }
      }
    }
  };

  const refreshMasterVariants = async (force = false): Promise<boolean> => {
    if (!force && Date.now() < nextRefreshAt && latestUrlByVariantKey.size > 0) {
      return true;
    }
    if (refreshPromise) {
      return refreshPromise;
    }

    refreshPromise = (async () => {
      try {
        if (force || Date.now() >= currentMasterExpiresAt - 20_000) {
          const freshSession = await requestServerStreamSession({
            url: options.sourceUrl,
            kind: 'hls',
            isLive: options.isLive ?? true,
            resync: force,
          });
          if (freshSession) {
            currentMasterUrl = freshSession.manifestUrl;
            currentMasterExpiresAt = freshSession.expiresAt;
            if (freshSession.directMasterManifest) {
              indexMasterVariants(freshSession.directMasterManifest, getCurrentOrigin(), false);
              nextRefreshAt = Date.now() + 4.5 * 60_000;
              return true;
            }
          }
        }

        const sep = currentMasterUrl.includes('?') ? '&' : '?';
        const requestUrl = force
          ? `${currentMasterUrl}${sep}refresh=1&_t=${Date.now()}`
          : currentMasterUrl;
        const res = await fetch(requestUrl, {
          method: 'GET',
          cache: 'no-store',
        });
        if (!res.ok) {
          const retrySession = await requestServerStreamSession({
            url: options.sourceUrl,
            kind: 'hls',
            isLive: options.isLive ?? true,
            resync: true,
          });
          if (retrySession) {
            currentMasterUrl = retrySession.manifestUrl;
            currentMasterExpiresAt = retrySession.expiresAt;
            if (retrySession.directMasterManifest) {
              indexMasterVariants(retrySession.directMasterManifest, getCurrentOrigin(), false);
              nextRefreshAt = Date.now() + 4.5 * 60_000;
              return true;
            }
            const retryRes = await fetch(currentMasterUrl, {
              method: 'GET',
              cache: 'no-store',
            });
            if (retryRes.ok) {
              const retryText = await retryRes.text();
              if (retryText.includes('#EXTM3U')) {
                const base = resolveAbsoluteUri(retryRes.url || currentMasterUrl, getCurrentOrigin());
                indexMasterVariants(retryText, base, false);
                nextRefreshAt = Date.now() + 4.5 * 60_000;
                return true;
              }
            }
          }
          return false;
        }

        const text = await res.text();
        if (!text.includes('#EXTM3U')) {
          return false;
        }
        const base = resolveAbsoluteUri(res.url || currentMasterUrl, getCurrentOrigin());
        indexMasterVariants(text, base, false);
        nextRefreshAt = Date.now() + 4.5 * 60_000;
        return true;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();

    return refreshPromise;
  };

  const lookupVariantKey = (requestUrl: string): string | undefined => {
    const abs = resolveAbsoluteUri(requestUrl, getCurrentOrigin());
    return urlToVariantKey.get(requestUrl) || urlToVariantKey.get(abs);
  };

  return {
    isMasterRequestUrl: (requestUrl: string) =>
      requestUrl === currentMasterUrl ||
      /\/api\/s\/hls\/hls2_[^/]+\/master\.m3u8(?:\?|$)/.test(requestUrl),

    ownsPlaylistUrl: (requestUrl: string) =>
      requestUrl === currentMasterUrl ||
      /\/api\/s\/hls\/hls2_[^/]+\/master\.m3u8(?:\?|$)/.test(requestUrl) ||
      Boolean(lookupVariantKey(requestUrl)),

    getInitialMasterManifest: () => cachedMasterManifest,

    onMasterLoaded: (manifestText: string, masterBaseUrl: string) => {
      indexMasterVariants(manifestText, masterBaseUrl, !hasIndexedInitialMaster);
      hasIndexedInitialMaster = true;
      nextRefreshAt = Date.now() + 4.5 * 60_000;
    },

    resolvePlaylistFetchUrl: async (requestUrl: string) => {
      const variantKey = lookupVariantKey(requestUrl);
      if (!variantKey) return requestUrl;
      // Direct stream.kick.com URLs stay valid for the broadcast duration without periodic proxy refreshes
      if (requestUrl.includes('stream.kick.com')) {
        return latestUrlByVariantKey.get(variantKey) || requestUrl;
      }
      if (Date.now() >= nextRefreshAt) {
        await refreshMasterVariants(false);
      }
      return latestUrlByVariantKey.get(variantKey) || requestUrl;
    },

    refreshAfterAuthFailure: async (requestUrl: string) => {
      const variantKey = lookupVariantKey(requestUrl);
      if (!variantKey) return null;
      const ok = await refreshMasterVariants(true);
      if (!ok) return null;
      return latestUrlByVariantKey.get(variantKey) || null;
    },

    processChildManifest: async (requestUrl: string, rawText: string) => {
      if (
        options.isLive === false ||
        streamEnded ||
        !requestUrl.includes('stream.kick.com') ||
        !/#EXT-X-PLAYLIST-TYPE\s*:\s*EVENT/i.test(rawText)
      ) {
        return rawText;
      }
      const tailSeg = extractLastSegmentToken(rawText);
      const now = Date.now();
      if (tailSeg && tailSeg !== lastTailSegment) {
        lastTailSegment = tailSeg;
        lastAdvancedAtMs = now;
      } else if (now - lastAdvancedAtMs > 45_000 && now - lastLivenessCheckAtMs > 30_000) {
        lastLivenessCheckAtMs = now;
        let checkStatus: number | null = null;
        const fresh = await requestServerStreamSession({
          url: options.sourceUrl,
          kind: 'hls',
          isLive: true,
          resync: true,
          onErrorStatus: (st) => {
            checkStatus = st;
          },
        });
        if (!fresh && checkStatus === 404) {
          streamEnded = true;
          clearCachedDirectHlsSession(options.sourceUrl);
          return rawText;
        }
        lastAdvancedAtMs = Date.now();
      }
      return stripEndListDirective(rawText);
    },
  };
}

export function createDynamicHlsPlaylistLoaderClass(options: {
  sourceUrl: string;
  initialMasterUrl: string;
  initialExpiresAt: number;
  initialMasterManifest?: string;
  isLive?: boolean;
}) {
  const tracker = createDynamicHlsPlaylistTracker(options);

  return class DynamicHlsPlaylistLoader {
    context: HlsLoaderContext | null = null;
    stats: HlsLoaderStats;
    private abortController: AbortController | null = null;
    private responseHeaders: Headers | null = null;

    constructor(_config?: unknown) {
      const now = performance.now();
      this.stats = {
        aborted: false,
        loaded: 0,
        retry: 0,
        total: 0,
        chunkCount: 0,
        bwEstimate: 0,
        loading: { start: now, first: now, end: now },
        parsing: { start: 0, end: 0 },
        buffering: { start: 0, first: 0, end: 0 },
      };
    }

    abort(): void {
      this.stats.aborted = true;
      this.abortController?.abort();
      this.abortController = null;
    }

    destroy(): void {
      this.abort();
      this.context = null;
      this.responseHeaders = null;
    }

    getCacheAge(): number | null {
      const age = this.responseHeaders?.get('age');
      return age ? Number.parseFloat(age) : null;
    }

    getResponseHeader(name: string): string | null {
      return this.responseHeaders?.get(name) ?? null;
    }

    load(context: HlsLoaderContext, _config: unknown, callbacks: HlsLoaderCallbacks): void {
      this.context = context;
      const startTime = performance.now();
      this.stats = {
        aborted: false,
        loaded: 0,
        retry: 0,
        total: 0,
        chunkCount: 0,
        bwEstimate: 0,
        loading: { start: startTime, first: startTime, end: startTime },
        parsing: { start: 0, end: 0 },
        buffering: { start: 0, first: 0, end: 0 },
      };

      const controller = new AbortController();
      this.abortController = controller;
      const isMaster = tracker.isMasterRequestUrl(context.url);

      void (async () => {
        const inlineMaster = isMaster ? tracker.getInitialMasterManifest() : undefined;
        if (isMaster && inlineMaster) {
          tracker.onMasterLoaded(inlineMaster, getCurrentOrigin());
          const nowPerf = performance.now();
          this.stats.loading.first = nowPerf;
          this.stats.loaded = inlineMaster.length;
          this.stats.total = inlineMaster.length;
          this.stats.loading.end = nowPerf;
          callbacks.onSuccess(
            { url: context.url, data: inlineMaster, code: 200 },
            this.stats,
            context,
            null
          );
          return;
        }

        let targetUrl = isMaster
          ? context.url
          : await tracker.resolvePlaylistFetchUrl(context.url);
        if (this.stats.aborted || controller.signal.aborted) return;

        let res = await fetch(targetUrl, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });

        if (
          !isMaster &&
          !res.ok &&
          (res.status === 401 || res.status === 403 || res.status === 410)
        ) {
          const freshUrl = await tracker.refreshAfterAuthFailure(context.url);
          if (this.stats.aborted || controller.signal.aborted) return;
          if (freshUrl && freshUrl !== targetUrl) {
            targetUrl = freshUrl;
            res = await fetch(targetUrl, {
              method: 'GET',
              cache: 'no-store',
              signal: controller.signal,
            });
          }
        }

        this.responseHeaders = res.headers;
        this.stats.loading.first = performance.now();

        if (!res.ok) {
          callbacks.onError(
            { code: res.status || 502, text: res.statusText || 'Playlist load failed' },
            context,
            res,
            this.stats
          );
          return;
        }

        let rawText = await res.text();
        if (this.stats.aborted || controller.signal.aborted) return;

        if (isMaster) {
          const base = resolveAbsoluteUri(res.url || context.url, getCurrentOrigin());
          tracker.onMasterLoaded(rawText, base);
        } else {
          rawText = await tracker.processChildManifest(targetUrl, rawText);
        }

        this.stats.loaded = rawText.length;
        this.stats.total = rawText.length;
        this.stats.loading.end = performance.now();

        callbacks.onSuccess(
          { url: context.url, data: rawText, code: res.status },
          this.stats,
          context,
          res
        );
      })().catch((err) => {
        if (this.stats.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        callbacks.onError(
          { code: 0, text: err instanceof Error ? err.message : 'Network error' },
          context,
          null,
          this.stats
        );
      });
    }
  };
}

export async function createExpiringBlobManifestUrl(
  sourceUrl: string,
  ttlMs = 15_000
): Promise<{ blobUrl: string; revoke: () => void }> {
  const res = await fetch(sourceUrl, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Failed to fetch manifest (${res.status})`);
  }
  const rawText = await res.text();
  const rewritten = rewriteHlsManifest(rawText, res.url || sourceUrl);
  const blob = new Blob([rewritten], { type: 'application/vnd.apple.mpegurl' });
  const rawBlobUrl = URL.createObjectURL(blob);
  const blobUrl = `${rawBlobUrl}#.m3u8`;

  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    URL.revokeObjectURL(rawBlobUrl);
  };

  window.setTimeout(revoke, ttlMs);
  return { blobUrl, revoke };
}
