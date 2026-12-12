export interface CapturedTimelineFrame {
  offsetSec: number;
  dataUrl: string;
}

const MAX_STORED_FRAMES = 240;
let sharedCanvas: HTMLCanvasElement | null = null;

export function extractMuxPlaybackId(
  videoUrl?: string | null,
  thumbnailSrc?: string | null
): string | null {
  const sources = [videoUrl, thumbnailSrc];
  for (const src of sources) {
    if (!src) continue;
    const streamMatch = src.match(/stream\.mux\.com\/([A-Za-z0-9_-]+)/i);
    if (streamMatch?.[1]) {
      return streamMatch[1];
    }
    const imageMatch = src.match(/image\.mux\.com\/([A-Za-z0-9_-]+)/i);
    if (imageMatch?.[1]) {
      return imageMatch[1];
    }
  }
  return null;
}

export function getMuxThumbnailUrl(
  playbackId: string,
  timeSeconds: number,
  width = 160
): string {
  const safeTime = Math.max(0, Math.round(timeSeconds));
  return `https://image.mux.com/${playbackId}/thumbnail.jpg?time=${safeTime}&width=${width}`;
}

const MAX_SHARE_THUMB_DATA_URL_LEN = 220_000;

function encodeCanvasWithinSizeLimit(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxWidth: number,
  quality: number
): string | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const scale = sourceWidth > maxWidth ? maxWidth / sourceWidth : 1;
  const targetW = Math.max(2, Math.round(sourceWidth * scale));
  const targetH = Math.max(2, Math.round(sourceHeight * scale));

  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  ctx.drawImage(source, 0, 0, targetW, targetH);
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return null;
  }

  if (maxWidth >= 640 && dataUrl.length > MAX_SHARE_THUMB_DATA_URL_LEN) {
    const compactW = Math.min(targetW, 640);
    const compactH = Math.max(2, Math.round((targetH * compactW) / targetW));
    if (canvas.width !== compactW) canvas.width = compactW;
    if (canvas.height !== compactH) canvas.height = compactH;
    const compactCtx = canvas.getContext('2d');
    if (compactCtx) {
      compactCtx.drawImage(source, 0, 0, compactW, compactH);
      const smaller = canvas.toDataURL('image/jpeg', Math.min(quality, 0.65));
      if (smaller && smaller.startsWith('data:image/')) {
        dataUrl = smaller;
      }
    }
  }

  return dataUrl;
}

export function captureVideoFrameDataUrl(
  videoEl: HTMLVideoElement,
  maxWidth = 128,
  quality = 0.48
): string | null {
  if (
    typeof document === 'undefined' ||
    document.visibilityState === 'hidden' ||
    videoEl.readyState < 2 ||
    videoEl.videoWidth <= 0 ||
    videoEl.videoHeight <= 0
  ) {
    return null;
  }

  try {
    if (!sharedCanvas) {
      sharedCanvas = document.createElement('canvas');
    }
    return encodeCanvasWithinSizeLimit(
      sharedCanvas,
      videoEl,
      videoEl.videoWidth,
      videoEl.videoHeight,
      maxWidth,
      quality
    );
  } catch {
    return null;
  }
}

export function captureCanvasFrameDataUrl(
  sourceCanvas: HTMLCanvasElement,
  maxWidth = 960,
  quality = 0.78
): string | null {
  if (
    typeof document === 'undefined' ||
    sourceCanvas.width <= 0 ||
    sourceCanvas.height <= 0
  ) {
    return null;
  }

  try {
    if (!sharedCanvas) {
      sharedCanvas = document.createElement('canvas');
    }
    return encodeCanvasWithinSizeLimit(
      sharedCanvas,
      sourceCanvas,
      sourceCanvas.width,
      sourceCanvas.height,
      maxWidth,
      quality
    );
  } catch {
    return null;
  }
}

export async function captureVideoFrameWithWait(
  videoEl: HTMLVideoElement,
  maxWidth = 960,
  quality = 0.78,
  timeoutMs = 1200
): Promise<string | null> {
  const immediate = captureVideoFrameDataUrl(videoEl, maxWidth, quality);
  if (immediate) return immediate;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;
    let timerId: number | null = null;

    const cleanup = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      videoEl.removeEventListener('loadeddata', attemptCapture);
      videoEl.removeEventListener('canplay', attemptCapture);
      videoEl.removeEventListener('playing', attemptCapture);
      videoEl.removeEventListener('timeupdate', attemptCapture);
      videoEl.removeEventListener('resize', attemptCapture);
    };

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const attemptCapture = () => {
      if (settled) return;
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        finish(captureVideoFrameDataUrl(videoEl, maxWidth, quality));
      }
    };

    videoEl.addEventListener('loadeddata', attemptCapture);
    videoEl.addEventListener('canplay', attemptCapture);
    videoEl.addEventListener('playing', attemptCapture);
    videoEl.addEventListener('timeupdate', attemptCapture);
    videoEl.addEventListener('resize', attemptCapture);

    timerId = window.setTimeout(() => {
      finish(captureVideoFrameDataUrl(videoEl, maxWidth, quality));
    }, Math.max(200, timeoutMs));
  });
}

export class PlaybackFrameStore {
  private frames: CapturedTimelineFrame[] = [];
  private version = 0;
  private listeners = new Set<() => void>();

  getVersion(): number {
    return this.version;
  }

  getCount(): number {
    return this.frames.length;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.version += 1;
    this.listeners.forEach((fn) => fn());
  }

  clear(): void {
    if (this.frames.length === 0) return;
    this.frames = [];
    this.notify();
  }

  private findClosestIndex(offsetSec: number): number {
    const arr = this.frames;
    if (arr.length === 0) return -1;
    let lo = 0;
    let hi = arr.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const val = arr[mid].offsetSec;
      if (val === offsetSec) return mid;
      if (val < offsetSec) lo = mid + 1;
      else hi = mid - 1;
    }
    if (lo >= arr.length) return arr.length - 1;
    if (hi < 0) return 0;
    return Math.abs(arr[lo].offsetSec - offsetSec) < Math.abs(arr[hi].offsetSec - offsetSec)
      ? lo
      : hi;
  }

  recordFrame(
    offsetSec: number,
    videoEl: HTMLVideoElement,
    minGapSeconds = 3.0
  ): boolean {
    if (!Number.isFinite(offsetSec) || offsetSec < 0) return false;

    const closestIdx = this.findClosestIndex(offsetSec);
    if (
      closestIdx >= 0 &&
      Math.abs(this.frames[closestIdx].offsetSec - offsetSec) < minGapSeconds
    ) {
      return false;
    }

    const dataUrl = captureVideoFrameDataUrl(videoEl);
    if (!dataUrl) return false;

    const entry: CapturedTimelineFrame = { offsetSec, dataUrl };

    // Insert sorted by offsetSec
    let insertIdx = this.frames.length;
    while (insertIdx > 0 && this.frames[insertIdx - 1].offsetSec > offsetSec) {
      insertIdx -= 1;
    }
    this.frames.splice(insertIdx, 0, entry);

    // Thin dense older frames when hitting cap so full 5-10+ hour DVR range stays covered
    if (this.frames.length > MAX_STORED_FRAMES) {
      const thinned: CapturedTimelineFrame[] = [];
      for (let i = 0; i < this.frames.length; i += 1) {
        if (i === 0 || i >= this.frames.length - 60 || i % 2 === 0) {
          thinned.push(this.frames[i]);
        }
      }
      this.frames = thinned;
    }

    this.notify();
    return true;
  }

  getNearestFrame(offsetSec: number, maxDistanceSeconds = 45): string | null {
    if (this.frames.length === 0) return null;
    const idx = this.findClosestIndex(offsetSec);
    if (idx < 0) return null;
    const candidate = this.frames[idx];
    if (Math.abs(candidate.offsetSec - offsetSec) <= maxDistanceSeconds) {
      return candidate.dataUrl;
    }
    return null;
  }
}
