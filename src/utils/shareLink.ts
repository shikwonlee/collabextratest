import { INITIAL_LIVE_STREAMS, INITIAL_VIDEOS } from '../data/mediaCatalog';
import { AppView, VideoItem } from '../types/media';
import { setLiveThumbnailForStream } from './liveThumbnails';
import {
  detectSameOriginNodeBackend,
  extractEdgeCamIdFromUrl,
  fetchWithTimeout,
  getOrderedEdgeProxyCandidates,
  markEdgeProxyFailed,
  markEdgeProxyHealthy,
} from './streamProtection';

const VALID_PAGE_VALUES = new Set<Exclude<AppView, 'watch'>>([
  'welcome',
  'home',
  'video',
  'live',
]);
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const VALID_TIMESTAMP_RE = /^\d{1,6}$/;
const VALID_SHARE_TOKEN_RE = /^(?:c1\.)?[A-Za-z0-9_-]{16,180}$/;
const VALID_SHARE_AUTH_RE = /^[A-Za-z0-9_-]{16,64}$/;
const FALLBACK_SHARE_PEPPER = 'cx-share-fallback-v1-9c4f2b8a';

export interface ValidatedRouteState {
  activeView: AppView;
  activeVideo: VideoItem | null;
  watchReturnView: 'video' | 'live';
  startSeconds?: number;
  shareToken?: string;
  shareAuth?: string;
  pendingShareAuth?: { s: string; auth: string };
  hasInvalidParams: boolean;
}

export function findCatalogVideoById(idParam: string | null | undefined): VideoItem | null {
  if (!idParam || !VALID_ID_RE.test(idParam)) return null;
  return (
    INITIAL_VIDEOS.find((v) => v.id === idParam) ??
    INITIAL_LIVE_STREAMS.find((s) => s.id === idParam) ??
    null
  );
}

export function parseValidatedPageParam(
  pageParam: string | null
): Exclude<AppView, 'watch'> | null {
  if (!pageParam) return null;
  if (VALID_PAGE_VALUES.has(pageParam as Exclude<AppView, 'watch'>)) {
    return pageParam as Exclude<AppView, 'watch'>;
  }
  return null;
}

export function parseValidatedTimestampParam(
  rawTimestamp: string | null,
  video: VideoItem | null
): { value?: number; valid: boolean } {
  if (rawTimestamp === null) {
    return { value: undefined, valid: true };
  }
  if (!video || video.isLive) {
    return { value: undefined, valid: false };
  }
  const trimmed = rawTimestamp.trim();
  if (!VALID_TIMESTAMP_RE.test(trimmed)) {
    return { value: undefined, valid: false };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return { value: undefined, valid: false };
  }
  if (video.durationSeconds > 0 && parsed >= video.durationSeconds) {
    return { value: undefined, valid: false };
  }
  return { value: parsed > 0 ? parsed : undefined, valid: true };
}

export function isValidShareTokenSyntax(rawToken: string | null): rawToken is string {
  return typeof rawToken === 'string' && VALID_SHARE_TOKEN_RE.test(rawToken.trim());
}

export function isValidShareAuthSyntax(rawAuth: string | null): rawAuth is string {
  return typeof rawAuth === 'string' && VALID_SHARE_AUTH_RE.test(rawAuth.trim());
}

export function parseAndValidateRouteParams(search: string): ValidatedRouteState {
  const params = new URLSearchParams(search);
  const rawPage = params.get('page');
  const rawId = params.get('id');
  const rawTimestamp = params.get('t');
  const rawShareToken = params.get('s');
  const rawShareAuth = params.get('auth');

  let hasInvalidParams = false;

  const trimmedToken = rawShareToken !== null ? rawShareToken.trim() : null;
  const trimmedAuth = rawShareAuth !== null ? rawShareAuth.trim() : null;

  if (trimmedToken !== null || trimmedAuth !== null) {
    if (isValidShareTokenSyntax(trimmedToken) && isValidShareAuthSyntax(trimmedAuth)) {
      return {
        activeView: 'welcome',
        activeVideo: null,
        watchReturnView: 'video',
        shareToken: trimmedToken,
        shareAuth: trimmedAuth,
        pendingShareAuth: { s: trimmedToken, auth: trimmedAuth },
        hasInvalidParams: false,
      };
    }
    hasInvalidParams = true;
  }

  const pageParam = parseValidatedPageParam(rawPage);
  if (rawPage !== null && pageParam === null) {
    hasInvalidParams = true;
  }

  const matchedVideo = findCatalogVideoById(rawId);
  if (rawId !== null && matchedVideo === null) {
    hasInvalidParams = true;
  }

  if (matchedVideo) {
    const authoritativeReturnView: 'video' | 'live' = matchedVideo.isLive ? 'live' : 'video';
    if (rawPage !== null && pageParam !== authoritativeReturnView) {
      hasInvalidParams = true;
    }

    const parsedTimestamp = parseValidatedTimestampParam(rawTimestamp, matchedVideo);
    if (!parsedTimestamp.valid) {
      hasInvalidParams = true;
    }

    return {
      activeView: 'watch',
      activeVideo: matchedVideo,
      watchReturnView: authoritativeReturnView,
      startSeconds: parsedTimestamp.value,
      hasInvalidParams,
    };
  }

  if (rawTimestamp !== null) {
    hasInvalidParams = true;
  }

  if (pageParam) {
    return {
      activeView: pageParam,
      activeVideo: null,
      watchReturnView: pageParam === 'live' ? 'live' : 'video',
      hasInvalidParams,
    };
  }

  return {
    activeView: 'welcome',
    activeVideo: null,
    watchReturnView: 'video',
    hasInvalidParams,
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256Bytes(input: Uint8Array | string): Promise<Uint8Array> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const buf = new Uint8Array(data).buffer;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return new Uint8Array(digest);
}

async function xorFallbackPayload(
  payload: Uint8Array,
  nonce: Uint8Array
): Promise<Uint8Array> {
  const pepperBytes = new TextEncoder().encode(FALLBACK_SHARE_PEPPER);
  const combined = new Uint8Array(pepperBytes.length + nonce.length);
  combined.set(pepperBytes, 0);
  combined.set(nonce, pepperBytes.length);
  const keystream = await sha256Bytes(combined);

  const out = new Uint8Array(payload.length);
  for (let i = 0; i < payload.length; i += 1) {
    out[i] = payload[i] ^ keystream[i % keystream.length];
  }
  return out;
}

async function signFallbackToken(s: string): Promise<string> {
  const digest = await sha256Bytes(`${FALLBACK_SHARE_PEPPER}|${s}`);
  return toBase64Url(digest).slice(0, 24);
}

async function createFallbackAuthenticatedToken(
  video: VideoItem,
  safeTimestamp: number
): Promise<{ s: string; auth: string }> {
  const nonce = new Uint8Array(8);
  crypto.getRandomValues(nonce);
  const pageCode = video.isLive ? 'l' : 'v';
  const issuedSec = Math.floor(Date.now() / 1000);
  const plainBytes = new TextEncoder().encode(
    `${video.id}|${pageCode}|${safeTimestamp}|${issuedSec}`
  );
  const masked = await xorFallbackPayload(plainBytes, nonce);
  const packed = new Uint8Array(nonce.length + masked.length);
  packed.set(nonce, 0);
  packed.set(masked, nonce.length);
  const s = `c1.${toBase64Url(packed)}`;
  const auth = await signFallbackToken(s);
  return { s, auth };
}

async function verifyFallbackAuthenticatedToken(
  s: string,
  auth: string
): Promise<{ video: VideoItem; startSeconds?: number } | null> {
  if (!s.startsWith('c1.') || !isValidShareTokenSyntax(s) || !isValidShareAuthSyntax(auth)) {
    return null;
  }
  try {
    const expectedAuth = await signFallbackToken(s);
    if (expectedAuth !== auth) return null;

    const raw = fromBase64Url(s.slice(3));
    if (raw.length < 12) return null;
    const nonce = raw.subarray(0, 8);
    const masked = raw.subarray(8);
    const plainBytes = await xorFallbackPayload(masked, nonce);
    const plain = new TextDecoder().decode(plainBytes);
    const parts = plain.split('|');
    if (parts.length !== 4) return null;

    const [videoId, pageCode, tsStr, issuedStr] = parts;
    const video = findCatalogVideoById(videoId);
    if (!video) return null;
    if (pageCode !== (video.isLive ? 'l' : 'v')) return null;

    const issuedSec = Number.parseInt(issuedStr, 10);
    if (!Number.isSafeInteger(issuedSec) || issuedSec <= 0) return null;

    const parsedTs = parseValidatedTimestampParam(tsStr === '0' ? null : tsStr, video);
    if (!parsedTs.valid) return null;

    return { video, startSeconds: parsedTs.value };
  } catch {
    return null;
  }
}

function buildShareUrlFromPair(
  s: string,
  auth: string,
  baseUrl?: string
): string {
  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://collabextra.dpdns.org/';

  const parsedUrl = new URL(baseUrl || fallbackOrigin);
  parsedUrl.search = '';
  parsedUrl.hash = '';
  parsedUrl.searchParams.set('s', s);
  parsedUrl.searchParams.set('auth', auth);
  return parsedUrl.toString();
}

function buildShareMetadataCandidates(
  hasSameOrigin: boolean,
  camId?: '1' | '2' | '3' | null
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (origin: string) => {
    if (!seen.has(origin)) {
      seen.add(origin);
      ordered.push(origin);
    }
  };

  if (hasSameOrigin) {
    add('');
  }

  for (const origin of getOrderedEdgeProxyCandidates(false)) {
    add(origin);
  }

  if (camId) {
    for (const origin of getOrderedEdgeProxyCandidates(false, { camId })) {
      add(origin);
    }
  } else {
    for (const origin of getOrderedEdgeProxyCandidates(false, { camId: '1' })) {
      add(origin);
    }
    for (const origin of getOrderedEdgeProxyCandidates(false, { camId: '2' })) {
      add(origin);
    }
  }

  add('');
  return ordered;
}

export async function createAuthenticatedShareUrl(
  video: VideoItem,
  options?: { timestampSeconds?: number; baseUrl?: string; thumbnailDataUrl?: string | null }
): Promise<string> {
  const verifiedVideo = findCatalogVideoById(video.id);
  if (!verifiedVideo) {
    throw new Error('Cannot generate share link for an unknown video.');
  }

  let safeTimestamp = 0;
  if (!verifiedVideo.isLive && typeof options?.timestampSeconds === 'number') {
    const floored = Math.floor(options.timestampSeconds);
    const maxAllowed =
      verifiedVideo.durationSeconds > 0
        ? verifiedVideo.durationSeconds - 1
        : Number.MAX_SAFE_INTEGER;
    if (Number.isFinite(floored) && floored >= 1 && floored <= maxAllowed) {
      safeTimestamp = floored;
    }
  }

  const liveThumbnailPayload =
    verifiedVideo.isLive &&
    typeof options?.thumbnailDataUrl === 'string' &&
    options.thumbnailDataUrl.startsWith('data:image/')
      ? options.thumbnailDataUrl
      : undefined;

  const camId = extractEdgeCamIdFromUrl(verifiedVideo.videoUrl);
  const hasSameOrigin = await detectSameOriginNodeBackend();
  const candidates = buildShareMetadataCandidates(hasSameOrigin, camId);

  for (const origin of candidates) {
    const endpoint = origin ? `${origin}/api/share-links` : '/api/share-links';
    const postShareLink = async (includeThumbnail: boolean) =>
      fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoId: verifiedVideo.id,
            ...(safeTimestamp > 0 ? { timestampSeconds: safeTimestamp } : {}),
            ...(includeThumbnail && liveThumbnailPayload
              ? { thumbnailDataUrl: liveThumbnailPayload }
              : {}),
          }),
        },
        8000
      );

    try {
      let res = await postShareLink(Boolean(liveThumbnailPayload));

      // If an older or payload-capped edge proxy rejects the image (413/400), retry without image rather than falling back to c1.
      if (liveThumbnailPayload && (res.status === 413 || res.status === 400)) {
        res = await postShareLink(false);
      }

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('application/json')) {
        markEdgeProxyFailed(origin);
        continue;
      }

      const data = (await res.json()) as {
        s?: unknown;
        auth?: unknown;
        thumbnailUrl?: unknown;
        channelThumbnailUrl?: unknown;
      };
      if (isValidShareTokenSyntax(String(data.s ?? '')) && isValidShareAuthSyntax(String(data.auth ?? ''))) {
        markEdgeProxyHealthy(origin);
        if (verifiedVideo.isLive) {
          const rawChannelUrl =
            typeof data.channelThumbnailUrl === 'string' && data.channelThumbnailUrl.trim()
              ? data.channelThumbnailUrl.trim()
              : typeof data.thumbnailUrl === 'string' && data.thumbnailUrl.trim()
                ? data.thumbnailUrl.trim()
                : '';
          if (rawChannelUrl) {
            const resolvedThumb =
              origin && rawChannelUrl.startsWith('/') ? `${origin}${rawChannelUrl}` : rawChannelUrl;
            setLiveThumbnailForStream(verifiedVideo.id, resolvedThumb);
          } else if (liveThumbnailPayload) {
            setLiveThumbnailForStream(verifiedVideo.id, liveThumbnailPayload);
          }
        }
        return buildShareUrlFromPair(String(data.s), String(data.auth), options?.baseUrl);
      }
      markEdgeProxyFailed(origin);
    } catch {
      markEdgeProxyFailed(origin);
    }
  }

  if (verifiedVideo.isLive && liveThumbnailPayload) {
    setLiveThumbnailForStream(verifiedVideo.id, liveThumbnailPayload);
  }

  const fallback = await createFallbackAuthenticatedToken(verifiedVideo, safeTimestamp);
  return buildShareUrlFromPair(fallback.s, fallback.auth, options?.baseUrl);
}

export type ResolvedShareLinkResult =
  | {
      ok: true;
      video: VideoItem;
      startSeconds?: number;
      thumbnailUrl?: string;
    }
  | {
      ok: false;
      reason: 'invalid';
    };

export async function resolveAuthenticatedShareLink(
  s: string,
  auth: string
): Promise<ResolvedShareLinkResult> {
  if (!isValidShareTokenSyntax(s) || !isValidShareAuthSyntax(auth)) {
    return { ok: false, reason: 'invalid' };
  }

  if (s.startsWith('c1.')) {
    const localVerified = await verifyFallbackAuthenticatedToken(s, auth);
    if (!localVerified) {
      return { ok: false, reason: 'invalid' };
    }
    return {
      ok: true,
      video: localVerified.video,
      startSeconds: localVerified.startSeconds,
    };
  }

  const hasSameOrigin = await detectSameOriginNodeBackend();
  const candidates = buildShareMetadataCandidates(hasSameOrigin);
  let fallbackResult: Extract<ResolvedShareLinkResult, { ok: true }> | null = null;

  for (const origin of candidates) {
    const query = `s=${encodeURIComponent(s)}&auth=${encodeURIComponent(auth)}`;
    const endpoint = origin
      ? `${origin}/api/share-links/resolve?${query}`
      : `/api/share-links/resolve?${query}`;
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'GET',
          cache: 'no-store',
        },
        5000
      );

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 403 || res.status === 400) {
        return { ok: false, reason: 'invalid' };
      }
      if (!res.ok || !ct.includes('application/json')) {
        markEdgeProxyFailed(origin);
        continue;
      }

      const data = (await res.json()) as {
        ok?: unknown;
        videoId?: unknown;
        timestampSeconds?: unknown;
        thumbnailUrl?: unknown;
        hasSnapshot?: unknown;
        stored?: unknown;
      };
      if (data.ok === true && typeof data.videoId === 'string') {
        const matchedVideo = findCatalogVideoById(data.videoId);
        if (!matchedVideo) {
          return { ok: false, reason: 'invalid' };
        }
        markEdgeProxyHealthy(origin);
        const startSeconds =
          !matchedVideo.isLive &&
          typeof data.timestampSeconds === 'number' &&
          Number.isFinite(data.timestampSeconds) &&
          data.timestampSeconds > 0 &&
          (matchedVideo.durationSeconds <= 0 ||
            data.timestampSeconds < matchedVideo.durationSeconds)
            ? Math.floor(data.timestampSeconds)
            : undefined;
        let thumbnailUrl: string | undefined;
        if (matchedVideo.isLive && typeof data.thumbnailUrl === 'string' && data.thumbnailUrl.trim()) {
          const rawThumb = data.thumbnailUrl.trim();
          thumbnailUrl = origin && rawThumb.startsWith('/') ? `${origin}${rawThumb}` : rawThumb;
          setLiveThumbnailForStream(matchedVideo.id, thumbnailUrl);
        }

        const resolvedResult: ResolvedShareLinkResult = {
          ok: true,
          video: matchedVideo,
          startSeconds,
          thumbnailUrl,
        };

        const hasExactSnapshot =
          data.hasSnapshot === true ||
          Boolean(thumbnailUrl && thumbnailUrl.includes('/api/live-thumbnails/s/'));
        if (!matchedVideo.isLive || hasExactSnapshot || (data.stored === true && Boolean(thumbnailUrl))) {
          return resolvedResult;
        }
        if (!fallbackResult || (!fallbackResult.thumbnailUrl && Boolean(thumbnailUrl))) {
          fallbackResult = resolvedResult;
        }
        continue;
      }
      markEdgeProxyFailed(origin);
    } catch {
      markEdgeProxyFailed(origin);
    }
  }

  return fallbackResult ?? { ok: false, reason: 'invalid' };
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand copy below (useful inside sandboxed iframes)
    }
  }

  if (typeof document === 'undefined') return false;

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
