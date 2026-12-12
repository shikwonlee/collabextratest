import { isIosDevice } from './device';

export interface ClipCaptureHandle {
  mimeType: string;
  extension: 'mp4' | 'webm';
  stop: () => Promise<Blob>;
  cancel: () => void;
}

export interface RecordedClipData {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  durationSeconds: number;
  createdAt: number;
  defaultTitle: string;
}

type CapturableVideoElement = HTMLVideoElement & {
  captureStream?: (fps?: number) => MediaStream;
  mozCaptureStream?: (fps?: number) => MediaStream;
};

export const MAX_CLIP_DURATION_SECONDS = 120;

export function isVideoClippingSupported(): boolean {
  return typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined';
}

export function pickSupportedClipMimeType(): {
  mimeType: string;
  extension: 'mp4' | 'webm';
} {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: 'video/webm', extension: 'webm' };
  }

  const candidates: Array<{ mimeType: string; extension: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.42E01E,opus', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,opus', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=h264,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];

  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Ignore probe error
    }
  }

  return { mimeType: '', extension: 'webm' };
}

function captureStreamFromVideoOrCanvas(videoEl: HTMLVideoElement): {
  stream: MediaStream;
  cleanup: () => void;
} {
  const capEl = videoEl as CapturableVideoElement;

  if (typeof capEl.captureStream === 'function') {
    try {
      const stream = capEl.captureStream(30);
      if (stream && stream.getTracks().length > 0) {
        return {
          stream,
          cleanup: () => {
            stream.getTracks().forEach((track) => track.stop());
          },
        };
      }
    } catch {
      // Fall through to mozCaptureStream / canvas fallback
    }
  }

  if (typeof capEl.mozCaptureStream === 'function') {
    try {
      const stream = capEl.mozCaptureStream(30);
      if (stream && stream.getTracks().length > 0) {
        return {
          stream,
          cleanup: () => {
            stream.getTracks().forEach((track) => track.stop());
          },
        };
      }
    } catch {
      // Fall through to canvas fallback
    }
  }

  const rawWidth = videoEl.videoWidth || 960;
  const rawHeight = videoEl.videoHeight || 540;
  const scale = rawWidth > 960 ? 960 / rawWidth : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(rawWidth * scale));
  canvas.height = Math.max(2, Math.round(rawHeight * scale));

  const ctx = canvas.getContext('2d');
  let rafId = 0;
  let stopped = false;

  const drawFrame = () => {
    if (stopped) return;
    if (ctx && videoEl.readyState >= 2) {
      try {
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      } catch {
        // Canvas may be tainted if cross-origin without CORS
      }
    }
    rafId = window.requestAnimationFrame(drawFrame);
  };
  drawFrame();

  const canvasStream = canvas.captureStream(24);
  return {
    stream: canvasStream,
    cleanup: () => {
      stopped = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      canvasStream.getTracks().forEach((track) => track.stop());
    },
  };
}

export function startVideoClipRecorder(
  videoEl: HTMLVideoElement,
  options?: {
    onElapsedChange?: (elapsedSec: number) => void;
    onAutoStop?: (blob: Blob, mimeType: string, extension: 'mp4' | 'webm', durationSec: number) => void;
    onError?: (message: string) => void;
    maxDurationSeconds?: number;
  }
): ClipCaptureHandle {
  if (!isVideoClippingSupported()) {
    throw new Error('Video clipping is not supported in this browser.');
  }

  const { stream, cleanup } = captureStreamFromVideoOrCanvas(videoEl);
  if (stream.getVideoTracks().length === 0) {
    cleanup();
    throw new Error('No video track is ready yet — start playback and try again.');
  }

  const { mimeType, extension } = pickSupportedClipMimeType();
  const recorderOptions: MediaRecorderOptions = {
    videoBitsPerSecond: 2_200_000,
    audioBitsPerSecond: 96_000,
  };
  if (mimeType) {
    recorderOptions.mimeType = mimeType;
  }

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, recorderOptions);
  } catch {
    recorder = new MediaRecorder(stream);
  }

  const actualMimeType = recorder.mimeType || mimeType || 'video/webm';
  const actualExt: 'mp4' | 'webm' = actualMimeType.toLowerCase().includes('mp4') ? 'mp4' : extension;
  const chunks: BlobPart[] = [];
  const startedAt = performance.now();
  const maxDuration = options?.maxDurationSeconds ?? MAX_CLIP_DURATION_SECONDS;

  let settled = false;
  let canceled = false;
  let stopResolve: ((blob: Blob) => void) | null = null;
  let stopReject: ((reason?: unknown) => void) | null = null;

  const timerId = window.setInterval(() => {
    const elapsedSec = (performance.now() - startedAt) / 1000;
    options?.onElapsedChange?.(elapsedSec);
    if (elapsedSec >= maxDuration && recorder.state === 'recording') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop error
      }
    }
  }, 200);

  const finalizeCleanup = () => {
    window.clearInterval(timerId);
    cleanup();
  };

  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.onerror = () => {
    if (settled) return;
    settled = true;
    finalizeCleanup();
    const errMsg = 'Unable to record this stream cleanly in your browser.';
    options?.onError?.(errMsg);
    stopReject?.(new Error(errMsg));
  };

  recorder.onstop = () => {
    if (settled) return;
    settled = true;
    finalizeCleanup();
    if (canceled) {
      stopResolve?.(new Blob([], { type: actualMimeType }));
      return;
    }
    const blob = new Blob(chunks, { type: actualMimeType });
    const elapsedSec = Math.max(0.5, (performance.now() - startedAt) / 1000);
    if (stopResolve) {
      stopResolve(blob);
    } else {
      options?.onAutoStop?.(blob, actualMimeType, actualExt, elapsedSec);
    }
  };

  recorder.start(250);

  return {
    mimeType: actualMimeType,
    extension: actualExt,
    stop: () =>
      new Promise<Blob>((resolve, reject) => {
        if (settled) {
          resolve(new Blob(chunks, { type: actualMimeType }));
          return;
        }
        stopResolve = resolve;
        stopReject = reject;
        try {
          if (recorder.state === 'recording') {
            recorder.stop();
          } else {
            settled = true;
            finalizeCleanup();
            resolve(new Blob(chunks, { type: actualMimeType }));
          }
        } catch (err) {
          settled = true;
          finalizeCleanup();
          reject(err);
        }
      }),
    cancel: () => {
      canceled = true;
      if (!settled) {
        try {
          if (recorder.state === 'recording') {
            recorder.stop();
          } else {
            settled = true;
            finalizeCleanup();
          }
        } catch {
          settled = true;
          finalizeCleanup();
        }
      }
    },
  };
}

export async function trimClipBlob(
  sourceUrl: string,
  startSec: number,
  endSec: number,
  onProgress?: (pct: number) => void
): Promise<{ blob: Blob; mimeType: string; extension: 'mp4' | 'webm' }> {
  const spanSec = Math.max(0.5, endSec - startSec);
  const videoEl = document.createElement('video');
  videoEl.src = sourceUrl;
  videoEl.playsInline = true;
  videoEl.muted = false;
  videoEl.preload = 'auto';
  videoEl.style.position = 'fixed';
  videoEl.style.left = '-99999px';
  videoEl.style.top = '-99999px';
  videoEl.style.width = '2px';
  videoEl.style.height = '2px';
  videoEl.style.opacity = '0.01';
  document.body.appendChild(videoEl);

  const destroyHiddenVideo = () => {
    try {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    } catch {
      // Ignore video teardown error
    }
    videoEl.remove();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanupListeners();
        resolve();
      };
      const onErr = () => {
        cleanupListeners();
        reject(new Error('Failed to load clip for trimming.'));
      };
      const cleanupListeners = () => {
        videoEl.removeEventListener('loadeddata', onLoaded);
        videoEl.removeEventListener('error', onErr);
      };
      videoEl.addEventListener('loadeddata', onLoaded);
      videoEl.addEventListener('error', onErr);
    });

    videoEl.currentTime = Math.max(0, startSec);
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        videoEl.removeEventListener('seeked', onSeeked);
        resolve();
      };
      videoEl.addEventListener('seeked', onSeeked);
      window.setTimeout(() => {
        videoEl.removeEventListener('seeked', onSeeked);
        resolve();
      }, 600);
    });

    const handle = startVideoClipRecorder(videoEl, {
      maxDurationSeconds: spanSec + 1,
    });

    try {
      await videoEl.play();
    } catch {
      videoEl.muted = true;
      await videoEl.play();
    }

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        window.clearInterval(checkTimer);
        window.clearTimeout(safetyTimer);
        resolve();
      };
      const checkTimer = window.setInterval(() => {
        const progressed = Math.max(0, videoEl.currentTime - startSec);
        onProgress?.(Math.min(99, Math.round((progressed / spanSec) * 100)));
        if (videoEl.currentTime >= endSec || videoEl.ended) {
          done();
        }
      }, 60);
      const safetyTimer = window.setTimeout(done, Math.ceil((spanSec + 5) * 1000));
    });

    videoEl.pause();
    const rawTrimmedBlob = await handle.stop();
    onProgress?.(95);
    const converted = await convertClipToUniversalMp4(
      rawTrimmedBlob,
      handle.mimeType,
      handle.extension
    );
    onProgress?.(100);

    return converted;
  } finally {
    destroyHiddenVideo();
  }
}

export async function convertClipToUniversalMp4(
  blob: Blob,
  currentMimeType: string,
  currentExtension: 'mp4' | 'webm',
  options?: {
    backendOrigins?: string[];
  }
): Promise<{ blob: Blob; mimeType: string; extension: 'mp4' | 'webm' }> {
  if (!blob || blob.size === 0) {
    return { blob, mimeType: currentMimeType, extension: currentExtension };
  }

  const origins =
    options?.backendOrigins && options.backendOrigins.length > 0 ? options.backendOrigins : [''];

  for (const origin of origins) {
    const cleanOrigin = origin ? origin.replace(/\/+$/, '') : '';
    const endpoint = cleanOrigin
      ? `${cleanOrigin}/api/clip-mp4?ext=${encodeURIComponent(currentExtension)}`
      : `/api/clip-mp4?ext=${encodeURIComponent(currentExtension)}`;
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 90_000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': currentMimeType || 'application/octet-stream',
        },
        body: blob,
        signal: controller.signal,
      }).finally(() => {
        window.clearTimeout(timer);
      });

      if (res.ok) {
        const mp4Blob = await res.blob();
        if (mp4Blob && mp4Blob.size > 0) {
          return {
            blob: mp4Blob.type === 'video/mp4' ? mp4Blob : new Blob([mp4Blob], { type: 'video/mp4' }),
            mimeType: 'video/mp4',
            extension: 'mp4',
          };
        }
      }
    } catch {
      // Try next origin or fall back to original browser-recorded blob
    }
  }

  return {
    blob,
    mimeType: currentMimeType,
    extension: currentExtension,
  };
}

export function sanitizeClipFilename(rawTitle: string, extension: 'mp4' | 'webm'): string {
  const cleanBase = rawTitle
    .trim()
    .replace(/[^a-zA-Z0-9._\-\s]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  const base = cleanBase || `collabextra-clip-${Date.now()}`;
  return `${base}.${extension}`;
}

export async function convertAndStoreClipMp4(
  blob: Blob,
  currentMimeType: string,
  currentExtension: 'mp4' | 'webm' | 'ts',
  options?: {
    title?: string;
    trimStartSec?: number;
    durationSec?: number;
    signal?: AbortSignal;
    backendOrigins?: string[];
  }
): Promise<{
  downloadUrl?: string;
  blob?: Blob;
  filename: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
}> {
  const safeTitle = options?.title?.trim() || 'Clip';
  if (!blob || blob.size === 0) {
    throw new Error('Recorded clip was empty.');
  }

  const origins =
    options?.backendOrigins && options.backendOrigins.length > 0 ? options.backendOrigins : [''];

  const qs = new URLSearchParams({
    ext: currentExtension,
    store: '1',
    title: safeTitle,
  });
  if (typeof options?.trimStartSec === 'number' && options.trimStartSec > 0.01) {
    qs.set('trimStart', options.trimStartSec.toFixed(3));
  }
  if (typeof options?.durationSec === 'number' && options.durationSec >= 1) {
    qs.set('duration', options.durationSec.toFixed(3));
  }

  for (const origin of origins) {
    const cleanOrigin = origin ? origin.replace(/\/+$/, '') : '';
    const endpoint = cleanOrigin
      ? `${cleanOrigin}/api/clip-mp4?${qs.toString()}`
      : `/api/clip-mp4?${qs.toString()}`;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': currentMimeType || 'application/octet-stream',
        },
        body: blob,
        signal: options?.signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          downloadUrl?: string;
          filename?: string;
        };
        if (data.ok && data.downloadUrl && data.filename) {
          const resolvedDownloadUrl =
            cleanOrigin && data.downloadUrl.startsWith('/')
              ? `${cleanOrigin}${data.downloadUrl}`
              : data.downloadUrl;
          return {
            downloadUrl: resolvedDownloadUrl,
            filename: data.filename,
            mimeType: 'video/mp4',
            extension: 'mp4',
          };
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Try next origin
    }
  }

  const fallbackExt: 'mp4' | 'webm' = currentExtension === 'mp4' ? 'mp4' : 'webm';
  const converted = await convertClipToUniversalMp4(blob, currentMimeType, fallbackExt, {
    backendOrigins: origins,
  });
  return {
    blob: converted.blob,
    filename: sanitizeClipFilename(safeTitle, converted.extension),
    mimeType: converted.mimeType,
    extension: converted.extension,
  };
}

export function triggerServerClipDownload(downloadUrl: string, filename: string): void {
  if (typeof document === 'undefined') return;

  if (isIosDevice()) {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.src = downloadUrl;
    document.body.appendChild(iframe);
    window.setTimeout(() => {
      iframe.remove();
    }, 60_000);
    return;
  }

  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
  }, 1500);
}

export function downloadClipBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
  }, 1500);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
