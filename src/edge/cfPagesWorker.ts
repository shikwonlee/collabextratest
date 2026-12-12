import { INITIAL_LIVE_STREAMS, INITIAL_VIDEOS } from '../data/mediaCatalog';
import { DEFAULT_FIREBASE_CONFIG } from '../lib/firebase';
import { containsBlockedProfanity } from '../utils/profanityFilter';
import type {
  ChatRole,
  LiveChatMessage,
  LiveChatModerator,
  LiveChatProfile,
  LiveChatReplyRef,
} from '../types/liveChat';
import { AppView, VideoItem } from '../types/media';
import { buildPageMetadata, renderMetaTagsHtml } from '../utils/seoMetadata';

interface CfAssetsBinding {
  fetch: (request: Request | string) => Promise<Response>;
}

interface WorkerEnv {
  ASSETS: CfAssetsBinding;
  SHARE_LINK_SECRET?: string;
  EDGE_PROXY_URL?: string;
  VITE_EDGE_PROXY_URL?: string;
  EDGE_PROXY_FALLBACK_URL?: string;
  VITE_EDGE_PROXY_FALLBACK_URL?: string;
  EDGE_PROXY_FALLBACK?: string;
  VITE_EDGE_PROXY_FALLBACK?: string;
  EDGE_PROXY_URL_2?: string;
  VITE_EDGE_PROXY_URL_2?: string;
  EDGE_PROXY_URL_3?: string;
  VITE_EDGE_PROXY_URL_3?: string;
  EDGE_PROXY_CAM1_URL?: string;
  VITE_EDGE_PROXY_CAM1_URL?: string;
  EDGE_PROXY_CAM2_URL?: string;
  VITE_EDGE_PROXY_CAM2_URL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_GROUP_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  LIVE_CHAT_ADMIN_CODE?: string;
  FIREBASE_DATABASE_URL?: string;
  VITE_FIREBASE_DATABASE_URL?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_WEB_API_KEY?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_API_KEY?: string;
  STREAM_HLS_2_CHANNEL?: string;
}

const DEFAULT_SHARE_KEY_SEED = 'collabextra:share:default-key:v1';
const FALLBACK_SHARE_PEPPER = 'cx-share-fallback-v1-9c4f2b8a';

function findCatalogVideo(id: string): VideoItem | null {
  return (
    INITIAL_VIDEOS.find((v) => v.id === id) ??
    INITIAL_LIVE_STREAMS.find((s) => s.id === id) ??
    null
  );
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

async function hmacSha256(keyBytes: Uint8Array, dataBytes: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(keyBytes).buffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new Uint8Array(dataBytes).buffer);
  return new Uint8Array(sig);
}

async function fetchWithCfTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function resolveFallbackC1Token(
  s: string,
  auth: string
): Promise<{ video: VideoItem; startSeconds?: number } | null> {
  if (!s.startsWith('c1.') || !/^c1\.[A-Za-z0-9_-]{16,180}$/.test(s)) return null;
  try {
    const expectedAuth = toBase64Url(
      await sha256Bytes(`${FALLBACK_SHARE_PEPPER}|${s}`)
    ).slice(0, 24);
    if (expectedAuth !== auth) return null;

    const raw = fromBase64Url(s.slice(3));
    if (raw.length < 12) return null;
    const nonce = raw.subarray(0, 8);
    const masked = raw.subarray(8);
    const pepperBytes = new TextEncoder().encode(FALLBACK_SHARE_PEPPER);
    const combined = new Uint8Array(pepperBytes.length + nonce.length);
    combined.set(pepperBytes, 0);
    combined.set(nonce, pepperBytes.length);
    const keystream = await sha256Bytes(combined);

    const plainBytes = new Uint8Array(masked.length);
    for (let i = 0; i < masked.length; i += 1) {
      plainBytes[i] = masked[i] ^ keystream[i % keystream.length];
    }
    const parts = new TextDecoder().decode(plainBytes).split('|');
    if (parts.length !== 4) return null;

    const [videoId, pageCode, tsStr] = parts;
    const video = findCatalogVideo(videoId);
    if (!video || pageCode !== (video.isLive ? 'l' : 'v')) return null;

    const ts = tsStr === '0' ? 0 : Number.parseInt(tsStr, 10);
    return {
      video,
      startSeconds: !video.isLive && Number.isSafeInteger(ts) && ts > 0 ? ts : undefined,
    };
  } catch {
    return null;
  }
}

async function resolveServerTokenLocally(
  s: string,
  auth: string,
  secretSeed: string,
  siteOrigin?: string
): Promise<{ video: VideoItem; startSeconds?: number; thumbnailUrl?: string } | null> {
  if (!/^[A-Za-z0-9_-]{16,180}$/.test(s) || !/^[A-Za-z0-9_-]{16,64}$/.test(auth)) {
    return null;
  }
  try {
    const secretBuf = await sha256Bytes(secretSeed);
    const expectedAuth = toBase64Url(
      await hmacSha256(secretBuf, new TextEncoder().encode(`collabextra:share:v1|${s}`))
    ).slice(0, 24);
    if (expectedAuth !== auth) return null;

    const raw = fromBase64Url(s);
    if (raw.length < 15 || raw[0] !== 0x01) return null;
    const nonce = raw.subarray(1, 11);
    const masked = raw.subarray(11);

    const out = new Uint8Array(masked.length);
    let offset = 0;
    let counter = 0;
    while (offset < masked.length) {
      const msg = new Uint8Array(nonce.length + 1);
      msg.set(nonce, 0);
      msg[nonce.length] = counter & 0xff;
      const block = await hmacSha256(secretBuf, msg);
      const chunkLen = Math.min(block.length, masked.length - offset);
      for (let i = 0; i < chunkLen; i += 1) {
        out[offset + i] = masked[offset + i] ^ block[i];
      }
      offset += chunkLen;
      counter += 1;
    }

    const parts = new TextDecoder().decode(out).split('|');
    if (parts.length !== 4 && parts.length !== 5) return null;
    const [videoId, pageCode, tsStr, , rawThumbId] = parts;
    const video = findCatalogVideo(videoId);
    if (!video || pageCode !== (video.isLive ? 'l' : 'v')) return null;

    const ts = tsStr === '0' ? 0 : Number.parseInt(tsStr, 10);
    const thumbnailUrl =
      video.isLive &&
      siteOrigin &&
      typeof rawThumbId === 'string' &&
      /^[a-f0-9]{12,32}$/.test(rawThumbId)
        ? `${siteOrigin}/api/live-thumbnails/s/${rawThumbId}.jpg`
        : undefined;
    return {
      video,
      startSeconds: !video.isLive && Number.isSafeInteger(ts) && ts > 0 ? ts : undefined,
      thumbnailUrl,
    };
  } catch {
    return null;
  }
}

declare const __BUILD_EDGE_PROXY_URL__: string | undefined;
declare const __BUILD_EDGE_PROXY_URLS__: string | undefined;

function getWorkerEdgeProxyBases(env: WorkerEnv): string[] {
  const buildProxy =
    typeof __BUILD_EDGE_PROXY_URL__ === 'string' ? __BUILD_EDGE_PROXY_URL__ : '';
  const buildProxies =
    typeof __BUILD_EDGE_PROXY_URLS__ === 'string' ? __BUILD_EDGE_PROXY_URLS__ : '';

  const rawSources = [
    env.EDGE_PROXY_URL,
    env.VITE_EDGE_PROXY_URL,
    env.EDGE_PROXY_FALLBACK_URL,
    env.VITE_EDGE_PROXY_FALLBACK_URL,
    env.EDGE_PROXY_FALLBACK,
    env.VITE_EDGE_PROXY_FALLBACK,
    env.EDGE_PROXY_URL_2,
    env.VITE_EDGE_PROXY_URL_2,
    env.EDGE_PROXY_URL_3,
    env.VITE_EDGE_PROXY_URL_3,
    env.EDGE_PROXY_CAM1_URL,
    env.VITE_EDGE_PROXY_CAM1_URL,
    env.EDGE_PROXY_CAM2_URL,
    env.VITE_EDGE_PROXY_CAM2_URL,
    buildProxy,
    buildProxies,
  ];

  const bases: string[] = [];
  const seen = new Set<string>();
  for (const src of rawSources) {
    if (!src) continue;
    for (const part of src.split(/[\s,;]+/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        const cleanPath = parsed.pathname.replace(/\/+$/, '');
        const normalized = `${parsed.origin}${cleanPath}`;
        if (!seen.has(normalized)) {
          seen.add(normalized);
          bases.push(normalized);
        }
      } catch {
        // Ignore invalid URL entry
      }
    }
  }
  return bases;
}

async function resolveViaEdgeProxy(
  s: string,
  auth: string,
  env: WorkerEnv,
  siteOrigin: string
): Promise<{ video: VideoItem; startSeconds?: number; thumbnailUrl?: string } | null> {
  const bases = getWorkerEdgeProxyBases(env);
  let fallback: { video: VideoItem; startSeconds?: number; thumbnailUrl?: string } | null = null;

  for (const base of bases) {
    try {
      const res = await fetch(
        `${base}/api/share-links/resolve?s=${encodeURIComponent(s)}&auth=${encodeURIComponent(auth)}`,
        { method: 'GET', signal: AbortSignal.timeout(2500) }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        ok?: unknown;
        videoId?: unknown;
        timestampSeconds?: unknown;
        thumbnailUrl?: unknown;
        thumbnailId?: unknown;
        hasSnapshot?: unknown;
        stored?: unknown;
      };
      if (data.ok === true && typeof data.videoId === 'string') {
        const video = findCatalogVideo(data.videoId);
        if (!video) return null;
        const ts =
          typeof data.timestampSeconds === 'number' && Number.isFinite(data.timestampSeconds)
            ? Math.floor(data.timestampSeconds)
            : undefined;
        const rawThumb =
          video.isLive && typeof data.thumbnailUrl === 'string' && data.thumbnailUrl.trim()
            ? data.thumbnailUrl.trim()
            : '';
        const snapId =
          video.isLive &&
          typeof data.thumbnailId === 'string' &&
          /^[a-f0-9]{12,32}$/.test(data.thumbnailId)
            ? data.thumbnailId
            : '';
        const thumbnailUrl = rawThumb
          ? rawThumb.startsWith('/')
            ? `${siteOrigin}${rawThumb}`
            : rawThumb
          : snapId
            ? `${siteOrigin}/api/live-thumbnails/s/${snapId}.jpg`
            : undefined;
        const result = { video, startSeconds: ts && ts > 0 ? ts : undefined, thumbnailUrl };
        const hasExactSnapshot =
          data.hasSnapshot === true ||
          Boolean(thumbnailUrl && thumbnailUrl.includes('/api/live-thumbnails/s/') && data.hasSnapshot !== false);
        if (!video.isLive || hasExactSnapshot || (data.stored === true && Boolean(thumbnailUrl))) {
          return result;
        }
        if (!fallback || (!fallback.thumbnailUrl && Boolean(thumbnailUrl))) {
          fallback = result;
        }
      }
    } catch {
      // Try next edge proxy
    }
  }
  return fallback;
}

async function fetchEdgeLiveThumbnails(
  env: WorkerEnv,
  siteOrigin: string
): Promise<Record<string, string>> {
  const bases = getWorkerEdgeProxyBases(env);
  if (bases.length === 0) return {};

  const out: Record<string, string> = {};
  const newestUpdatedAt: Record<string, number> = {};

  const settled = await Promise.allSettled(
    bases.map(async (base) => {
      const res = await fetch(`${base}/api/live-thumbnails`, {
        method: 'GET',
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) return null;
      return (await res.json()) as {
        thumbnails?: Record<string, { url?: unknown; updatedAt?: unknown } | string>;
      };
    })
  );

  for (const item of settled) {
    if (item.status !== 'fulfilled' || !item.value?.thumbnails) continue;
    for (const [streamId, entry] of Object.entries(item.value.thumbnails)) {
      const rawUrl =
        typeof entry === 'string'
          ? entry
          : entry && typeof entry === 'object' && typeof entry.url === 'string'
            ? entry.url
            : '';
      if (!rawUrl) continue;
      const updatedAt =
        entry && typeof entry === 'object' && typeof entry.updatedAt === 'number'
          ? entry.updatedAt
          : 0;
      if (!out[streamId] || updatedAt > (newestUpdatedAt[streamId] ?? -1)) {
        out[streamId] = rawUrl.startsWith('/') ? `${siteOrigin}${rawUrl}` : rawUrl;
        newestUpdatedAt[streamId] = updatedAt;
      }
    }
  }
  return out;
}

async function proxyShareOrThumbApi(
  request: Request,
  url: URL,
  env: WorkerEnv
): Promise<Response | null> {
  const isShareApi =
    url.pathname === '/api/share-links' || url.pathname === '/api/share-links/resolve';
  const isLiveThumbApi =
    url.pathname === '/api/live-thumbnails' || url.pathname.startsWith('/api/live-thumbnails/');
  const isLiveChatApi = url.pathname.startsWith('/api/live-chat');
  const isViewersApi =
    url.pathname === '/api/viewers' || url.pathname === '/api/viewers/heartbeat';

  if (!isShareApi && !isLiveThumbApi && !isLiveChatApi && !isViewersApi) {
    return null;
  }

  // Always handle live chat natively in Cloudflare Worker + Firebase RTDB so it never splits across external stream proxies
  if (isLiveChatApi) {
    return null;
  }

  const bases = getWorkerEdgeProxyBases(env);
  if (bases.length === 0) {
    return null;
  }

  const method = request.method.toUpperCase();
  const bodyBuf =
    method !== 'GET' && method !== 'HEAD' ? await request.arrayBuffer() : undefined;

  for (const base of bases) {
    try {
      const targetUrl = `${base}${url.pathname}${url.search}`;
      const headers = new Headers();
      const reqContentType = request.headers.get('content-type');
      if (reqContentType) headers.set('content-type', reqContentType);
      const reqOrigin = request.headers.get('origin');
      if (reqOrigin) headers.set('origin', reqOrigin);
      const reqAuth = request.headers.get('authorization');
      if (reqAuth) headers.set('authorization', reqAuth);

      const upstreamRes = await fetch(targetUrl, {
        method,
        headers,
        body: bodyBuf,
        signal: AbortSignal.timeout(7000),
      });

      if (
        upstreamRes.status >= 500 ||
        ((isLiveChatApi || isLiveThumbApi || isShareApi) && upstreamRes.status === 404)
      ) {
        continue;
      }

      const respHeaders = new Headers(upstreamRes.headers);
      respHeaders.delete('content-encoding');
      respHeaders.delete('content-length');
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: respHeaders,
      });
    } catch {
      // Try next edge proxy
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cloudflare Worker Native Live Chat, Telegram & Viewer Counter Handlers
// ---------------------------------------------------------------------------

const cfMessagesByStream = new Map<string, LiveChatMessage[]>();
let cfModerators: LiveChatModerator[] = [];
const cfViewers = new Map<string, { streamId: string; lastSeen: number }>();
const cfRateLimit = new Map<string, number>();

function getValidWorkerStreamIds(): Set<string> {
  return new Set(INITIAL_LIVE_STREAMS.filter((s) => Boolean(s.isLive)).map((s) => s.id));
}

function sanitizeCfName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function sanitizeCfText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\r?\n+/g, ' ')
    .trim()
    .slice(0, 300);
}

function escapeTelegramHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

async function constantTimeSha256Equal(a: string, b: string): Promise<boolean> {
  const ha = await sha256Bytes(a);
  const hb = await sha256Bytes(b);
  if (ha.length !== hb.length) return false;
  let diff = 0;
  for (let i = 0; i < ha.length; i += 1) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0;
}

async function getCfAdminSigningKey(env: WorkerEnv): Promise<Uint8Array> {
  const adminCode = (env.LIVE_CHAT_ADMIN_CODE || '').trim();
  const shareSecret = (env.SHARE_LINK_SECRET || '').trim();
  return sha256Bytes(`collabextra:cf-admin:v1|${adminCode}|${shareSecret}`);
}

async function signCfAdminToken(displayName: string, env: WorkerEnv): Promise<string> {
  const exp = Date.now() + 4 * 60 * 60 * 1000;
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ role: 'admin', name: displayName, exp }))
  );
  const key = await getCfAdminSigningKey(env);
  const sig = toBase64Url(await hmacSha256(key, new TextEncoder().encode(payload)));
  return `${payload}.${sig}`;
}

async function verifyCfAdminToken(
  authHeader: string | null,
  env: WorkerEnv
): Promise<{ valid: boolean; displayName: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { valid: false, displayName: '' };
  }
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return { valid: false, displayName: '' };
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const key = await getCfAdminSigningKey(env);
  const expectedSig = toBase64Url(await hmacSha256(key, new TextEncoder().encode(payload)));
  if (!(await constantTimeSha256Equal(sig, expectedSig))) {
    return { valid: false, displayName: '' };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
      role?: string;
      name?: string;
      exp?: number;
    };
    if (parsed.role !== 'admin' || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return { valid: false, displayName: '' };
    }
    return { valid: true, displayName: sanitizeCfName(parsed.name) || 'Admin' };
  } catch {
    return { valid: false, displayName: '' };
  }
}

function getCfFirebaseDatabaseUrl(env: WorkerEnv): string {
  return (
    env.FIREBASE_DATABASE_URL ||
    env.VITE_FIREBASE_DATABASE_URL ||
    DEFAULT_FIREBASE_CONFIG.databaseURL
  )
    .trim()
    .replace(/\/+$/, '');
}

function toCfRtdbKey(rawKey: string): string {
  return encodeURIComponent(rawKey).replace(/\./g, '%2E');
}

function isPersonalCfModViewerId(viewerId: unknown): viewerId is string {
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

function compareCfChatMessages(a: LiveChatMessage, b: LiveChatMessage): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function parseRtdbMessageRecord(
  msgKey: string,
  streamId: string,
  m: Partial<LiveChatMessage> | null | undefined
): LiveChatMessage | null {
  if (!m || typeof m.text !== 'string' || typeof m.senderName !== 'string') {
    return null;
  }
  const replyTo =
    m.replyTo && typeof m.replyTo === 'object' && m.replyTo.messageId
      ? {
          messageId: String(m.replyTo.messageId),
          senderName: String(m.replyTo.senderName || 'User'),
          text: String(m.replyTo.text || ''),
        }
      : undefined;
  return {
    id: typeof m.id === 'string' && m.id ? m.id : msgKey,
    streamId: typeof m.streamId === 'string' && m.streamId ? m.streamId : streamId,
    viewerId: typeof m.viewerId === 'string' ? m.viewerId : 'anon',
    senderName: m.senderName,
    role: (m.role as ChatRole) || 'viewer',
    text: m.text,
    ...(typeof m.telegramMessageId === 'number' ? { telegramMessageId: m.telegramMessageId } : {}),
    ...(replyTo ? { replyTo } : {}),
    createdAt: typeof m.createdAt === 'number' ? m.createdAt : 0,
  };
}

const CF_MAX_MESSAGES_PER_STREAM = 60;

async function fetchCfMessages(streamId: string, env: WorkerEnv): Promise<LiveChatMessage[]> {
  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (dbUrl) {
    try {
      const encodedStream = encodeURIComponent(streamId);
      const [deletedRes, res] = await Promise.all([
        fetch(`${dbUrl}/live_chats/${encodedStream}/deleted.json`, {
          signal: AbortSignal.timeout(3500),
        }).catch(() => null),
        fetch(`${dbUrl}/live_chats/${encodedStream}/messages.json`, {
          signal: AbortSignal.timeout(3500),
        }),
      ]);
      const deletedSet = new Set<string>();
      if (deletedRes && deletedRes.ok) {
        const rawDel = (await deletedRes.json()) as Record<string, unknown> | null;
        if (rawDel && typeof rawDel === 'object') {
          for (const [delKey, val] of Object.entries(rawDel)) {
            if (val) deletedSet.add(decodeURIComponent(delKey));
          }
        }
      }
      if (res.ok) {
        const raw = (await res.json()) as Record<string, Partial<LiveChatMessage>> | null;
        const out: LiveChatMessage[] = [];
        if (raw && typeof raw === 'object') {
          for (const [msgKey, entry] of Object.entries(raw)) {
            const parsed = parseRtdbMessageRecord(msgKey, streamId, entry);
            if (parsed && !deletedSet.has(parsed.id) && !deletedSet.has(msgKey)) {
              out.push(parsed);
            }
          }
          out.sort(compareCfChatMessages);
          if (out.length > CF_MAX_MESSAGES_PER_STREAM) {
            const pruned = out.splice(0, out.length - CF_MAX_MESSAGES_PER_STREAM);
            for (const old of pruned) {
              void fetch(
                `${dbUrl}/live_chats/${encodedStream}/messages/${toCfRtdbKey(old.id)}.json`,
                { method: 'DELETE', signal: AbortSignal.timeout(3000) }
              ).catch(() => {});
            }
          }
        }
        cfMessagesByStream.set(streamId, out);
        return out;
      }
    } catch {
      // Fall back to isolate cache
    }
  }
  return [...(cfMessagesByStream.get(streamId) || [])]
    .sort(compareCfChatMessages)
    .slice(-CF_MAX_MESSAGES_PER_STREAM);
}

async function persistCfMessage(msg: LiveChatMessage, env: WorkerEnv): Promise<void> {
  const arr = cfMessagesByStream.get(msg.streamId) || [];
  const lastOther = [...arr].reverse().find((m) => m.id !== msg.id) || null;
  const prevMsgId = lastOther ? lastOther.id : '';
  const lastTs = arr.length > 0 ? arr[arr.length - 1].createdAt : 0;
  if (msg.createdAt <= lastTs) {
    msg.createdAt = lastTs + 1;
  }
  if (!arr.some((m) => m.id === msg.id)) {
    arr.push(msg);
  }
  arr.sort(compareCfChatMessages);
  const prunedIds: string[] = [];
  while (arr.length > CF_MAX_MESSAGES_PER_STREAM) {
    const removed = arr.shift();
    if (removed?.id) prunedIds.push(removed.id);
  }
  cfMessagesByStream.set(msg.streamId, arr);

  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (!dbUrl) return;

  const encodedStream = encodeURIComponent(msg.streamId);
  const record: Record<string, unknown> = {
    id: msg.id,
    streamId: msg.streamId,
    viewerId: msg.viewerId,
    senderName: msg.senderName,
    role: msg.role,
    text: msg.text,
    createdAt: msg.createdAt,
  };
  if (msg.telegramMessageId !== undefined) {
    record.telegramMessageId = msg.telegramMessageId;
  }
  if (msg.replyTo) {
    record.replyTo = {
      messageId: msg.replyTo.messageId,
      senderName: msg.replyTo.senderName,
      text: msg.replyTo.text,
    };
  }

  const msgUrl = `${dbUrl}/live_chats/${encodedStream}/messages/${toCfRtdbKey(msg.id)}.json`;
  const metaUrl = `${dbUrl}/live_chats/${encodedStream}/meta.json`;
  const putMessage = async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(msgUrl, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(record),
          signal: AbortSignal.timeout(3500),
        });
        if (res.ok) return;
      } catch {
        // Retry once on transient RTDB error
      }
    }
  };

  await Promise.all([
    putMessage().then(() =>
      fetch(metaUrl, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          seq: msg.createdAt,
          lastId: msg.id,
          prevId: prevMsgId,
          last: record,
        }),
        signal: AbortSignal.timeout(3500),
      }).catch(() => {})
    ),
    ...prunedIds.map((oldId) =>
      fetch(
        `${dbUrl}/live_chats/${encodedStream}/messages/${toCfRtdbKey(oldId)}.json`,
        {
          method: 'DELETE',
          signal: AbortSignal.timeout(3000),
        }
      ).catch(() => {})
    ),
  ]);
}

async function deleteCfMessageStore(
  streamId: string,
  messageId: string,
  env: WorkerEnv
): Promise<LiveChatMessage | null> {
  const arr = cfMessagesByStream.get(streamId) || [];
  const idx = arr.findIndex((m) => m.id === messageId);
  let target = idx !== -1 ? arr[idx] : null;
  if (idx !== -1) {
    arr.splice(idx, 1);
  }

  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (dbUrl) {
    try {
      const encodedStream = encodeURIComponent(streamId);
      const safeKey = toCfRtdbKey(messageId);
      const docUrl = `${dbUrl}/live_chats/${encodedStream}/messages/${safeKey}.json`;
      const tombstoneUrl = `${dbUrl}/live_chats/${encodedStream}/deleted/${safeKey}.json`;
      const metaUrl = `${dbUrl}/live_chats/${encodedStream}/meta.json`;
      if (!target) {
        const getRes = await fetch(docUrl, { signal: AbortSignal.timeout(2500) });
        if (getRes.ok) {
          const entry = (await getRes.json()) as Partial<LiveChatMessage> | null;
          target = parseRtdbMessageRecord(messageId, streamId, entry);
        }
      }
      const delNow = Date.now();
      await Promise.all([
        fetch(tombstoneUrl, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: 'true',
          signal: AbortSignal.timeout(3000),
        }),
        fetch(docUrl, { method: 'DELETE', signal: AbortSignal.timeout(3000) }),
        fetch(metaUrl, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            seq: delNow,
            delAt: delNow,
            delId: messageId,
          }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => {}),
      ]);
    } catch {
      // Ignore RTDB delete failure
    }
  }
  return target;
}

async function fetchCfModerators(env: WorkerEnv): Promise<LiveChatModerator[]> {
  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (dbUrl) {
    try {
      const res = await fetch(`${dbUrl}/live_chat_moderators.json`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const raw = (await res.json()) as Record<string, Partial<LiveChatModerator>> | null;
        const out: LiveChatModerator[] = [];
        if (raw && typeof raw === 'object') {
          for (const [docKey, d] of Object.entries(raw)) {
            if (!d || typeof d.name !== 'string') continue;
            out.push({
              key: typeof d.key === 'string' && d.key ? d.key : decodeURIComponent(docKey),
              name: d.name,
              ...(typeof d.viewerId === 'string' && d.viewerId ? { viewerId: d.viewerId } : {}),
              addedAt: typeof d.addedAt === 'number' ? d.addedAt : Date.now(),
              addedBy: typeof d.addedBy === 'string' ? d.addedBy : 'Admin',
            });
          }
        }
        cfModerators = out;
        return out;
      }
    } catch {
      // Fall back to isolate list
    }
  }
  return cfModerators;
}

async function upsertCfModerator(mod: LiveChatModerator, env: WorkerEnv): Promise<void> {
  const existingIdx = cfModerators.findIndex((m) => m.key === mod.key);
  if (existingIdx >= 0) cfModerators[existingIdx] = mod;
  else cfModerators.push(mod);

  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (!dbUrl) return;
  try {
    const record: Record<string, unknown> = {
      key: mod.key,
      name: mod.name,
      addedAt: mod.addedAt,
      addedBy: mod.addedBy,
    };
    if (mod.viewerId) record.viewerId = mod.viewerId;
    await fetch(`${dbUrl}/live_chat_moderators/${toCfRtdbKey(mod.key)}.json`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(record),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Ignore RTDB error
  }
}

async function deleteCfModerator(key: string, env: WorkerEnv): Promise<void> {
  cfModerators = cfModerators.filter((m) => m.key !== key);
  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (!dbUrl) return;
  try {
    await fetch(`${dbUrl}/live_chat_moderators/${toCfRtdbKey(key)}.json`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Ignore RTDB error
  }
}

const cfProfilesByViewerId = new Map<string, LiveChatProfile>();

function parseCfRequestCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    try {
      const k = decodeURIComponent(part.slice(0, eq).trim());
      const v = decodeURIComponent(part.slice(eq + 1).trim());
      if (k && v) out[k] = v;
    } catch {
      // Ignore malformed cookie
    }
  }
  return out;
}

function buildCfProfileHeaders(requestUrl: URL, profile: LiveChatProfile): Headers {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  const isHttps = requestUrl.protocol === 'https:';
  const serialized = encodeURIComponent(JSON.stringify(profile));
  const encodedVid = encodeURIComponent(profile.viewerId);
  const attrs = isHttps
    ? 'Path=/; Max-Age=31536000; SameSite=None; Secure'
    : 'Path=/; Max-Age=31536000; SameSite=Lax';
  headers.append('set-cookie', `collabextra_live_chat_profile=${serialized}; ${attrs}`);
  headers.append('set-cookie', `collabextra_live_viewer_id=${encodedVid}; ${attrs}`);
  if (isHttps) {
    headers.append(
      'set-cookie',
      `collabextra_live_chat_profile_p=${serialized}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`
    );
    headers.append(
      'set-cookie',
      `collabextra_live_viewer_id_p=${encodedVid}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`
    );
  }
  return headers;
}

async function fetchCfProfile(viewerId: string, env: WorkerEnv): Promise<LiveChatProfile | null> {
  const cached = cfProfilesByViewerId.get(viewerId);
  if (cached) return cached;
  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (!dbUrl) return null;
  try {
    const res = await fetch(`${dbUrl}/live_chat_profiles/${toCfRtdbKey(viewerId)}.json`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as Partial<LiveChatProfile> | null;
    const cleanName = sanitizeCfName(raw?.name);
    if (!cleanName) return null;
    const profile: LiveChatProfile = {
      viewerId,
      name: cleanName,
      locked: true,
      savedAt: typeof raw?.savedAt === 'number' ? raw.savedAt : Date.now(),
    };
    cfProfilesByViewerId.set(viewerId, profile);
    return profile;
  } catch {
    return null;
  }
}

async function saveCfProfile(profile: LiveChatProfile, env: WorkerEnv): Promise<void> {
  cfProfilesByViewerId.set(profile.viewerId, profile);
  const dbUrl = getCfFirebaseDatabaseUrl(env);
  if (!dbUrl) return;
  try {
    await fetch(`${dbUrl}/live_chat_profiles/${toCfRtdbKey(profile.viewerId)}.json`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(profile),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Ignore RTDB write failure
  }
}

let cfMigratedTelegramGroupId: string | null = null;

function resolveCfTelegramGroupId(env: WorkerEnv): string {
  return cfMigratedTelegramGroupId || (env.TELEGRAM_GROUP_ID || '').trim();
}

async function sendTelegramGroupMessage(
  msg: LiveChatMessage,
  env: WorkerEnv,
  replyToTelegramMessageId?: number
): Promise<number | undefined> {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  let groupId = resolveCfTelegramGroupId(env);
  if (!token || !groupId) return undefined;

  const streamTitle =
    INITIAL_LIVE_STREAMS.find((s) => s.id === msg.streamId)?.title || 'Live Stream';
  const badge = msg.role === 'admin' ? ' [ADMIN]' : msg.role === 'moderator' ? ' [MOD]' : '';
  const replyLine = msg.replyTo
    ? `<i>Replying to ${escapeTelegramHtml(msg.replyTo.senderName)}: "${escapeTelegramHtml(msg.replyTo.text.slice(0, 60))}"</i>\n`
    : '';
  const bodyText =
    `<b>[${escapeTelegramHtml(streamTitle)}] ${escapeTelegramHtml(msg.senderName)}${badge}</b>\n` +
    replyLine +
    escapeTelegramHtml(msg.text);

  const sendOnce = async (
    targetChatId: string,
    replyMsgId?: number
  ): Promise<{
    ok?: boolean;
    result?: { message_id?: number };
    parameters?: { migrate_to_chat_id?: number | string };
  } | null> => {
    try {
      const payload: Record<string, unknown> = {
        chat_id: targetChatId,
        text: bodyText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      };
      if (typeof replyMsgId === 'number' && replyMsgId > 0) {
        payload.reply_to_message_id = replyMsgId;
      }
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(4500),
      });
      return (await res.json().catch(() => null)) as {
        ok?: boolean;
        result?: { message_id?: number };
        parameters?: { migrate_to_chat_id?: number | string };
      } | null;
    } catch {
      return null;
    }
  };

  let data = await sendOnce(groupId, replyToTelegramMessageId);
  if (data && !data.ok && data.parameters?.migrate_to_chat_id !== undefined) {
    cfMigratedTelegramGroupId = String(data.parameters.migrate_to_chat_id);
    groupId = cfMigratedTelegramGroupId;
    data = await sendOnce(groupId, replyToTelegramMessageId);
  }
  if (data && !data.ok && typeof replyToTelegramMessageId === 'number') {
    data = await sendOnce(groupId, undefined);
  }
  return data?.ok ? data.result?.message_id : undefined;
}

async function deleteTelegramGroupMessage(telegramMessageId: number | undefined, env: WorkerEnv): Promise<void> {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  const groupId = resolveCfTelegramGroupId(env);
  if (!token || !groupId || !telegramMessageId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: groupId, message_id: telegramMessageId }),
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    // Ignore Telegram delete error
  }
}

function computeCfViewerCounts(): Record<string, number> {
  const now = Date.now();
  const counts: Record<string, number> = {};
  for (const id of getValidWorkerStreamIds()) {
    counts[id] = 0;
  }
  for (const [vid, info] of cfViewers.entries()) {
    if (now - info.lastSeen > 120_000) {
      cfViewers.delete(vid);
    } else if (counts[info.streamId] !== undefined) {
      counts[info.streamId] += 1;
    }
  }
  return counts;
}

interface CfDynamicHlsCacheEntry {
  masterText: string;
  fetchedAtMs: number;
  refreshAtMs: number;
  isOffline: boolean;
  isEventPlayback: boolean;
  livestreamId: number | null;
  isStillLive: boolean;
  liveCheckAtMs: number;
  liveCheckPromise: Promise<boolean> | null;
  refreshPromise: Promise<{
    ok: boolean;
    offline: boolean;
    status: number;
    masterText: string;
    isEventPlayback: boolean;
  }> | null;
}

const cfDynamicHlsCache = new Map<string, CfDynamicHlsCacheEntry>();
const CF_STREAM_SESSION_TTL_MS = 10 * 60_000;
const CF_STREAM_KEY_FALLBACK = 'collabextra:cf-stream:v1:7a9e3b2c';

function parseCfJwtTokenExpMs(urlStr: string): number {
  try {
    const parsed = new URL(urlStr);
    const tok = parsed.searchParams.get('token') || '';
    const parts = tok.split('.');
    if (parts.length >= 2) {
      const payloadText = new TextDecoder().decode(fromBase64Url(parts[1]));
      const payload = JSON.parse(payloadText) as { exp?: unknown };
      if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 1_000_000_000) {
        return payload.exp * 1000;
      }
    }
  } catch {
    // Ignore malformed token
  }
  return Date.now() + 5 * 60_000;
}

function absolutizeCfMasterPlaylist(
  manifestText: string,
  masterBaseUrl: string,
  options?: { stripEndList?: boolean }
): string {
  const stripEndList = Boolean(options?.stripEndList);
  const resolveUri = (rawUri: string) => {
    if (rawUri.startsWith('https://') || rawUri.startsWith('http://')) return rawUri;
    try {
      return new URL(rawUri, masterBaseUrl).toString();
    } catch {
      return rawUri;
    }
  };
  const out: string[] = [];
  for (const line of manifestText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }
    if (trimmed.startsWith('#')) {
      if (stripEndList && trimmed === '#EXT-X-ENDLIST') {
        continue;
      }
      if (!trimmed.includes('URI="')) {
        out.push(line);
        continue;
      }
      out.push(line.replace(/URI="([^"]+)"/g, (_m, rawUri: string) => `URI="${resolveUri(rawUri)}"`));
      continue;
    }
    out.push(resolveUri(trimmed));
  }
  return out.join('\n');
}

async function signCfStreamToken(
  sid: string,
  kind: 'hls' | 'dash',
  resourceKey: string,
  exp: number,
  env: WorkerEnv
): Promise<string> {
  const secretSeed =
    (env.SHARE_LINK_SECRET || '').trim() || `${CF_STREAM_KEY_FALLBACK}:${DEFAULT_SHARE_KEY_SEED}`;
  const keyBytes = await sha256Bytes(secretSeed);
  const sigBytes = await hmacSha256(
    keyBytes,
    new TextEncoder().encode(`${sid}|${kind}|${resourceKey}|${exp}`)
  );
  return toBase64Url(sigBytes).slice(0, 22);
}

function assertCfInternalPlayerRequest(request: Request, siteUrl: URL, allowNativeMediaPlayer = false): boolean {
  const secMode = (request.headers.get('sec-fetch-mode') || '').toLowerCase();
  const secDest = (request.headers.get('sec-fetch-dest') || '').toLowerCase();
  const secSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  const accept = (request.headers.get('accept') || '').toLowerCase();
  const ua = (request.headers.get('user-agent') || '').toLowerCase();
  const originHeader = request.headers.get('origin') || '';
  const referer = request.headers.get('referer') || '';

  if (secMode === 'navigate' || secDest === 'document' || secSite === 'none') {
    return false;
  }
  if (accept.includes('text/html') || accept.includes('application/xhtml+xml')) {
    return false;
  }
  if (secSite === 'same-origin') {
    return true;
  }
  const siteHost = siteUrl.hostname.toLowerCase();
  const isAllowedOriginOrReferer = (raw: string) => {
    if (!raw) return false;
    try {
      const parsed = new URL(raw);
      const h = parsed.hostname.toLowerCase();
      return (
        h === siteHost ||
        h === 'collabextra.dpdns.org' ||
        h.endsWith('.collabextra.dpdns.org') ||
        h.endsWith('.pages.dev') ||
        h.endsWith('.workers.dev') ||
        h.endsWith('.vercel.app') ||
        h.endsWith('.netlify.app') ||
        h.endsWith('.github.io') ||
        h.endsWith('.ai.studio') ||
        h.endsWith('.run.app') ||
        h.endsWith('.hf.space') ||
        h.endsWith('.onrender.com') ||
        h === 'localhost' ||
        h === '127.0.0.1'
      );
    } catch {
      return false;
    }
  };
  if (isAllowedOriginOrReferer(originHeader) || isAllowedOriginOrReferer(referer)) {
    return true;
  }
  if (secSite === 'cross-site') {
    return false;
  }
  if (
    allowNativeMediaPlayer &&
    !secSite &&
    !referer &&
    (ua.includes('applecoremedia/') || secDest === 'video' || secDest === 'audio')
  ) {
    return true;
  }
  return false;
}

function extractCfKickChannelIdFromThumbnail(rawUrl: unknown): number | null {
  if (typeof rawUrl !== 'string') return null;
  const m = rawUrl.match(/\/channels\/(\d+)\//i);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractCfKickVodId(html: string, livestreamId: number | null): string {
  if (!html) return '';
  if (livestreamId !== null) {
    for (const tok of [`\\"id\\":${livestreamId}`, `"id":${livestreamId}`]) {
      const idx = html.indexOf(tok);
      if (idx >= 0) {
        const m = html.slice(idx, idx + 6000).match(/\\?"vod_id\\?":\s*\\?"([0-9a-f-]{20,64})\\?"/i);
        if (m?.[1]) return m[1];
      }
    }
    const webQueryIdx = html.indexOf('getChannelLivestream');
    if (webQueryIdx >= 0) {
      const querySlice = html.slice(webQueryIdx, webQueryIdx + 2000);
      const webIdMatch = querySlice.match(
        /\\?"livestream\\?"\s*:\s*\{[\s\S]{0,600}?\\?"id\\?"\s*:\s*\\?"([0-9a-f-]{20,64})\\?"/i
      );
      if (webIdMatch?.[1]) return webIdMatch[1];
    }
  }
  let searchPos = 0;
  for (let i = 0; i < 6; i += 1) {
    const idx = html.indexOf('vod_id', searchPos);
    if (idx < 0) break;
    const m = html.slice(idx, idx + 120).match(/^vod_id\\?":\s*\\?"([0-9a-f-]{20,64})\\?"/i);
    if (m?.[1]) return m[1];
    searchPos = idx + 6;
  }
  return '';
}

function extractCfStreamKickMasterFromHtml(html: string): string {
  if (!html) return '';
  let searchPos = 0;
  for (let i = 0; i < 12; i += 1) {
    const idx = html.indexOf('stream.kick.com', searchPos);
    if (idx < 0) break;
    const start = Math.max(0, idx - 16);
    const slice = html.slice(start, idx + 512);
    const m = slice.match(
      /https?:\\?\/\\?\/stream\.kick\.com\/[^"'\s<>\\]+?\/media\/hls\/master\.m3u8(?:\?[^"'\s<>\\]*)?/i
    );
    if (m?.[0]) {
      return m[0].replace(/\\\//g, '/');
    }
    searchPos = idx + 15;
  }
  return '';
}

async function fetchCfKickWebLivestreamMeta(
  slug: string
): Promise<{ vodId: string; channelId: number | null }> {
  try {
    const res = await fetchWithCfTimeout(
      `https://web.kick.com/api/v1/channels/${encodeURIComponent(slug)}/livestream`,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      },
      5000
    );
    if (!res.ok) return { vodId: '', channelId: null };
    const parsed = (await res.json().catch(() => null)) as {
      data?: {
        livestream?: {
          id?: unknown;
          thumbnail?: { src?: unknown } | null;
        } | null;
      } | null;
    } | null;
    const ls = parsed?.data?.livestream;
    const vodId =
      ls && typeof ls.id === 'string' && /^[0-9a-f-]{20,64}$/i.test(ls.id) ? ls.id : '';
    const channelId = extractCfKickChannelIdFromThumbnail(ls?.thumbnail?.src);
    return { vodId, channelId };
  } catch {
    return { vodId: '', channelId: null };
  }
}

async function fetchCfKickRecordingUrlFromWebApi(
  channelId: number,
  vodId: string
): Promise<string> {
  try {
    const res = await fetchWithCfTimeout(
      `https://web.kick.com/api/v1/channels/${channelId}/videos/${encodeURIComponent(vodId)}`,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      },
      5000
    );
    if (!res.ok) return '';
    const parsed = (await res.json().catch(() => null)) as {
      data?: { recording_url?: unknown } | null;
    } | null;
    const recUrl =
      parsed?.data && typeof parsed.data.recording_url === 'string'
        ? parsed.data.recording_url.trim()
        : '';
    return /^https:\/\/stream\.kick\.com\/[^"'\s<>]+\/media\/hls\/master\.m3u8/i.test(recUrl)
      ? recUrl
      : '';
  } catch {
    return '';
  }
}

async function fetchCfKickLiveVodIdFromVideosApi(
  slug: string,
  livestreamId: number | null
): Promise<string> {
  try {
    const res = await fetchWithCfTimeout(
      `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/videos`,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      },
      5000
    );
    if (!res.ok) return '';
    const raw = (await res.json().catch(() => null)) as
      | Array<{
          id?: unknown;
          is_live?: unknown;
          video?: { uuid?: unknown; live_stream_id?: unknown } | null;
        }>
      | { data?: Array<{ id?: unknown; is_live?: unknown; video?: { uuid?: unknown; live_stream_id?: unknown } | null }> }
      | null;
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
    if (list.length === 0) return '';

    if (livestreamId !== null) {
      const exact = list.find(
        (item) =>
          item &&
          (item.id === livestreamId || item.video?.live_stream_id === livestreamId) &&
          typeof item.video?.uuid === 'string' &&
          /^[0-9a-f-]{20,64}$/i.test(item.video.uuid)
      );
      if (exact?.video?.uuid && typeof exact.video.uuid === 'string') {
        return exact.video.uuid;
      }
    }

    const liveEntry = list.find(
      (item) =>
        item &&
        item.is_live === true &&
        typeof item.video?.uuid === 'string' &&
        /^[0-9a-f-]{20,64}$/i.test(item.video.uuid)
    );
    if (liveEntry?.video?.uuid && typeof liveEntry.video.uuid === 'string') {
      return liveEntry.video.uuid;
    }
  } catch {
    // Fall back to channel HTML lookup below
  }
  return '';
}

async function resolveCfKickEventMaster(
  slug: string,
  livestreamId: number | null,
  channelId: number | null
): Promise<string | null> {
  try {
    const webMeta = await fetchCfKickWebLivestreamMeta(slug);
    const resolvedChannelId = channelId ?? webMeta.channelId;

    const tryCandidateVodId = async (vodId: string): Promise<string | null> => {
      let masterUrl = '';
      if (resolvedChannelId !== null) {
        masterUrl = await fetchCfKickRecordingUrlFromWebApi(resolvedChannelId, vodId);
      }
      if (!masterUrl) {
        const vodRes = await fetchWithCfTimeout(
          `https://kick.com/${encodeURIComponent(slug)}/videos/${encodeURIComponent(vodId)}`,
          {
            method: 'GET',
            headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' },
          },
          6000
        );
        if (vodRes.ok) {
          const vodHtml = await vodRes.text();
          masterUrl = extractCfStreamKickMasterFromHtml(vodHtml);
        }
      }
      if (!masterUrl) return null;

      const mRes = await fetchWithCfTimeout(
        masterUrl,
        {
          method: 'GET',
          headers: {
            Origin: 'https://kick.com',
            Referer: 'https://kick.com/',
            'User-Agent': 'Mozilla/5.0',
          },
        },
        6000
      );
      if (!mRes.ok) return null;
      const mText = await mRes.text();
      if (!mText.includes('#EXTM3U') || !mText.includes('#EXT-X-STREAM-INF')) return null;

      const firstChildRel = mText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#'));
      if (!firstChildRel) return null;
      const firstChildUrl = new URL(firstChildRel, mRes.url || masterUrl).toString();
      const cRes = await fetchWithCfTimeout(
        firstChildUrl,
        {
          method: 'GET',
          headers: {
            Origin: 'https://kick.com',
            Referer: 'https://kick.com/',
            'User-Agent': 'Mozilla/5.0',
          },
        },
        5500
      );
      if (!cRes.ok) return null;
      const cText = await cRes.text();
      if (!cText.includes('#EXTM3U') || !cText.includes('#EXTINF')) return null;

      return absolutizeCfMasterPlaylist(mText, mRes.url || masterUrl);
    };

    const triedVodIds = new Set<string>();
    if (webMeta.vodId) {
      triedVodIds.add(webMeta.vodId);
      const hit = await tryCandidateVodId(webMeta.vodId);
      if (hit) return hit;
    }

    const chRes = await fetchWithCfTimeout(
      `https://kick.com/${encodeURIComponent(slug)}`,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' },
      },
      6000
    );
    if (chRes.ok) {
      const chHtml = await chRes.text();
      const htmlVodId = extractCfKickVodId(chHtml, livestreamId);
      if (htmlVodId && !triedVodIds.has(htmlVodId)) {
        triedVodIds.add(htmlVodId);
        const hit = await tryCandidateVodId(htmlVodId);
        if (hit) return hit;
      }
    }

    const apiVodId = await fetchCfKickLiveVodIdFromVideosApi(slug, livestreamId);
    if (apiVodId && !triedVodIds.has(apiVodId)) {
      triedVodIds.add(apiVodId);
      const hit = await tryCandidateVodId(apiVodId);
      if (hit) return hit;
    }

    return null;
  } catch {
    return null;
  }
}

async function fetchCfKickChannelLiveState(slug: string): Promise<{
  ok: boolean;
  offline: boolean;
  status: number;
  playbackUrl: string;
  livestreamId: number | null;
  channelId: number | null;
}> {
  const endpoints = [
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/livestream`,
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`,
    `https://kick.com/api/v1/channels/${encodeURIComponent(slug)}`,
  ];
  let lastStatus = 502;

  for (const endpoint of endpoints) {
    try {
      const res = await fetchWithCfTimeout(
        endpoint,
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Accept: 'application/json',
          },
        },
        6500
      );
      if (!res.ok) {
        lastStatus = res.status || 502;
        continue;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json') && !ct.includes('text/plain')) {
        lastStatus = 502;
        continue;
      }
      const json = (await res.json()) as {
        id?: unknown;
        data?: {
          id?: unknown;
          channel_id?: unknown;
          playback_url?: unknown;
          thumbnail?: { src?: unknown } | null;
        } | null;
        playback_url?: unknown;
        livestream?: {
          id?: unknown;
          channel_id?: unknown;
          is_live?: unknown;
          playback_url?: unknown;
          thumbnail?: { src?: unknown } | null;
        } | null;
        slug?: unknown;
        error?: unknown;
      };
      if (!json || typeof json !== 'object') continue;
      if ('error' in json && !('slug' in json) && !('data' in json)) {
        lastStatus = 403;
        continue;
      }

      if ('data' in json) {
        const candidate =
          json.data && typeof json.data.playback_url === 'string'
            ? json.data.playback_url.trim()
            : '';
        const livestreamId =
          json.data && typeof json.data.id === 'number' && Number.isFinite(json.data.id)
            ? json.data.id
            : null;
        const channelId =
          json.data && typeof json.data.channel_id === 'number' && Number.isFinite(json.data.channel_id)
            ? json.data.channel_id
            : extractCfKickChannelIdFromThumbnail(json.data?.thumbnail?.src);
        if (!json.data || !/^https?:\/\//i.test(candidate)) {
          return { ok: false, offline: true, status: 404, playbackUrl: '', livestreamId: null, channelId: null };
        }
        return { ok: true, offline: false, status: 200, playbackUrl: candidate, livestreamId, channelId };
      }

      const hasLive =
        json.livestream !== null &&
        json.livestream !== undefined &&
        json.livestream.is_live !== false;
      const candidate = typeof json.playback_url === 'string' ? json.playback_url.trim() : '';
      const livestreamId =
        json.livestream &&
        typeof json.livestream.id === 'number' &&
        Number.isFinite(json.livestream.id)
          ? json.livestream.id
          : null;
      const channelId =
        typeof json.id === 'number' && Number.isFinite(json.id)
          ? json.id
          : json.livestream &&
              typeof json.livestream.channel_id === 'number' &&
              Number.isFinite(json.livestream.channel_id)
            ? json.livestream.channel_id
            : extractCfKickChannelIdFromThumbnail(json.livestream?.thumbnail?.src);
      if (!hasLive || !/^https?:\/\//i.test(candidate)) {
        return { ok: false, offline: true, status: 404, playbackUrl: '', livestreamId: null, channelId: null };
      }
      return { ok: true, offline: false, status: 200, playbackUrl: candidate, livestreamId, channelId };
    } catch {
      lastStatus = 502;
    }
  }

  return { ok: false, offline: false, status: lastStatus || 502, playbackUrl: '', livestreamId: null, channelId: null };
}

async function isCfKickChannelStillLive(sourceKey: string, env: WorkerEnv): Promise<boolean> {
  const slug =
    sourceKey === 'hls2'
      ? (env.STREAM_HLS_2_CHANNEL || 'see-nothing').trim().replace(/^@/, '')
      : '';
  if (!slug) return false;

  const cacheKey = `${sourceKey}:${slug}`;
  const entry = cfDynamicHlsCache.get(cacheKey);
  if (!entry) return true;

  const now = Date.now();
  if (now - entry.liveCheckAtMs < 30_000) {
    return entry.isStillLive;
  }
  if (entry.liveCheckPromise) {
    return entry.liveCheckPromise;
  }

  entry.liveCheckPromise = (async () => {
    try {
      const chRes = await fetchCfKickChannelLiveState(slug);
      const tNow = Date.now();
      entry.liveCheckAtMs = tNow;
      if (chRes.ok) {
        entry.isStillLive = true;
        entry.isOffline = false;
      } else if (chRes.offline) {
        entry.isStillLive = false;
        entry.isOffline = true;
        entry.masterText = '';
        entry.refreshAtMs = tNow + 10_000;
      }
      return entry.isStillLive;
    } finally {
      entry.liveCheckPromise = null;
    }
  })();

  return entry.liveCheckPromise;
}

async function resolveCfDynamicHls(
  sourceKey: string,
  env: WorkerEnv,
  forceRefresh = false
): Promise<{
  ok: boolean;
  offline: boolean;
  status: number;
  masterText: string;
  isEventPlayback: boolean;
}> {
  const slug =
    sourceKey === 'hls2'
      ? (env.STREAM_HLS_2_CHANNEL || 'see-nothing').trim().replace(/^@/, '')
      : '';
  if (!slug) {
    return { ok: false, offline: true, status: 404, masterText: '', isEventPlayback: false };
  }

  const cacheKey = `${sourceKey}:${slug}`;
  let entry = cfDynamicHlsCache.get(cacheKey);
  if (!entry) {
    entry = {
      masterText: '',
      fetchedAtMs: 0,
      refreshAtMs: 0,
      isOffline: false,
      isEventPlayback: false,
      livestreamId: null,
      isStillLive: false,
      liveCheckAtMs: 0,
      liveCheckPromise: null,
      refreshPromise: null,
    };
    cfDynamicHlsCache.set(cacheKey, entry);
  }

  const now = Date.now();
  if (!forceRefresh && entry.masterText && now < entry.refreshAtMs) {
    return {
      ok: true,
      offline: false,
      status: 200,
      masterText: entry.masterText,
      isEventPlayback: entry.isEventPlayback,
    };
  }
  if (!forceRefresh && entry.isOffline && now - entry.fetchedAtMs < 10_000) {
    return { ok: false, offline: true, status: 404, masterText: '', isEventPlayback: false };
  }
  if (entry.refreshPromise) {
    return entry.refreshPromise;
  }

  entry.refreshPromise = (async () => {
    try {
      const chRes = await fetchCfKickChannelLiveState(slug);
      const tNow = Date.now();
      if (chRes.offline) {
        entry!.masterText = '';
        entry!.fetchedAtMs = tNow;
        entry!.refreshAtMs = tNow + 10_000;
        entry!.isOffline = true;
        entry!.isStillLive = false;
        entry!.isEventPlayback = false;
        entry!.livestreamId = null;
        return { ok: false, offline: true, status: 404, masterText: '', isEventPlayback: false };
      }

      if (!chRes.ok || !chRes.playbackUrl) {
        entry!.fetchedAtMs = tNow;
        entry!.isOffline = false;
        return {
          ok: false,
          offline: false,
          status: chRes.status || 502,
          masterText: '',
          isEventPlayback: false,
        };
      }

      if (
        !forceRefresh &&
        entry!.isEventPlayback &&
        entry!.masterText &&
        entry!.livestreamId !== null &&
        entry!.livestreamId === chRes.livestreamId
      ) {
        entry!.fetchedAtMs = tNow;
        entry!.liveCheckAtMs = tNow;
        entry!.isOffline = false;
        entry!.isStillLive = true;
        entry!.refreshAtMs = tNow + 60_000;
        return {
          ok: true,
          offline: false,
          status: 200,
          masterText: entry!.masterText,
          isEventPlayback: true,
        };
      }

      const eventMaster = await resolveCfKickEventMaster(slug, chRes.livestreamId, chRes.channelId);
      if (eventMaster) {
        const completedAt = Date.now();
        entry!.masterText = eventMaster;
        entry!.fetchedAtMs = completedAt;
        entry!.liveCheckAtMs = completedAt;
        entry!.isOffline = false;
        entry!.isStillLive = true;
        entry!.isEventPlayback = true;
        entry!.livestreamId = chRes.livestreamId;
        entry!.refreshAtMs = completedAt + 60_000;
        return {
          ok: true,
          offline: false,
          status: 200,
          masterText: eventMaster,
          isEventPlayback: true,
        };
      }

      try {
        const mRes = await fetchWithCfTimeout(
          chRes.playbackUrl,
          {
            method: 'GET',
            headers: {
              Origin: 'https://player.kick.com',
              Referer: 'https://player.kick.com/',
              'User-Agent': 'Mozilla/5.0',
            },
          },
          7500
        );
        if (!mRes.ok) {
          return {
            ok: false,
            offline: false,
            status: mRes.status || 502,
            masterText: '',
            isEventPlayback: false,
          };
        }
        const rawMaster = await mRes.text();
        if (!rawMaster.includes('#EXTM3U')) {
          return { ok: false, offline: false, status: 502, masterText: '', isEventPlayback: false };
        }

        const normalizedMaster = absolutizeCfMasterPlaylist(rawMaster, mRes.url || chRes.playbackUrl);
        const tokenExpMs = parseCfJwtTokenExpMs(chRes.playbackUrl);
        const completedAt = Date.now();

        entry!.masterText = normalizedMaster;
        entry!.fetchedAtMs = completedAt;
        entry!.liveCheckAtMs = completedAt;
        entry!.isOffline = false;
        entry!.isStillLive = true;
        entry!.isEventPlayback = false;
        entry!.livestreamId = chRes.livestreamId;
        entry!.refreshAtMs = Math.min(
          completedAt + 25_000,
          Math.max(completedAt + 15_000, tokenExpMs - 90_000)
        );

        return {
          ok: true,
          offline: false,
          status: 200,
          masterText: normalizedMaster,
          isEventPlayback: false,
        };
      } catch {
        return { ok: false, offline: false, status: 502, masterText: '', isEventPlayback: false };
      }
    } catch {
      return { ok: false, offline: false, status: 502, masterText: '', isEventPlayback: false };
    } finally {
      entry!.refreshPromise = null;
    }
  })();

  return entry.refreshPromise;
}

async function rewriteCfMasterWithStatelessChildProxy(
  normalizedMaster: string,
  sid: string,
  isEventPlayback: boolean,
  env: WorkerEnv
): Promise<string> {
  const childExp = Date.now() + 2 * 60 * 60_000;
  const evFlag = isEventPlayback ? '1' : '0';
  const lines = normalizedMaster.split(/\r?\n/);
  const output: string[] = [];
  let variantIdx = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      output.push(line);
      continue;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      const encodedU = toBase64Url(new TextEncoder().encode(trimmed));
      const idx = variantIdx++;
      const resKey = `p/${idx}|${evFlag}|${encodedU}`;
      const sig = await signCfStreamToken(sid, 'hls', resKey, childExp, env);
      output.push(
        `/api/s/hls/${sid}/p/${idx}.m3u8?u=${encodeURIComponent(encodedU)}&ev=${evFlag}&exp=${childExp}&sig=${sig}`
      );
    } else {
      output.push(line);
    }
  }
  return output.join('\n');
}

function isAllowedCfKickHlsChildUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    return h === 'stream.kick.com' || h.endsWith('.live-video.net') || h.endsWith('.kick.com');
  } catch {
    return false;
  }
}

async function handleCloudflareLiveApi(
  request: Request,
  url: URL,
  env: WorkerEnv
): Promise<Response | null> {
  const validStreamIds = getValidWorkerStreamIds();
  const method = request.method.toUpperCase();

  if (url.pathname === '/api/stream-session' && method === 'POST') {
    if (!assertCfInternalPlayerRequest(request, url)) {
      return jsonResp({ error: 'Forbidden' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      url?: unknown;
      kind?: unknown;
    };
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const hlsMatch = rawUrl.match(/^\/api\/edge-fetch\/(hls2)\/master\.m3u8(?:\?.*)?$/);
    if (!hlsMatch) {
      return jsonResp({ error: 'Invalid stream URL' }, 400);
    }

    const sourceKey = hlsMatch[1];
    const forceRefresh = Boolean((body as { resync?: unknown }).resync);
    const resolved = await resolveCfDynamicHls(sourceKey, env, forceRefresh);
    if (!resolved.ok) {
      return jsonResp(
        { error: resolved.offline ? 'Stream is currently offline' : 'Stream upstream error' },
        resolved.offline ? 404 : 502
      );
    }

    const randHex = toBase64Url(crypto.getRandomValues(new Uint8Array(6))).replace(/[-_]/g, 'a').slice(0, 12);
    const sid = `${sourceKey}_${randHex}`;
    const exp = Date.now() + CF_STREAM_SESSION_TTL_MS;
    const sig = await signCfStreamToken(sid, 'hls', 'master.m3u8', exp, env);
    return jsonResp({
      sid,
      expiresAt: exp,
      manifestUrl: `/api/s/hls/${sid}/master.m3u8?exp=${exp}&sig=${sig}`,
      ...(resolved.isEventPlayback && resolved.masterText
        ? { directMasterManifest: resolved.masterText, isEventPlayback: true }
        : {}),
    });
  }

  const hlsMasterMatch = url.pathname.match(/^\/api\/s\/hls\/(hls2_[A-Za-z0-9]+)\/master\.m3u8$/);
  if (hlsMasterMatch && (method === 'GET' || method === 'HEAD')) {
    if (!assertCfInternalPlayerRequest(request, url, true)) {
      return jsonResp({ error: 'Direct link access is disabled' }, 403);
    }
    const sid = hlsMasterMatch[1];
    const exp = Number(url.searchParams.get('exp') || '0');
    const sig = (url.searchParams.get('sig') || '').trim();
    const expectedSig = await signCfStreamToken(sid, 'hls', 'master.m3u8', exp, env);
    if (!sig || !(await constantTimeSha256Equal(sig, expectedSig))) {
      return jsonResp({ error: 'Invalid stream signature' }, 403);
    }
    if (!Number.isFinite(exp) || Date.now() > exp) {
      return new Response(JSON.stringify({ error: 'Playlist link expired' }), {
        status: 403,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-stream-reauth': '1',
          'access-control-expose-headers': 'X-Stream-Reauth',
        },
      });
    }

    const forceRefresh = url.searchParams.get('refresh') === '1';
    const resolved = await resolveCfDynamicHls('hls2', env, forceRefresh);
    if (!resolved.ok) {
      return new Response(null, {
        status: resolved.offline ? 404 : resolved.status || 502,
        headers: { 'cache-control': 'no-store' },
      });
    }

    const bodyText =
      method === 'HEAD'
        ? null
        : resolved.isEventPlayback
          ? resolved.masterText
          : await rewriteCfMasterWithStatelessChildProxy(
              resolved.masterText,
              sid,
              resolved.isEventPlayback,
              env
            );

    return new Response(bodyText, {
      status: 200,
      headers: {
        'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'cache-control': 'no-store, no-cache, must-revalidate',
      },
    });
  }

  const hlsChildMatch = url.pathname.match(
    /^\/api\/s\/hls\/(hls2_[A-Za-z0-9]+)\/p\/(\d+)\.m3u8$/
  );
  if (hlsChildMatch && (method === 'GET' || method === 'HEAD')) {
    if (!assertCfInternalPlayerRequest(request, url, true)) {
      return jsonResp({ error: 'Direct link access is disabled' }, 403);
    }
    const sid = hlsChildMatch[1];
    const idx = hlsChildMatch[2];
    const encodedU = (url.searchParams.get('u') || '').trim();
    const evFlag = url.searchParams.get('ev') === '1' ? '1' : '0';
    const exp = Number(url.searchParams.get('exp') || '0');
    const sig = (url.searchParams.get('sig') || '').trim();
    const resKey = `p/${idx}|${evFlag}|${encodedU}`;
    const expectedSig = await signCfStreamToken(sid, 'hls', resKey, exp, env);
    if (!encodedU || !sig || !(await constantTimeSha256Equal(sig, expectedSig))) {
      return jsonResp({ error: 'Invalid playlist signature' }, 403);
    }
    if (!Number.isFinite(exp) || Date.now() > exp) {
      return new Response(JSON.stringify({ error: 'Playlist link expired' }), {
        status: 403,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-stream-reauth': '1',
          'access-control-expose-headers': 'X-Stream-Reauth',
        },
      });
    }

    let upstreamChildUrl = '';
    try {
      upstreamChildUrl = new TextDecoder().decode(fromBase64Url(encodedU));
    } catch {
      return jsonResp({ error: 'Invalid playlist reference' }, 400);
    }
    if (!isAllowedCfKickHlsChildUrl(upstreamChildUrl)) {
      return jsonResp({ error: 'Forbidden upstream playlist' }, 403);
    }

    const isEventUrl = evFlag === '1' || upstreamChildUrl.includes('stream.kick.com');
    const kickOrigin = isEventUrl ? 'https://kick.com' : 'https://player.kick.com';
    try {
      const cRes = await fetchWithCfTimeout(
        upstreamChildUrl,
        {
          method: 'GET',
          headers: {
            Origin: kickOrigin,
            Referer: `${kickOrigin}/`,
            'User-Agent': 'Mozilla/5.0',
          },
        },
        8500
      );
      if (!cRes.ok) {
        const hdrs: Record<string, string> = { 'cache-control': 'no-store' };
        if (cRes.status === 401 || cRes.status === 403 || cRes.status === 410) {
          hdrs['x-stream-reauth'] = '1';
          hdrs['access-control-expose-headers'] = 'X-Stream-Reauth';
        }
        return new Response(null, { status: cRes.status || 502, headers: hdrs });
      }
      const rawChild = await cRes.text();
      const stripEndList = isEventUrl && (await isCfKickChannelStillLive('hls2', env));
      const normalizedChild = absolutizeCfMasterPlaylist(
        rawChild,
        cRes.url || upstreamChildUrl,
        { stripEndList }
      );
      return new Response(method === 'HEAD' ? null : normalizedChild, {
        status: 200,
        headers: {
          'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'cache-control': 'no-store, no-cache, must-revalidate',
        },
      });
    } catch {
      return jsonResp({ error: 'Upstream playlist error' }, 502);
    }
  }

  if (url.pathname === '/api/viewers' && method === 'GET') {
    const dbUrl = getCfFirebaseDatabaseUrl(env);
    if (dbUrl) {
      try {
        const res = await fetch(`${dbUrl}/live_viewer_counts_v2.json`, {
          signal: AbortSignal.timeout(3000),
        });
        if (res.ok) {
          const raw = (await res.json()) as Record<string, { c?: unknown; t?: unknown }> | null;
          const now = Date.now();
          const counts: Record<string, number> = {};
          for (const id of validStreamIds) {
            counts[id] = 0;
          }
          if (raw && typeof raw === 'object') {
            for (const [sid, entry] of Object.entries(raw)) {
              if (!validStreamIds.has(sid) || !entry || typeof entry !== 'object') continue;
              const c = typeof entry.c === 'number' && entry.c >= 0 ? Math.floor(entry.c) : 0;
              const t = typeof entry.t === 'number' ? entry.t : 0;
              counts[sid] = t > 1_700_000_000_000 && t <= now + 15_000 && now - t <= 270_000 ? c : 0;
            }
          }
          return jsonResp({ counts });
        }
      } catch {
        // Fall through to worker memory
      }
    }
    return jsonResp({ counts: computeCfViewerCounts() });
  }

  if (url.pathname === '/api/viewers/heartbeat' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      streamId?: unknown;
      viewerId?: unknown;
    };
    const streamId = typeof body.streamId === 'string' ? body.streamId.trim() : '';
    const viewerId = typeof body.viewerId === 'string' ? body.viewerId.trim().slice(0, 80) : '';
    if (!validStreamIds.has(streamId) || !viewerId) {
      return jsonResp({ error: 'Invalid streamId or viewerId' }, 400);
    }
    cfViewers.set(viewerId, { streamId, lastSeen: Date.now() });
    const dbUrl = getCfFirebaseDatabaseUrl(env);
    if (dbUrl) {
      try {
        await fetch(
          `${dbUrl}/live_viewers_v2/${encodeURIComponent(streamId)}/${toCfRtdbKey(viewerId)}.json`,
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ '.sv': 'timestamp' }),
            signal: AbortSignal.timeout(3000),
          }
        );
        const countsRes = await fetch(`${dbUrl}/live_viewer_counts_v2.json`, {
          signal: AbortSignal.timeout(3000),
        });
        if (countsRes.ok) {
          const raw = (await countsRes.json()) as Record<string, { c?: unknown }> | null;
          const counts: Record<string, number> = {};
          for (const id of validStreamIds) counts[id] = 0;
          if (raw && typeof raw === 'object') {
            for (const [sid, entry] of Object.entries(raw)) {
              if (validStreamIds.has(sid) && entry && typeof entry.c === 'number' && entry.c >= 0) {
                counts[sid] = Math.floor(entry.c);
              }
            }
          }
          if ((counts[streamId] ?? 0) === 0) counts[streamId] = 1;
          return jsonResp({ counts });
        }
      } catch {
        // Fall through to worker memory
      }
    }
    return jsonResp({ counts: computeCfViewerCounts() });
  }

  if (url.pathname === '/api/live-chat/admin/verify' && method === 'POST') {
    const configuredCode = (env.LIVE_CHAT_ADMIN_CODE || '').trim();
    if (!configuredCode) {
      return jsonResp({ error: 'Admin code is not configured (set LIVE_CHAT_ADMIN_CODE).' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as {
      code?: unknown;
      displayName?: unknown;
    };
    const submitted = typeof body.code === 'string' ? body.code.trim() : '';
    if (!submitted || !(await constantTimeSha256Equal(submitted, configuredCode))) {
      return jsonResp({ error: 'Incorrect admin code.' }, 403);
    }
    const displayName = sanitizeCfName(body.displayName) || 'Admin';
    const adminToken = await signCfAdminToken(displayName, env);
    return jsonResp({ ok: true, adminToken, displayName });
  }

  if (url.pathname === '/api/live-chat/moderators' && method === 'GET') {
    const moderators = await fetchCfModerators(env);
    return jsonResp({ moderators });
  }

  if (url.pathname === '/api/live-chat/moderators' && method === 'POST') {
    const adminAuth = await verifyCfAdminToken(request.headers.get('authorization'), env);
    if (!adminAuth.valid) {
      return jsonResp({ error: 'Admin authorization required.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      name?: unknown;
      viewerId?: unknown;
    };
    const name = sanitizeCfName(body.name);
    if (!name) {
      return jsonResp({ error: 'Moderator name is required.' }, 400);
    }
    const viewerId = isPersonalCfModViewerId(body.viewerId)
      ? body.viewerId.trim().slice(0, 80)
      : undefined;
    const mod: LiveChatModerator = {
      key: name.toLowerCase(),
      name,
      ...(viewerId ? { viewerId } : {}),
      addedAt: Date.now(),
      addedBy: adminAuth.displayName,
    };
    await upsertCfModerator(mod, env);
    const moderators = await fetchCfModerators(env);
    return jsonResp({ ok: true, moderators }, 201);
  }

  if (url.pathname.startsWith('/api/live-chat/moderators/') && method === 'DELETE') {
    const adminAuth = await verifyCfAdminToken(request.headers.get('authorization'), env);
    if (!adminAuth.valid) {
      return jsonResp({ error: 'Admin authorization required.' }, 403);
    }
    const key = decodeURIComponent(url.pathname.slice('/api/live-chat/moderators/'.length))
      .trim()
      .toLowerCase();
    if (!key) {
      return jsonResp({ error: 'Moderator key required.' }, 400);
    }
    await deleteCfModerator(key, env);
    const moderators = await fetchCfModerators(env);
    return jsonResp({ ok: true, moderators });
  }

  if (url.pathname === '/api/live-chat/profile' && method === 'GET') {
    const cookies = parseCfRequestCookies(request.headers.get('cookie'));
    const cookieProfileRaw =
      cookies.collabextra_live_chat_profile || cookies.collabextra_live_chat_profile_p;
    let cookieProfile: LiveChatProfile | null = null;
    if (cookieProfileRaw) {
      try {
        const parsed = JSON.parse(cookieProfileRaw) as Partial<LiveChatProfile>;
        const cleanName = sanitizeCfName(parsed.name);
        const cleanId =
          typeof parsed.viewerId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(parsed.viewerId.trim())
            ? parsed.viewerId.trim()
            : '';
        if (cleanName && cleanId) {
          cookieProfile = {
            viewerId: cleanId,
            name: cleanName,
            locked: true,
            savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
          };
        }
      } catch {
        // Ignore malformed cookie profile
      }
    }

    const queryViewerId = (url.searchParams.get('viewerId') || '').trim();
    const validQueryVid = /^[a-zA-Z0-9_-]{8,80}$/.test(queryViewerId) ? queryViewerId : '';
    const cookieVid =
      cookies.collabextra_live_viewer_id || cookies.collabextra_live_viewer_id_p || '';
    const validCookieVid = /^[a-zA-Z0-9_-]{8,80}$/.test(cookieVid) ? cookieVid : '';

    const lookupId = cookieProfile?.viewerId || validCookieVid || validQueryVid;
    let found = lookupId ? await fetchCfProfile(lookupId, env) : null;
    if (!found && cookieProfile) {
      found = cookieProfile;
      await saveCfProfile(cookieProfile, env);
    }
    if (found) {
      return new Response(JSON.stringify({ profile: found }), {
        status: 200,
        headers: buildCfProfileHeaders(url, found),
      });
    }
    return jsonResp({ profile: null });
  }

  if (url.pathname === '/api/live-chat/profile' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      viewerId?: unknown;
      name?: unknown;
      savedAt?: unknown;
    };
    const rawViewerId = typeof body.viewerId === 'string' ? body.viewerId.trim() : '';
    const viewerId = /^[a-zA-Z0-9_-]{8,80}$/.test(rawViewerId) ? rawViewerId : '';
    const name = sanitizeCfName(body.name);
    if (!viewerId || !name) {
      return jsonResp({ error: 'Valid viewerId and display name are required.' }, 400);
    }
    if (containsBlockedProfanity(name)) {
      return jsonResp({ error: 'Display name contains blocked words.' }, 400);
    }

    const existing = await fetchCfProfile(viewerId, env);
    const profile: LiveChatProfile = existing || {
      viewerId,
      name,
      locked: true,
      savedAt: typeof body.savedAt === 'number' && Number.isFinite(body.savedAt) ? body.savedAt : Date.now(),
    };
    if (!existing) {
      await saveCfProfile(profile, env);
    }
    return new Response(JSON.stringify({ ok: true, profile }), {
      status: 200,
      headers: buildCfProfileHeaders(url, profile),
    });
  }

  if (url.pathname === '/api/live-chat/messages' && method === 'GET') {
    const streamId = (url.searchParams.get('streamId') || '').trim();
    if (!validStreamIds.has(streamId)) {
      return jsonResp({ error: 'Unknown live stream' }, 400);
    }
    const viewerId = (url.searchParams.get('viewerId') || '').trim();
    const viewerName = sanitizeCfName(url.searchParams.get('name') || '');
    const [messages, moderators] = await Promise.all([
      fetchCfMessages(streamId, env),
      fetchCfModerators(env),
    ]);
    const cleanViewerId = isPersonalCfModViewerId(viewerId) ? viewerId : '';
    const isMod = moderators.some(
      (m) =>
        (Boolean(cleanViewerId) && isPersonalCfModViewerId(m.viewerId) && m.viewerId === cleanViewerId) ||
        (Boolean(viewerName) && m.key === viewerName.toLowerCase())
    );
    return jsonResp({ messages, moderators, isMod });
  }

  if (url.pathname === '/api/live-chat/messages' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      streamId?: unknown;
      viewerId?: unknown;
      senderName?: unknown;
      text?: unknown;
      replyTo?: { id?: unknown; senderName?: unknown; text?: unknown };
    };
    const streamId = typeof body.streamId === 'string' ? body.streamId.trim() : '';
    if (!validStreamIds.has(streamId)) {
      return jsonResp({ error: 'Unknown live stream' }, 400);
    }
    const adminAuth = await verifyCfAdminToken(request.headers.get('authorization'), env);
    const viewerId =
      typeof body.viewerId === 'string' && body.viewerId.trim()
        ? body.viewerId.trim().slice(0, 80)
        : 'anon';
    const senderName = adminAuth.valid
      ? adminAuth.displayName
      : sanitizeCfName(body.senderName);
    const cleanText = sanitizeCfText(body.text);

    if (!senderName || !cleanText) {
      return jsonResp({ error: 'Name and message text are required.' }, 400);
    }
    if (!adminAuth.valid && containsBlockedProfanity(senderName)) {
      return jsonResp({ error: 'Display name contains blocked words.' }, 400);
    }
    if (containsBlockedProfanity(cleanText)) {
      return jsonResp({ error: 'Message blocked: inappropriate language is not allowed.' }, 400);
    }

    const now = Date.now();
    const prevAt = cfRateLimit.get(viewerId) || 0;
    if (!adminAuth.valid && now - prevAt < 1000) {
      return jsonResp({ error: 'Slow down a moment before sending again.' }, 429);
    }
    cfRateLimit.set(viewerId, now);

    const [moderators, existingMsgs] = await Promise.all([
      fetchCfModerators(env),
      fetchCfMessages(streamId, env),
    ]);
    const cleanModId = isPersonalCfModViewerId(viewerId) ? viewerId : '';
    const isMod = moderators.some(
      (m) =>
        (Boolean(cleanModId) && isPersonalCfModViewerId(m.viewerId) && m.viewerId === cleanModId) ||
        m.key === senderName.toLowerCase()
    );
    const role: ChatRole = adminAuth.valid ? 'admin' : isMod ? 'moderator' : 'viewer';

    let replyTo: LiveChatReplyRef | undefined;
    let replyToTelegramMessageId: number | undefined;
    const rawReplyId =
      body.replyTo && typeof (body.replyTo as { messageId?: unknown; id?: unknown }).messageId === 'string'
        ? (body.replyTo as { messageId: string }).messageId
        : body.replyTo && typeof body.replyTo.id === 'string'
          ? body.replyTo.id
          : '';
    if (body.replyTo && rawReplyId) {
      const rName = sanitizeCfName(body.replyTo.senderName);
      const rText = sanitizeCfText(body.replyTo.text).slice(0, 120);
      if (rName && rText) {
        replyTo = { messageId: rawReplyId.slice(0, 64), senderName: rName, text: rText };
      }
      const parentMsg = existingMsgs.find((m) => m.id === rawReplyId);
      if (typeof parentMsg?.telegramMessageId === 'number') {
        replyToTelegramMessageId = parentMsg.telegramMessageId;
      }
    }

    const lastTs = existingMsgs.length > 0 ? existingMsgs[existingMsgs.length - 1].createdAt : 0;
    const createdAt = now <= lastTs ? lastTs + 1 : now;

    const randomHex = toBase64Url(crypto.getRandomValues(new Uint8Array(6)));
    const message: LiveChatMessage = {
      id: `m_${createdAt.toString(36)}_${randomHex}`,
      streamId,
      viewerId: adminAuth.valid ? 'admin' : viewerId,
      senderName,
      role,
      text: cleanText,
      ...(replyTo ? { replyTo } : {}),
      createdAt,
    };

    const tgMsgId = await sendTelegramGroupMessage(message, env, replyToTelegramMessageId);
    if (tgMsgId) {
      message.telegramMessageId = tgMsgId;
    }
    await persistCfMessage(message, env);
    return jsonResp({ ok: true, message }, 201);
  }

  if (url.pathname.startsWith('/api/live-chat/messages/') && method === 'DELETE') {
    const streamId = (url.searchParams.get('streamId') || '').trim();
    const messageId = decodeURIComponent(
      url.pathname.slice('/api/live-chat/messages/'.length)
    ).trim();
    if (!validStreamIds.has(streamId) || !messageId) {
      return jsonResp({ error: 'Invalid streamId or messageId' }, 400);
    }
    const body = (await request.json().catch(() => ({}))) as {
      viewerId?: unknown;
      senderName?: unknown;
    };
    const adminAuth = await verifyCfAdminToken(request.headers.get('authorization'), env);
    const rawViewerId =
      typeof body.viewerId === 'string' && body.viewerId.trim()
        ? body.viewerId.trim()
        : (url.searchParams.get('viewerId') || '').trim();
    const viewerId = isPersonalCfModViewerId(rawViewerId) ? rawViewerId : '';
    const senderName = sanitizeCfName(
      typeof body.senderName === 'string' && body.senderName.trim()
        ? body.senderName
        : url.searchParams.get('senderName') || ''
    );
    const moderators = await fetchCfModerators(env);
    const isMod = moderators.some(
      (m) =>
        (Boolean(viewerId) && isPersonalCfModViewerId(m.viewerId) && m.viewerId === viewerId) ||
        (Boolean(senderName) && m.key === senderName.toLowerCase())
    );
    if (!adminAuth.valid && !isMod) {
      return jsonResp({ error: 'Only admin or moderators can delete messages.' }, 403);
    }

    const existingMsgs = await fetchCfMessages(streamId, env);
    const target = existingMsgs.find((m) => m.id === messageId);
    if (target && !adminAuth.valid && target.role === 'admin') {
      return jsonResp({ error: 'Moderators cannot delete admin messages.' }, 403);
    }

    const removed = await deleteCfMessageStore(streamId, messageId, env);
    if (removed?.telegramMessageId) {
      await deleteTelegramGroupMessage(removed.telegramMessageId, env);
    }
    return jsonResp({ ok: true });
  }

  if (url.pathname === '/api/live-chat/telegram-webhook' && method === 'POST') {
    const expectedSecret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (expectedSecret) {
      const provided = (request.headers.get('x-telegram-bot-api-secret-token') || '').trim();
      if (!provided || !(await constantTimeSha256Equal(provided, expectedSecret))) {
        return jsonResp({ error: 'Invalid webhook secret' }, 403);
      }
    }
    const update = (await request.json().catch(() => null)) as {
      message?: {
        message_id?: number;
        chat?: { id?: number | string };
        from?: { is_bot?: boolean; first_name?: string; username?: string };
        text?: string;
        reply_to_message?: { message_id?: number; text?: string };
      };
    } | null;

    const tgMsg = update?.message;
    const rawGroupId = (env.TELEGRAM_GROUP_ID || '').trim();
    const migratedId = cfMigratedTelegramGroupId;
    const incomingChatId = String(tgMsg?.chat?.id ?? '');
    const chatMatches =
      (!rawGroupId && !migratedId) ||
      (rawGroupId && incomingChatId === rawGroupId) ||
      (migratedId && incomingChatId === migratedId);

    if (tgMsg?.text && !tgMsg.from?.is_bot && chatMatches) {
      const cleanText = sanitizeCfText(tgMsg.text);
      const senderName = sanitizeCfName(tgMsg.from?.first_name || tgMsg.from?.username || 'Telegram') || 'Telegram';
      const liveStreams = INITIAL_LIVE_STREAMS.filter((s) => Boolean(s.isLive));
      let targetStreamId =
        liveStreams.find((s) => !s.isOffline)?.id || liveStreams[0]?.id || '';
      let replyTo: LiveChatReplyRef | undefined;

      if (typeof tgMsg.reply_to_message?.message_id === 'number') {
        const replyTgId = tgMsg.reply_to_message.message_id;
        for (const s of liveStreams) {
          const list = await fetchCfMessages(s.id, env);
          const matched = list.find((m) => m.telegramMessageId === replyTgId);
          if (matched) {
            targetStreamId = s.id;
            replyTo = {
              messageId: matched.id,
              senderName: matched.senderName,
              text: matched.text.slice(0, 90),
            };
            break;
          }
        }
      }

      if (cleanText && !containsBlockedProfanity(cleanText) && validStreamIds.has(targetStreamId)) {
        const now = Date.now();
        const chatMsg: LiveChatMessage = {
          id: `m_${now.toString(36)}_tg_${tgMsg.message_id || '0'}`,
          streamId: targetStreamId,
          viewerId: 'telegram-group',
          senderName: `${senderName} (TG)`,
          role: 'telegram',
          text: cleanText,
          ...(replyTo ? { replyTo } : {}),
          telegramMessageId: tgMsg.message_id,
          createdAt: now,
        };
        await persistCfMessage(chatMsg, env);
      }
    }
    return jsonResp({ ok: true });
  }

  return null;
}

function injectMetaTagsIntoHtml(html: string, tagsHtml: string): string {
  const block = `<!-- SEO_META_START -->\n    ${tagsHtml}\n    <!-- SEO_META_END -->`;
  if (/<!--\s*SEO_META_START\s*-->[\s\S]*?<!--\s*SEO_META_END\s*-->/.test(html)) {
    return html.replace(/<!--\s*SEO_META_START\s*-->[\s\S]*?<!--\s*SEO_META_END\s*-->/, block);
  }
  const stripped = html
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta[^>]+name=["']description["'][^>]*>/gi, '')
    .replace(/<meta[^>]+property=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta[^>]+name=["']twitter:[^"']+["'][^>]*>/gi, '')
    .replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '');
  return stripped.replace(/<\/head>/i, `  ${block}\n  </head>`);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname.startsWith('/api/')) {
      try {
        const proxied = await proxyShareOrThumbApi(request, url, env);
        if (proxied) {
          return proxied;
        }
        const cfHandled = await handleCloudflareLiveApi(request, url, env);
        if (cfHandled) {
          return cfHandled;
        }
        return env.ASSETS.fetch(request);
      } catch {
        return jsonResp({ error: 'Temporary gateway error' }, 502);
      }
    }

    if (
      (method !== 'GET' && method !== 'HEAD') ||
      (url.pathname !== '/index.html' && /\.[a-z0-9]{1,8}$/i.test(url.pathname))
    ) {
      return env.ASSETS.fetch(request);
    }

    // Fetch "/" (never "/index.html") because Cloudflare Pages pretty-URLs redirects "/index.html" -> "/" with 308
    let assetRes = await env.ASSETS.fetch(
      new Request(new URL('/', url.origin).toString(), { method: 'GET' })
    );
    if (assetRes.status >= 300 && assetRes.status < 400) {
      const loc = assetRes.headers.get('location');
      if (loc) {
        assetRes = await env.ASSETS.fetch(
          new Request(new URL(loc, url.origin).toString(), { method: 'GET' })
        );
      }
    }
    const contentType = assetRes.headers.get('content-type') || '';
    if (!assetRes.ok || !contentType.includes('text/html')) {
      return assetRes;
    }

    const s = (url.searchParams.get('s') || '').trim();
    const auth = (url.searchParams.get('auth') || '').trim();
    const rawId = (url.searchParams.get('id') || '').trim();
    const rawPage = (url.searchParams.get('page') || '').trim();

    let matchedVideo: VideoItem | null = null;
    let startSeconds: number | undefined;
    let shareThumbnailUrl: string | undefined;
    let page: AppView = 'welcome';

    if (s && auth) {
      const secretSeed = (env.SHARE_LINK_SECRET || '').trim() || DEFAULT_SHARE_KEY_SEED;
      let resolved: { video: VideoItem; startSeconds?: number; thumbnailUrl?: string } | null = null;
      if (s.startsWith('c1.')) {
        resolved = await resolveFallbackC1Token(s, auth);
      } else {
        resolved =
          (await resolveViaEdgeProxy(s, auth, env, url.origin)) ??
          (await resolveServerTokenLocally(s, auth, secretSeed, url.origin));
      }
      if (resolved) {
        matchedVideo = resolved.video;
        startSeconds = resolved.startSeconds;
        if (typeof resolved.thumbnailUrl === 'string' && resolved.thumbnailUrl.trim()) {
          shareThumbnailUrl = resolved.thumbnailUrl.trim();
        }
        page = 'watch';
      }
    } else if (rawId) {
      matchedVideo = findCatalogVideo(rawId);
      if (matchedVideo) {
        page = 'watch';
        const rawT = Number.parseInt(url.searchParams.get('t') || '0', 10);
        if (Number.isSafeInteger(rawT) && rawT > 0) {
          startSeconds = rawT;
        }
      }
    } else if (rawPage === 'home' || rawPage === 'video' || rawPage === 'live' || rawPage === 'welcome') {
      page = rawPage;
    }

    const needsLiveThumbnails =
      page === 'live' || Boolean(matchedVideo?.isLive && !shareThumbnailUrl);
    const liveThumbnails = needsLiveThumbnails
      ? await fetchEdgeLiveThumbnails(env, url.origin)
      : undefined;

    const meta = buildPageMetadata({
      page,
      video: matchedVideo,
      origin: url.origin,
      requestUrl: `${url.pathname}${url.search}`,
      startSeconds,
      liveThumbnails,
      shareThumbnailUrl,
    });
    const html = await assetRes.text();
    const injected = injectMetaTagsIntoHtml(html, renderMetaTagsHtml(meta));

    const headers = new Headers(assetRes.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', 'no-store, max-age=0');
    headers.delete('content-length');
    return new Response(method === 'HEAD' ? null : injected, {
      status: assetRes.status,
      headers,
    });
  },
};
