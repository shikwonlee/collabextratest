import {
  getDvrChunk,
  loadDvrSessionSnapshot,
  putDvrChunk,
  saveDvrSessionSnapshot,
  subscribeDvrEvictions,
} from './liveDvrStore';
import {
  DynamicHlsPlaylistTracker,
  isHlsStreamUrl,
  isProtectedVirtualUrl,
  resolveProtectedHlsRequest,
  rewriteHlsManifest,
} from './streamProtection';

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
  rangeStart?: number;
  rangeEnd?: number;
}

interface HlsLoaderCallbacks {
  onSuccess: (
    response: { url: string; data: string | ArrayBuffer; code: number },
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

interface ParsedHlsSegment {
  uri: string;
  duration: number;
  extinfLine: string;
  keyLine?: string;
  mapLine?: string;
  discontinuityBefore: boolean;
}

interface AccumulatedHlsTimeline {
  baseMediaSequence: number;
  versionLine: string;
  targetDuration: number;
  segments: ParsedHlsSegment[];
  lastUpstreamFirstSeq: number;
  lastUpstreamLastSeq: number;
  hasEvicted?: boolean;
}

const TIMELINE_SAVE_INTERVAL_MS = 15_000;

function resolveUri(rawUri: string, baseUrl: string): string {
  if (rawUri.startsWith('https://') || rawUri.startsWith('http://')) {
    return rawUri;
  }
  try {
    return new URL(rawUri, baseUrl).toString();
  } catch {
    return rawUri;
  }
}

function normalizeTimelineKey(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split('?')[0];
  }
}

function rewriteTagUri(line: string, baseUrl: string): string {
  return line.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
    return `URI="${resolveUri(rawUri, baseUrl)}"`;
  });
}

function parseMediaPlaylist(
  manifestText: string,
  baseUrl: string
): {
  versionLine: string;
  targetDuration: number;
  mediaSequence: number;
  hasEndList: boolean;
  segments: ParsedHlsSegment[];
} {
  const lines = manifestText.split(/\r?\n/);
  let versionLine = '#EXT-X-VERSION:3';
  let targetDuration = 6;
  let mediaSequence = 0;
  let hasEndList = false;

  let currentKeyLine: string | undefined;
  let currentMapLine: string | undefined;
  let pendingExtinfLine: string | null = null;
  let pendingDuration = 4;
  let pendingDiscontinuity = false;

  const segments: ParsedHlsSegment[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      if (trimmed.startsWith('#EXT-X-VERSION:')) {
        versionLine = trimmed;
      } else if (trimmed.startsWith('#EXT-X-TARGETDURATION:')) {
        const val = Number.parseInt(trimmed.split(':')[1] || '6', 10);
        if (Number.isFinite(val) && val > 0) targetDuration = val;
      } else if (trimmed.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        const val = Number.parseInt(trimmed.split(':')[1] || '0', 10);
        if (Number.isFinite(val) && val >= 0) mediaSequence = val;
      } else if (trimmed.startsWith('#EXT-X-KEY:')) {
        currentKeyLine = rewriteTagUri(trimmed, baseUrl);
      } else if (trimmed.startsWith('#EXT-X-MAP:')) {
        currentMapLine = rewriteTagUri(trimmed, baseUrl);
      } else if (trimmed === '#EXT-X-DISCONTINUITY') {
        pendingDiscontinuity = true;
      } else if (trimmed === '#EXT-X-ENDLIST') {
        hasEndList = true;
      } else if (trimmed.startsWith('#EXTINF:')) {
        pendingExtinfLine = trimmed;
        const durPart = trimmed.slice('#EXTINF:'.length).split(',')[0];
        const parsedDur = Number.parseFloat(durPart);
        pendingDuration = Number.isFinite(parsedDur) && parsedDur > 0 ? parsedDur : 4;
      }
      continue;
    }

    const absUri = resolveUri(trimmed, baseUrl);
    segments.push({
      uri: absUri,
      duration: pendingDuration,
      extinfLine: pendingExtinfLine || `#EXTINF:${pendingDuration.toFixed(3)},`,
      keyLine: currentKeyLine,
      mapLine: currentMapLine,
      discontinuityBefore: pendingDiscontinuity,
    });
    pendingExtinfLine = null;
    pendingDiscontinuity = false;
  }

  return {
    versionLine,
    targetDuration,
    mediaSequence,
    hasEndList,
    segments,
  };
}

function buildAccumulatedPlaylistText(
  timeline: AccumulatedHlsTimeline,
  hasEndList: boolean
): string {
  const out: string[] = [
    '#EXTM3U',
    timeline.versionLine,
    `#EXT-X-TARGETDURATION:${timeline.targetDuration}`,
    `#EXT-X-MEDIA-SEQUENCE:${timeline.baseMediaSequence}`,
  ];
  if (!timeline.hasEvicted) {
    out.push('#EXT-X-PLAYLIST-TYPE:EVENT');
  }

  let prevKey: string | undefined;
  let prevMap: string | undefined;

  for (const seg of timeline.segments) {
    if (seg.discontinuityBefore) {
      out.push('#EXT-X-DISCONTINUITY');
    }
    if (seg.keyLine && seg.keyLine !== prevKey) {
      out.push(seg.keyLine);
      prevKey = seg.keyLine;
    }
    if (seg.mapLine && seg.mapLine !== prevMap) {
      out.push(seg.mapLine);
      prevMap = seg.mapLine;
    }
    out.push(seg.extinfLine);
    out.push(seg.uri);
  }

  if (hasEndList) {
    out.push('#EXT-X-ENDLIST');
  }

  return out.join('\n');
}

function createInitialStats(startTime: number): HlsLoaderStats {
  return {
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
}

export class HlsLiveDvrController {
  readonly sessionId: string;
  readonly streamId: string;
  private timelines = new Map<string, AccumulatedHlsTimeline>();
  private totalDurationSeconds = 0;
  private hydrationPromise: Promise<void> | null = null;
  private hydrated = false;
  private lastSavedAt = 0;
  private unsubscribeEvictions: (() => void) | null = null;
  private dynamicTracker: DynamicHlsPlaylistTracker | null = null;

  constructor(
    sessionId: string,
    streamId = '',
    dynamicTracker: DynamicHlsPlaylistTracker | null = null
  ) {
    this.sessionId = sessionId;
    this.streamId = streamId;
    this.dynamicTracker = dynamicTracker;
    this.unsubscribeEvictions = subscribeDvrEvictions(sessionId, (evictedKeys) => {
      this.handleEvictedChunks(evictedKeys);
    });
  }

  getTotalDurationSeconds(): number {
    return this.totalDurationSeconds;
  }

  reset(): void {
    this.timelines.clear();
    this.totalDurationSeconds = 0;
  }

  dispose(): void {
    this.persistTimelineSnapshot(true);
    this.unsubscribeEvictions?.();
    this.unsubscribeEvictions = null;
  }

  private handleEvictedChunks(evictedChunkKeys: string[]): void {
    if (evictedChunkKeys.length === 0 || this.timelines.size === 0) return;

    const evictedUris = new Set<string>();
    for (const key of evictedChunkKeys) {
      if (!key.startsWith('hls:')) continue;
      const uriPart = key.slice(4).replace(/@\d+-\d+$/, '');
      if (uriPart) evictedUris.add(uriPart);
    }
    if (evictedUris.size === 0) return;

    let maxDuration = 0;
    for (const timeline of this.timelines.values()) {
      let maxEvictedIdx = -1;
      const scanLimit = Math.min(timeline.segments.length, 250);
      for (let i = 0; i < scanLimit; i += 1) {
        if (evictedUris.has(timeline.segments[i].uri)) {
          maxEvictedIdx = i;
        }
      }
      if (maxEvictedIdx >= 0) {
        // Keep at least 3 tail segments so live playback never empties
        const safeTrimCount = Math.min(
          maxEvictedIdx + 1,
          Math.max(0, timeline.segments.length - 3)
        );
        if (safeTrimCount > 0) {
          timeline.segments.splice(0, safeTrimCount);
          timeline.baseMediaSequence += safeTrimCount;
          timeline.hasEvicted = true;
        }
      }
      const dur = timeline.segments.reduce((acc, seg) => acc + seg.duration, 0);
      if (dur > maxDuration) maxDuration = dur;
    }
    if (maxDuration > 0) {
      this.totalDurationSeconds = maxDuration;
    }
  }

  async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    if (!this.hydrationPromise) {
      this.hydrationPromise = (async () => {
        try {
          const snapshot = await loadDvrSessionSnapshot(this.sessionId);
          if (
            snapshot &&
            snapshot.hlsTimelines &&
            typeof snapshot.hlsTimelines === 'object' &&
            this.timelines.size === 0
          ) {
            const entries = Object.entries(
              snapshot.hlsTimelines as Record<string, AccumulatedHlsTimeline>
            );
            for (const [k, tl] of entries) {
              if (
                tl &&
                typeof tl.baseMediaSequence === 'number' &&
                Array.isArray(tl.segments) &&
                tl.segments.length > 0
              ) {
                this.timelines.set(k, tl);
                const dur = tl.segments.reduce((acc, seg) => acc + (seg.duration || 0), 0);
                if (dur > this.totalDurationSeconds) {
                  this.totalDurationSeconds = dur;
                }
              }
            }
          }
        } catch {
          // Ignore snapshot hydration errors
        } finally {
          this.hydrated = true;
        }
      })();
    }
    await this.hydrationPromise;
  }

  persistTimelineSnapshot(force = false): void {
    if (this.timelines.size === 0) return;
    const now = Date.now();
    if (!force && now - this.lastSavedAt < TIMELINE_SAVE_INTERVAL_MS) {
      return;
    }
    this.lastSavedAt = now;
    const serialized: Record<string, AccumulatedHlsTimeline> = {};
    for (const [key, tl] of this.timelines.entries()) {
      serialized[key] = tl;
    }
    void saveDvrSessionSnapshot({
      sessionId: this.sessionId,
      streamId: this.streamId,
      updatedAt: now,
      hlsTimelines: serialized,
    });
  }

  private mergeMediaPlaylist(
    timelineKey: string,
    manifestText: string,
    baseUrl: string
  ): string {
    const parsed = parseMediaPlaylist(manifestText, baseUrl);
    if (parsed.segments.length === 0) {
      return manifestText;
    }

    let timeline = this.timelines.get(timelineKey);
    if (!timeline && this.timelines.size > 0) {
      // Adopt resumed timeline even if server session minted a new virtual playlist URL
      for (const [oldKey, candidate] of this.timelines.entries()) {
        if (
          parsed.mediaSequence + parsed.segments.length >= candidate.lastUpstreamLastSeq &&
          parsed.mediaSequence - candidate.lastUpstreamLastSeq <= 1800
        ) {
          this.timelines.delete(oldKey);
          this.timelines.set(timelineKey, candidate);
          timeline = candidate;
          break;
        }
      }
    }

    if (!timeline) {
      // Keep the latest ~6 segments at join time so hls.js liveSyncDurationCount=3 never starves on startup
      const keepStartIdx = Math.max(0, parsed.segments.length - 6);
      const initialSegs = parsed.segments.slice(keepStartIdx);
      timeline = {
        baseMediaSequence: parsed.mediaSequence + keepStartIdx,
        versionLine: parsed.versionLine,
        targetDuration: parsed.targetDuration,
        segments: initialSegs,
        lastUpstreamFirstSeq: parsed.mediaSequence,
        lastUpstreamLastSeq: parsed.mediaSequence + parsed.segments.length - 1,
      };
      this.timelines.set(timelineKey, timeline);
    } else {
      if (parsed.targetDuration > timeline.targetDuration) {
        timeline.targetDuration = parsed.targetDuration;
      }

      const upstreamStart = parsed.mediaSequence;
      const upstreamEnd = parsed.mediaSequence + parsed.segments.length - 1;

      if (upstreamEnd > timeline.lastUpstreamLastSeq) {
        // Primary match by media sequence continuity, fallback by URI overlap
        let appendFromIdx = timeline.lastUpstreamLastSeq - upstreamStart + 1;
        let hadDiscontinuity = false;

        if (appendFromIdx < 0) {
          // Upstream skipped ahead past our last seen sequence — try URI match or mark discontinuity
          const lastKnownUri = timeline.segments[timeline.segments.length - 1]?.uri;
          const uriMatchIdx = lastKnownUri
            ? parsed.segments.findIndex((s) => s.uri === lastKnownUri)
            : -1;
          if (uriMatchIdx >= 0) {
            appendFromIdx = uriMatchIdx + 1;
          } else {
            appendFromIdx = 0;
            hadDiscontinuity = true;
          }
        }

        for (let i = Math.max(0, appendFromIdx); i < parsed.segments.length; i += 1) {
          const nextSeg = parsed.segments[i];
          if (i === Math.max(0, appendFromIdx) && hadDiscontinuity) {
            nextSeg.discontinuityBefore = true;
          }
          const alreadyTail = timeline.segments
            .slice(-6)
            .some((existing) => existing.uri === nextSeg.uri);
          if (!alreadyTail) {
            timeline.segments.push(nextSeg);
          }
        }

        timeline.lastUpstreamFirstSeq = upstreamStart;
        timeline.lastUpstreamLastSeq = upstreamEnd;
      }
    }

    this.totalDurationSeconds = timeline.segments.reduce((acc, seg) => acc + seg.duration, 0);
    this.persistTimelineSnapshot(false);
    return buildAccumulatedPlaylistText(timeline, parsed.hasEndList);
  }

  createPlaylistLoaderClass() {
    const controllerRef = this;

    return class LiveDvrHlsPlaylistLoader {
      context: HlsLoaderContext | null = null;
      stats: HlsLoaderStats;
      private abortController: AbortController | null = null;
      private responseHeaders: Headers | null = null;

      constructor(_config?: unknown) {
        this.stats = createInitialStats(performance.now());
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
        this.stats = createInitialStats(startTime);

        const abortController = new AbortController();
        this.abortController = abortController;

        let targetUrl = context.url;
        let virtualSid: string | undefined;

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
          virtualSid = resolved.sid;
        }

        void (async () => {
          const tracker = controllerRef.dynamicTracker;
          const isDynamicMaster = Boolean(tracker && tracker.isMasterRequestUrl(context.url));
          if (tracker && !isDynamicMaster && !virtualSid) {
            targetUrl = await tracker.resolvePlaylistFetchUrl(context.url);
            if (this.stats.aborted || abortController.signal.aborted) return;
          }

          let res = await fetch(targetUrl, {
            method: 'GET',
            cache: 'no-store',
            signal: abortController.signal,
          });

          if (
            tracker &&
            !isDynamicMaster &&
            !virtualSid &&
            !res.ok &&
            (res.status === 401 || res.status === 403 || res.status === 410)
          ) {
            const freshUrl = await tracker.refreshAfterAuthFailure(context.url);
            if (this.stats.aborted || abortController.signal.aborted) return;
            if (freshUrl && freshUrl !== targetUrl) {
              targetUrl = freshUrl;
              res = await fetch(targetUrl, {
                method: 'GET',
                cache: 'no-store',
                signal: abortController.signal,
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

          const rawText = await res.text();
          if (this.stats.aborted || abortController.signal.aborted) {
            return;
          }

          await controllerRef.ensureHydrated();
          if (this.stats.aborted || abortController.signal.aborted) {
            return;
          }

          const finalUpstreamUrl = res.url || targetUrl;
          const isMasterPlaylist =
            rawText.includes('#EXT-X-STREAM-INF') || rawText.includes('#EXT-X-MEDIA:');
          const isMediaPlaylist = rawText.includes('#EXTINF:');

          if (tracker && isMasterPlaylist && !isMediaPlaylist) {
            const base = resolveUri(finalUpstreamUrl, window.location.origin);
            tracker.onMasterLoaded(rawText, base);
          }

          let outputText = rawText;
          if (virtualSid && isMasterPlaylist && !isMediaPlaylist) {
            outputText = rewriteHlsManifest(rawText, finalUpstreamUrl, virtualSid);
          } else if (isMediaPlaylist) {
            const timelineKey = normalizeTimelineKey(context.url);
            outputText = controllerRef.mergeMediaPlaylist(
              timelineKey,
              rawText,
              finalUpstreamUrl
            );
          } else if (virtualSid || isHlsStreamUrl(finalUpstreamUrl)) {
            outputText = rewriteHlsManifest(rawText, finalUpstreamUrl, virtualSid);
          }

          this.stats.loaded = outputText.length;
          this.stats.total = outputText.length;
          this.stats.loading.end = performance.now();

          callbacks.onSuccess(
            {
              url: context.url,
              data: outputText,
              code: res.status,
            },
            this.stats,
            context,
            res
          );
        })()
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

  createFragmentLoaderClass() {
    const dvrSessionId = this.sessionId;

    return class LiveDvrHlsFragmentLoader {
      context: HlsLoaderContext | null = null;
      stats: HlsLoaderStats;
      private abortController: AbortController | null = null;
      private responseHeaders: Headers | null = null;

      constructor(_config?: unknown) {
        this.stats = createInitialStats(performance.now());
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
        this.stats = createInitialStats(startTime);

        const abortController = new AbortController();
        this.abortController = abortController;

        const hasRange =
          typeof context.rangeStart === 'number' && typeof context.rangeEnd === 'number';
        const rangeKey = hasRange ? `@${context.rangeStart}-${context.rangeEnd}` : '';
        const chunkKey = `hls:${context.url}${rangeKey}`;
        const isInit = context.url.toLowerCase().includes('init') || hasRange;

        void (async () => {
          try {
            const cached = await getDvrChunk(dvrSessionId, chunkKey);
            if (this.stats.aborted || abortController.signal.aborted) {
              return;
            }
            if (cached) {
              const now = performance.now();
              this.stats.loading.first = now;
              this.stats.loading.end = now;
              this.stats.loaded = cached.data.byteLength;
              this.stats.total = cached.data.byteLength;
              callbacks.onSuccess(
                {
                  url: context.url,
                  data: cached.data,
                  code: 200,
                },
                this.stats,
                context,
                null
              );
              return;
            }

            const headers: Record<string, string> = {};
            if (hasRange && context.rangeStart !== undefined && context.rangeEnd !== undefined) {
              headers.Range = `bytes=${context.rangeStart}-${context.rangeEnd - 1}`;
            }

            const res = await fetch(context.url, {
              method: 'GET',
              headers,
              signal: abortController.signal,
            });
            this.responseHeaders = res.headers;
            this.stats.loading.first = performance.now();

            if (!res.ok) {
              callbacks.onError(
                { code: res.status || 502, text: res.statusText || 'Segment load failed' },
                context,
                res,
                this.stats
              );
              return;
            }

            const buf = await res.arrayBuffer();
            if (this.stats.aborted || abortController.signal.aborted) {
              return;
            }

            const ct = res.headers.get('content-type') || 'video/mp2t';
            void putDvrChunk(dvrSessionId, chunkKey, buf, ct, isInit);

            this.stats.loaded = buf.byteLength;
            this.stats.total = buf.byteLength;
            this.stats.loading.end = performance.now();

            callbacks.onSuccess(
              {
                url: context.url,
                data: buf,
                code: res.status,
              },
              this.stats,
              context,
              res
            );
          } catch (err) {
            if (this.stats.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
              return;
            }
            callbacks.onError(
              { code: 0, text: err instanceof Error ? err.message : 'Network error' },
              context,
              null,
              this.stats
            );
          }
        })();
      }
    };
  }
}
