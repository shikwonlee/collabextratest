import { VideoItem } from '../types/media';
import { fetchWithTimeout } from './streamProtection';
import { getMuxThumbnailUrl } from './timelineThumbnails';

export interface StoryboardCue {
  startSec: number;
  endSec: number;
  spriteUrl: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StoryboardSheetDimensions {
  width: number;
  height: number;
}

export interface LoadedStoryboard {
  playbackId: string;
  cues: StoryboardCue[];
  sheets: Record<string, StoryboardSheetDimensions>;
}

export interface StorylineSegment {
  id: string;
  index: number;
  title: string;
  description?: string;
  startSeconds: number;
  endSeconds: number;
  previewSeconds: number;
  primaryCue: StoryboardCue | null;
  cues: StoryboardCue[];
  fallbackThumbUrl: string;
  isSkipSegment?: boolean;
}

const storyboardCache = new Map<string, LoadedStoryboard>();
const inflightStoryboards = new Map<string, Promise<LoadedStoryboard>>();

export function formatStorylineTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseVttTimestamp(raw: string): number | null {
  const trimmed = raw.trim().split(/\s+/)[0] || '';
  const parts = trimmed.split(':');
  if (parts.length === 3) {
    const h = Number.parseFloat(parts[0]);
    const m = Number.parseFloat(parts[1]);
    const s = Number.parseFloat(parts[2].replace(',', '.'));
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      return h * 3600 + m * 60 + s;
    }
  } else if (parts.length === 2) {
    const m = Number.parseFloat(parts[0]);
    const s = Number.parseFloat(parts[1].replace(',', '.'));
    if (Number.isFinite(m) && Number.isFinite(s)) {
      return m * 60 + s;
    }
  }
  return null;
}

export function parseMuxStoryboardVtt(vttText: string, vttUrl: string): StoryboardCue[] {
  const normalized = vttText.replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/);
  const cues: StoryboardCue[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || !line.includes('-->')) continue;

    const arrowIdx = line.indexOf('-->');
    const startRaw = line.slice(0, arrowIdx).trim();
    const endRaw = line.slice(arrowIdx + 3).trim();
    const startSec = parseVttTimestamp(startRaw);
    const endSec = parseVttTimestamp(endRaw);
    if (startSec === null || endSec === null) continue;

    // Collect payload lines for this cue until blank line
    let payloadLine = '';
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j].trim();
      if (!next) {
        i = j;
        break;
      }
      if (!payloadLine) {
        payloadLine = next;
      }
      i = j;
    }

    if (!payloadLine) continue;

    const [rawUrlPart, hashPart = ''] = payloadLine.split('#');
    const xywhMatch = hashPart.match(/xywh=(\d+),(\d+),(\d+),(\d+)/i);
    if (!xywhMatch) continue;

    let spriteUrl = rawUrlPart.trim();
    try {
      spriteUrl = new URL(spriteUrl, vttUrl).toString();
    } catch {
      // Keep raw URL if URL resolution fails
    }

    const x = Number.parseInt(xywhMatch[1], 10);
    const y = Number.parseInt(xywhMatch[2], 10);
    const w = Number.parseInt(xywhMatch[3], 10);
    const h = Number.parseInt(xywhMatch[4], 10);
    if (w <= 0 || h <= 0) continue;

    cues.push({
      startSec,
      endSec: Math.max(startSec, endSec),
      spriteUrl,
      x,
      y,
      w,
      h,
    });
  }

  return cues;
}

function preloadSpriteSheet(
  url: string,
  timeoutMs = 12000,
  signal?: AbortSignal
): Promise<StoryboardSheetDimensions> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      img.onload = null;
      img.onerror = null;
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      img.src = '';
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Storyboard sprite timed out'));
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });

    img.onload = () => {
      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        } else {
          reject(new Error('Storyboard sprite had empty dimensions'));
        }
      };

      if (typeof img.decode === 'function') {
        void img.decode().then(finish, finish);
      } else {
        finish();
      }
    };

    img.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Failed to load storyboard sprite'));
    };

    img.src = url;
  });
}

async function fetchStoryboardVttWithRetry(
  vttUrl: string,
  signal?: AbortSignal
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await fetchWithTimeout(vttUrl, { method: 'GET' }, 8000, signal);
      if (!res.ok) {
        throw new Error(`Storyboard VTT HTTP ${res.status}`);
      }
      return await res.text();
    } catch (err) {
      lastError = err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (attempt === 0) {
        await new Promise((r) => window.setTimeout(r, 400));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Unable to fetch storyboard');
}

export function getCachedMuxStoryboard(playbackId: string): LoadedStoryboard | null {
  return storyboardCache.get(playbackId) ?? null;
}

export async function loadMuxStoryboard(
  playbackId: string,
  signal?: AbortSignal
): Promise<LoadedStoryboard> {
  const cached = storyboardCache.get(playbackId);
  if (cached) return cached;

  let inflight = inflightStoryboards.get(playbackId);
  if (!inflight) {
    inflight = (async () => {
      const vttUrl = `https://image.mux.com/${playbackId}/storyboard.vtt`;
      const vttText = await fetchStoryboardVttWithRetry(vttUrl);
      const cues = parseMuxStoryboardVtt(vttText, vttUrl);
      if (cues.length === 0) {
        throw new Error('Storyboard VTT contained no cues');
      }

      const uniqueUrls = Array.from(new Set(cues.map((c) => c.spriteUrl)));
      const sheetEntries = await Promise.all(
        uniqueUrls.map(async (url) => {
          const dims = await preloadSpriteSheet(url, 12000);
          return [url, dims] as const;
        })
      );

      const sheets: Record<string, StoryboardSheetDimensions> = {};
      for (const [url, dims] of sheetEntries) {
        sheets[url] = dims;
      }

      const loaded: LoadedStoryboard = { playbackId, cues, sheets };
      storyboardCache.set(playbackId, loaded);
      return loaded;
    })().finally(() => {
      inflightStoryboards.delete(playbackId);
    });

    inflightStoryboards.set(playbackId, inflight);
  }

  if (!signal) {
    return inflight;
  }

  return new Promise<LoadedStoryboard>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    inflight.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export function findClosestCue(cues: StoryboardCue[], targetSec: number): StoryboardCue | null {
  if (cues.length === 0) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (targetSec >= cue.startSec && targetSec <= cue.endSec) {
      return cue;
    }
    if (targetSec < cue.startSec) {
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  const idx = Math.min(cues.length - 1, Math.max(0, lo));
  if (idx === 0) return cues[0];
  const prev = cues[idx - 1];
  const curr = cues[idx];
  const prevDist = Math.abs((prev.startSec + prev.endSec) / 2 - targetSec);
  const currDist = Math.abs((curr.startSec + curr.endSec) / 2 - targetSec);
  return prevDist <= currDist ? prev : curr;
}

export function buildStorylineSegments(
  video: VideoItem,
  totalDurationSec: number,
  playbackId: string | null,
  storyboard: LoadedStoryboard | null
): StorylineSegment[] {
  const safeDuration = Math.max(
    0,
    Math.floor(totalDurationSec > 0 ? totalDurationSec : video.durationSeconds)
  );
  if (safeDuration <= 0) return [];

  const cues = storyboard?.cues ?? [];

  const rawParts: Array<{
    id: string;
    title: string;
    description?: string;
    startSeconds: number;
    endSeconds: number;
    isSkipSegment?: boolean;
  }> = [];

  if (video.storyline && video.storyline.length > 0) {
    for (const part of video.storyline) {
      const start = Math.max(0, Math.min(safeDuration, Math.floor(part.startSeconds)));
      const end = Math.max(start + 1, Math.min(safeDuration, Math.floor(part.endSeconds)));
      rawParts.push({
        id: part.id,
        title: part.title,
        description: part.description,
        startSeconds: start,
        endSeconds: end,
      });
    }
  } else {
    const skip = !video.isLive ? video.skipSegment : undefined;
    const hasLeadingSkip = Boolean(
      skip && skip.startSeconds === 0 && skip.endSeconds >= 60 && skip.endSeconds < safeDuration - 120
    );

    if (hasLeadingSkip && skip) {
      rawParts.push({
        id: `${video.id}-part-1`,
        title: 'Part 1 · Opening',
        startSeconds: 0,
        endSeconds: skip.endSeconds,
        isSkipSegment: true,
      });

      const remaining = safeDuration - skip.endSeconds;
      const partCount = Math.min(18, Math.max(4, Math.round(remaining / 720)));
      const step = remaining / partCount;

      for (let i = 0; i < partCount; i += 1) {
        const start = Math.round(skip.endSeconds + i * step);
        const end =
          i === partCount - 1 ? safeDuration : Math.round(skip.endSeconds + (i + 1) * step);
        rawParts.push({
          id: `${video.id}-part-${i + 2}`,
          title: `Part ${i + 2}`,
          startSeconds: start,
          endSeconds: Math.max(start + 1, end),
        });
      }
    } else {
      const partCount =
        safeDuration < 360
          ? Math.max(2, Math.min(6, Math.ceil(safeDuration / 60)))
          : Math.min(20, Math.max(8, Math.round(safeDuration / 720)));
      const step = safeDuration / partCount;

      for (let i = 0; i < partCount; i += 1) {
        const start = Math.round(i * step);
        const end = i === partCount - 1 ? safeDuration : Math.round((i + 1) * step);
        rawParts.push({
          id: `${video.id}-part-${i + 1}`,
          title: `Part ${i + 1}`,
          startSeconds: start,
          endSeconds: Math.max(start + 1, end),
        });
      }
    }
  }

  return rawParts.map((part, idx) => {
    const span = Math.max(1, part.endSeconds - part.startSeconds);
    const previewSeconds = Math.min(
      part.endSeconds - 1,
      Math.round(part.startSeconds + Math.min(35, span * 0.18))
    );

    const partCues = cues.filter(
      (cue) => cue.endSec > part.startSeconds && cue.startSec < part.endSeconds
    );
    const primaryCue =
      findClosestCue(partCues.length > 0 ? partCues : cues, previewSeconds) ?? null;

    const fallbackThumbUrl = playbackId
      ? getMuxThumbnailUrl(playbackId, previewSeconds, 284)
      : video.sequenceFrames?.[idx % (video.sequenceFrames.length || 1)] ||
        video.thumbnailSrc ||
        '';

    return {
      id: part.id,
      index: idx,
      title: part.title,
      description: part.description,
      startSeconds: part.startSeconds,
      endSeconds: part.endSeconds,
      previewSeconds,
      primaryCue,
      cues: partCues,
      fallbackThumbUrl,
      isSkipSegment: part.isSkipSegment,
    };
  });
}

export function findActiveStorylineIndex(
  segments: StorylineSegment[],
  currentSeconds: number
): number {
  if (segments.length === 0) return -1;
  const safeTime = Math.max(0, currentSeconds);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    if (safeTime >= seg.startSeconds && (isLast || safeTime < seg.endSeconds)) {
      return i;
    }
  }
  return 0;
}
