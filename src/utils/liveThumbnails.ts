import { INITIAL_LIVE_STREAMS } from '../data/mediaCatalog';
import {
  detectSameOriginNodeBackend,
  fetchWithTimeout,
  getOrderedEdgeProxyCandidates,
  markEdgeProxyFailed,
  markEdgeProxyHealthy,
} from './streamProtection';

const LIVE_STREAM_IDS = new Set(
  INITIAL_LIVE_STREAMS.filter((stream) => stream.isLive).map((stream) => stream.id)
);

const liveThumbnailMap = new Map<string, string>();
const listeners = new Set<(thumbnails: Record<string, string>) => void>();

function buildThumbnailRecord(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, url] of liveThumbnailMap.entries()) {
    out[id] = url;
  }
  return out;
}

function notifyListeners(): void {
  const snapshot = buildThumbnailRecord();
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function isValidLiveStreamId(streamId: string): boolean {
  return LIVE_STREAM_IDS.has(streamId);
}

export function getLiveThumbnailsSnapshot(): Record<string, string> {
  return buildThumbnailRecord();
}

export function subscribeLiveThumbnails(
  listener: (thumbnails: Record<string, string>) => void
): () => void {
  listeners.add(listener);
  listener(buildThumbnailRecord());
  return () => {
    listeners.delete(listener);
  };
}

export function setLiveThumbnailForStream(streamId: string, thumbnailUrl: string): void {
  if (!isValidLiveStreamId(streamId)) return;
  const trimmed = thumbnailUrl.trim();
  if (!trimmed) return;
  if (liveThumbnailMap.get(streamId) === trimmed) return;
  liveThumbnailMap.set(streamId, trimmed);
  notifyListeners();
}

export async function fetchServerLiveThumbnails(): Promise<Record<string, string>> {
  const hasSameOrigin = await detectSameOriginNodeBackend();
  const baseCandidates = getOrderedEdgeProxyCandidates(false);
  const candidates = hasSameOrigin
    ? ['', ...baseCandidates]
    : baseCandidates.length > 0
      ? baseCandidates
      : [''];
  const uniqueCandidates = Array.from(new Set(candidates));

  for (const origin of uniqueCandidates) {
    const endpoint = origin ? `${origin}/api/live-thumbnails` : '/api/live-thumbnails';
    try {
      const res = await fetchWithTimeout(
        endpoint,
        { method: 'GET', cache: 'no-store' },
        4000
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('application/json')) {
        markEdgeProxyFailed(origin);
        continue;
      }

      const data = (await res.json()) as {
        thumbnails?: Record<string, { url?: unknown } | string>;
      };

      if (data.thumbnails && typeof data.thumbnails === 'object') {
        let changed = false;
        for (const [streamId, entry] of Object.entries(data.thumbnails)) {
          if (!isValidLiveStreamId(streamId)) continue;
          const rawUrl =
            typeof entry === 'string'
              ? entry
              : entry && typeof entry === 'object' && typeof entry.url === 'string'
                ? entry.url
                : '';
          if (!rawUrl) continue;
          const resolvedUrl =
            origin && rawUrl.startsWith('/') ? `${origin}${rawUrl}` : rawUrl;
          if (!liveThumbnailMap.has(streamId) || origin === '') {
            if (liveThumbnailMap.get(streamId) !== resolvedUrl) {
              liveThumbnailMap.set(streamId, resolvedUrl);
              changed = true;
            }
          }
        }
        if (changed) {
          notifyListeners();
        }
        markEdgeProxyHealthy(origin);
        if (Object.keys(data.thumbnails).length > 0 && origin === '') {
          return buildThumbnailRecord();
        }
      }
    } catch {
      markEdgeProxyFailed(origin);
    }
  }

  return buildThumbnailRecord();
}
