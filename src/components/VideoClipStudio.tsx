import {
  Check,
  Download,
  Loader2,
  Pause,
  Play,
  Radio,
  Scissors,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  cancelClipSaveJob,
  dismissClipSaveJob,
  enqueueBackgroundClipSave,
  useClipSaveJobs,
} from '../utils/clipSaveQueue';
import {
  getMuxThumbnailUrl,
  PlaybackFrameStore,
} from '../utils/timelineThumbnails';
import {
  ClipCaptureHandle,
  convertAndStoreClipMp4,
  isVideoClippingSupported,
  sanitizeClipFilename,
  startVideoClipRecorder,
  triggerServerClipDownload,
} from '../utils/videoClipper';

const MIN_CLIP_SPAN_SECONDS = 2;
const MAX_CLIP_SPAN_SECONDS = 60;
const TIMELINE_WINDOW_SECONDS = 120;

function formatClipClock(totalSeconds: number, showTenths = false): string {
  const safe = Math.max(0, totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secsFloat = safe % 60;

  if (showTenths) {
    const wholeSecs = Math.floor(secsFloat);
    const tenths = Math.floor((secsFloat - wholeSecs) * 10);
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
  }

  const whole = Math.floor(secsFloat);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}`;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export interface ClipPlaybackPosition {
  currentSec: number;
  durationSec: number;
  isBehindLive?: boolean;
}

export interface ClipFastExtractResult {
  downloadUrl?: string;
  blob?: Blob;
  filename: string;
  durationSeconds?: number;
}

export interface ClipPlaybackAdapter {
  getVideoElement: () => HTMLVideoElement | null;
  getPlaybackPosition: () => ClipPlaybackPosition | null;
  seekToOffset: (offsetSec: number) => void;
  jumpToLive?: () => void;
  extractClipFast?: (
    params: { startSec: number; endSec: number; title: string },
    onProgress?: (pct: number) => void,
    signal?: AbortSignal
  ) => Promise<ClipFastExtractResult | null>;
}

export interface UseVideoClipStudioOptions {
  adapter: ClipPlaybackAdapter;
  title: string;
  isLive: boolean;
  frameStore?: PlaybackFrameStore | null;
  muxPlaybackId?: string | null;
  fallbackPosterSrc?: string | null;
}

export interface VideoClipStudioController {
  isSupported: boolean;
  isEditorOpen: boolean;
  isPlayingPreview: boolean;
  isExporting: boolean;
  exportProgress: number;
  exportElapsedSec: number;
  exportTotalSec: number;
  isSourceMuted: boolean;
  clipError: string | null;
  totalDurationSec: number;
  playheadSec: number;
  clipStart: number;
  clipEnd: number;
  clipTitle: string;
  isLive: boolean;
  hasJumpToLive: boolean;
  thumbnailVersion: number;
  getThumbnailAtOffset: (offsetSec: number) => string | null;
  setClipTitle: (title: string) => void;
  openEditor: () => void;
  closeEditor: (forceGoLive?: boolean) => void;
  toggleEditor: () => void;
  toggleMuteSource: () => void;
  unmuteSource: () => void;
  togglePreviewPlay: () => void;
  updateClipRange: (start: number, end: number, previewSeekSec?: number, pauseWhileDrag?: boolean) => void;
  finishRangeDrag: (seekSec?: number) => void;
  applyPresetDuration: (seconds: number) => void;
  jumpSelectionAroundOffset: (centerSec: number) => void;
  startExport: () => Promise<void>;
  cancelExport: () => void;
  dismissError: () => void;
}

export function useVideoClipStudio({
  adapter,
  title,
  isLive,
  frameStore,
  muxPlaybackId,
  fallbackPosterSrc,
}: UseVideoClipStudioOptions): VideoClipStudioController {
  const [isSupported] = useState(() => isVideoClippingSupported());
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [thumbnailVersion, setThumbnailVersion] = useState(0);
  const [isPlayingPreview, setIsPlayingPreview] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportElapsedSec, setExportElapsedSec] = useState(0);
  const [exportTotalSec, setExportTotalSec] = useState(0);
  const [isSourceMuted, setIsSourceMuted] = useState(false);
  const [clipError, setClipError] = useState<string | null>(null);

  const [totalDurationSec, setTotalDurationSec] = useState(0);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [clipStart, setClipStart] = useState(0);
  const [clipEnd, setClipEnd] = useState(0);
  const [clipTitle, setClipTitle] = useState('');

  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;

  const titleRef = useRef(title);
  titleRef.current = title;

  const clipStartRef = useRef(clipStart);
  const clipEndRef = useRef(clipEnd);
  const isPlayingPreviewRef = useRef(isPlayingPreview);
  const isExportingRef = useRef(isExporting);
  const isDraggingRef = useRef(false);
  const hasInitializedRangeRef = useRef(false);
  const lastLoopSeekAtRef = useRef(0);
  const seekGuardUntilRef = useRef(0);
  const userPausedPreviewRef = useRef(false);
  const wasPreviewPlayingBeforeHiddenRef = useRef(false);
  const preClipStateRef = useRef<{ offsetSec: number; wasBehindLive: boolean } | null>(null);

  clipStartRef.current = clipStart;
  clipEndRef.current = clipEnd;
  isPlayingPreviewRef.current = isPlayingPreview;
  isExportingRef.current = isExporting;

  const captureHandleRef = useRef<ClipCaptureHandle | null>(null);
  const exportAbortRef = useRef<(() => void) | null>(null);

  const syncSourceMute = useCallback(() => {
    const videoEl = adapterRef.current.getVideoElement();
    if (!videoEl) return;
    setIsSourceMuted(Boolean(videoEl.muted || videoEl.volume === 0));
  }, []);

  const clearExportResources = useCallback(() => {
    if (exportAbortRef.current) {
      exportAbortRef.current();
      exportAbortRef.current = null;
    }
    if (captureHandleRef.current) {
      captureHandleRef.current.cancel();
      captureHandleRef.current = null;
    }
    setIsExporting(false);
    setExportProgress(0);
    setExportElapsedSec(0);
    setExportTotalSec(0);
  }, []);

  useEffect(() => {
    if (!frameStore || !isEditorOpen) return;
    setThumbnailVersion(frameStore.getVersion());
    return frameStore.subscribe(() => {
      setThumbnailVersion(frameStore.getVersion());
    });
  }, [frameStore, isEditorOpen]);

  const getThumbnailAtOffset = useCallback(
    (offsetSec: number): string | null => {
      if (muxPlaybackId) {
        return getMuxThumbnailUrl(muxPlaybackId, offsetSec, 160);
      }
      if (frameStore) {
        return frameStore.getNearestFrame(offsetSec, 60) || fallbackPosterSrc || null;
      }
      return fallbackPosterSrc || null;
    },
    [fallbackPosterSrc, frameStore, muxPlaybackId]
  );

  useEffect(() => {
    return () => {
      clearExportResources();
    };
  }, [clearExportResources]);

  const initializeSelectionFromPos = useCallback((pos: ClipPlaybackPosition) => {
    const dur = Math.max(0, pos.durationSec);
    if (dur < MIN_CLIP_SPAN_SECONDS) {
      hasInitializedRangeRef.current = false;
      setClipStart(0);
      setClipEnd(dur);
      return;
    }

    const defaultSpan = Math.min(30, dur);
    const anchorEnd = clamp(
      pos.currentSec >= MIN_CLIP_SPAN_SECONDS ? pos.currentSec : defaultSpan,
      MIN_CLIP_SPAN_SECONDS,
      dur
    );
    const nextStart = Math.max(0, anchorEnd - Math.min(defaultSpan, anchorEnd));
    const nextEnd = Math.max(nextStart + Math.min(MIN_CLIP_SPAN_SECONDS, dur), anchorEnd);

    hasInitializedRangeRef.current = true;
    userPausedPreviewRef.current = false;
    setClipStart(nextStart);
    setClipEnd(nextEnd);
    setPlayheadSec(nextStart);
    const now = performance.now();
    lastLoopSeekAtRef.current = now;
    seekGuardUntilRef.current = now + 1200;
    adapterRef.current.seekToOffset(nextStart);

    const videoEl = adapterRef.current.getVideoElement();
    if (videoEl && videoEl.paused) {
      void videoEl.play().catch(() => {});
    }
    setIsPlayingPreview(true);
  }, []);

  const openEditor = useCallback(() => {
    setClipError(null);
    userPausedPreviewRef.current = false;
    syncSourceMute();
    const cleanBase = titleRef.current.split(' · ')[0]?.trim() || 'Clip';
    setClipTitle(`${cleanBase} Clip`);

    const pos = adapterRef.current.getPlaybackPosition();
    if (pos) {
      preClipStateRef.current = {
        offsetSec: pos.currentSec,
        wasBehindLive: Boolean(pos.isBehindLive),
      };
      setTotalDurationSec(pos.durationSec);
      setPlayheadSec(pos.currentSec);
      initializeSelectionFromPos(pos);
    } else {
      preClipStateRef.current = null;
      hasInitializedRangeRef.current = false;
      setTotalDurationSec(0);
      setPlayheadSec(0);
      setClipStart(0);
      setClipEnd(0);
    }

    setIsEditorOpen(true);
  }, [initializeSelectionFromPos, syncSourceMute]);

  const closeEditor = useCallback(
    (forceGoLive = false) => {
      clearExportResources();
      isDraggingRef.current = false;
      setIsEditorOpen(false);
      setClipError(null);

      const saved = preClipStateRef.current;
      preClipStateRef.current = null;

      const videoEl = adapterRef.current.getVideoElement();
      if (videoEl && videoEl.paused) {
        void videoEl.play().catch(() => {});
      }

      if (forceGoLive || (isLive && saved && !saved.wasBehindLive)) {
        adapterRef.current.jumpToLive?.();
      } else if (saved && !isLive) {
        // Leave user at current preview or restore smoothly? On VOD, leaving playhead or restoring saved is nice;
        // if they only wanted a clip and closed, restoring where they left off feels seamless.
        adapterRef.current.seekToOffset(saved.offsetSec);
      }
    },
    [clearExportResources, isLive]
  );

  const toggleEditor = useCallback(() => {
    if (isEditorOpen) {
      closeEditor(false);
    } else {
      openEditor();
    }
  }, [closeEditor, isEditorOpen, openEditor]);

  const unmuteSource = useCallback(() => {
    const videoEl = adapterRef.current.getVideoElement();
    if (!videoEl) return;
    videoEl.muted = false;
    if (videoEl.volume === 0) {
      videoEl.volume = 1;
    }
    setIsSourceMuted(false);
  }, []);

  const toggleMuteSource = useCallback(() => {
    const videoEl = adapterRef.current.getVideoElement();
    if (!videoEl) return;
    const nextMuted = !(videoEl.muted || videoEl.volume === 0);
    videoEl.muted = nextMuted;
    if (!nextMuted && videoEl.volume === 0) {
      videoEl.volume = 1;
    }
    setIsSourceMuted(nextMuted);
  }, []);

  const togglePreviewPlay = useCallback(() => {
    if (isExportingRef.current) return;
    const videoEl = adapterRef.current.getVideoElement();
    if (!videoEl) return;

    if (videoEl.paused) {
      userPausedPreviewRef.current = false;
      const pos = adapterRef.current.getPlaybackPosition();
      if (pos && (pos.currentSec < clipStartRef.current || pos.currentSec >= clipEndRef.current)) {
        const now = performance.now();
        lastLoopSeekAtRef.current = now;
        seekGuardUntilRef.current = now + 1000;
        adapterRef.current.seekToOffset(clipStartRef.current);
      }
      void videoEl.play().catch(() => {});
      setIsPlayingPreview(true);
    } else {
      userPausedPreviewRef.current = true;
      videoEl.pause();
      setIsPlayingPreview(false);
    }
  }, []);

  const updateClipRange = useCallback(
    (nextStart: number, nextEnd: number, previewSeekSec?: number, pauseWhileDrag = false) => {
      isDraggingRef.current = pauseWhileDrag;
      const pos = adapterRef.current.getPlaybackPosition();
      const maxDur = Math.max(pos?.durationSec ?? totalDurationSec, MIN_CLIP_SPAN_SECONDS);
      const minSpan = Math.min(MIN_CLIP_SPAN_SECONDS, maxDur);

      let s = clamp(nextStart, 0, Math.max(0, maxDur - minSpan));
      let e = clamp(nextEnd, s + minSpan, maxDur);
      if (e - s > MAX_CLIP_SPAN_SECONDS) {
        e = s + MAX_CLIP_SPAN_SECONDS;
      }

      setClipStart(s);
      setClipEnd(e);
      clipStartRef.current = s;
      clipEndRef.current = e;

      if (typeof previewSeekSec === 'number' && Number.isFinite(previewSeekSec)) {
        const clampedSeek = clamp(previewSeekSec, 0, maxDur);
        const videoEl = adapterRef.current.getVideoElement();
        if (pauseWhileDrag && videoEl && !videoEl.paused) {
          videoEl.pause();
          setIsPlayingPreview(false);
        }
        const now = performance.now();
        lastLoopSeekAtRef.current = now;
        seekGuardUntilRef.current = now + 1000;
        adapterRef.current.seekToOffset(clampedSeek);
        setPlayheadSec(clampedSeek);
      }
    },
    [totalDurationSec]
  );

  const finishRangeDrag = useCallback((seekSec?: number) => {
    isDraggingRef.current = false;
    userPausedPreviewRef.current = false;
    const target = clamp(
      seekSec ?? clipStartRef.current,
      clipStartRef.current,
      clipEndRef.current
    );
    const now = performance.now();
    lastLoopSeekAtRef.current = now;
    seekGuardUntilRef.current = now + 1200;
    adapterRef.current.seekToOffset(target);
    setPlayheadSec(target);

    const videoEl = adapterRef.current.getVideoElement();
    if (videoEl && videoEl.paused) {
      void videoEl.play().catch(() => {});
    }
    setIsPlayingPreview(true);
  }, []);

  const applyPresetDuration = useCallback(
    (seconds: number) => {
      if (isExportingRef.current) return;
      const pos = adapterRef.current.getPlaybackPosition();
      const maxDur = pos?.durationSec ?? totalDurationSec;
      if (maxDur < MIN_CLIP_SPAN_SECONDS) return;

      userPausedPreviewRef.current = false;
      const targetSpan = Math.min(seconds, maxDur, MAX_CLIP_SPAN_SECONDS);
      let nextEnd = clamp(clipEndRef.current, targetSpan, maxDur);
      let nextStart = Math.max(0, nextEnd - targetSpan);
      if (nextEnd - nextStart < targetSpan) {
        nextEnd = Math.min(maxDur, nextStart + targetSpan);
      }

      updateClipRange(nextStart, nextEnd, nextStart, false);
      const videoEl = adapterRef.current.getVideoElement();
      if (videoEl && videoEl.paused) {
        void videoEl.play().catch(() => {});
      }
      setIsPlayingPreview(true);
    },
    [totalDurationSec, updateClipRange]
  );

  const jumpSelectionAroundOffset = useCallback(
    (centerSec: number) => {
      if (isExportingRef.current) return;
      const pos = adapterRef.current.getPlaybackPosition();
      const maxDur = pos?.durationSec ?? totalDurationSec;
      if (maxDur < MIN_CLIP_SPAN_SECONDS) return;

      userPausedPreviewRef.current = false;
      const currentSpan = clamp(
        clipEndRef.current - clipStartRef.current || 30,
        Math.min(MIN_CLIP_SPAN_SECONDS, maxDur),
        Math.min(MAX_CLIP_SPAN_SECONDS, maxDur)
      );
      const half = currentSpan / 2;
      let nextStart = clamp(centerSec - half, 0, Math.max(0, maxDur - currentSpan));
      const nextEnd = Math.min(maxDur, nextStart + currentSpan);

      updateClipRange(nextStart, nextEnd, nextStart, false);
      const videoEl = adapterRef.current.getVideoElement();
      if (videoEl && videoEl.paused) {
        void videoEl.play().catch(() => {});
      }
      setIsPlayingPreview(true);
    },
    [totalDurationSec, updateClipRange]
  );

  // Live DVR growth + smooth loop playback within [clipStart, clipEnd]
  useEffect(() => {
    if (!isEditorOpen) return;

    let lastReportedDur = -1;
    let lastReportedPlayhead = -1;

    const tick = () => {
      syncSourceMute();
      const pos = adapterRef.current.getPlaybackPosition();
      if (!pos) return;

      if (Math.abs(pos.durationSec - lastReportedDur) >= 0.5) {
        lastReportedDur = pos.durationSec;
        setTotalDurationSec(pos.durationSec);
      }

      if (!hasInitializedRangeRef.current && pos.durationSec >= MIN_CLIP_SPAN_SECONDS) {
        initializeSelectionFromPos(pos);
        return;
      }

      if (isExportingRef.current || isDraggingRef.current) return;

      const videoEl = adapterRef.current.getVideoElement();
      const now = performance.now();
      const isSeekingNow = Boolean(videoEl?.seeking) || now < seekGuardUntilRef.current;

      if (!isSeekingNow && Math.abs(pos.currentSec - lastReportedPlayhead) >= 0.15) {
        lastReportedPlayhead = pos.currentSec;
        setPlayheadSec(pos.currentSec);
      }

      if (videoEl && frameStore && !videoEl.paused && !videoEl.seeking) {
        frameStore.recordFrame(pos.currentSec, videoEl, 2.0);
      }
      const actuallyPlaying = Boolean(videoEl && !videoEl.paused);
      if (actuallyPlaying !== isPlayingPreviewRef.current) {
        setIsPlayingPreview(actuallyPlaying);
      }

      if (!hasInitializedRangeRef.current || !actuallyPlaying || isSeekingNow) return;

      const sinceSeekMs = now - lastLoopSeekAtRef.current;
      if (sinceSeekMs < 900) return;

      if (pos.currentSec >= clipEndRef.current - 0.1 || pos.currentSec < clipStartRef.current - 1.5) {
        lastLoopSeekAtRef.current = now;
        seekGuardUntilRef.current = now + 1000;
        adapterRef.current.seekToOffset(clipStartRef.current);
        lastReportedPlayhead = clipStartRef.current;
        setPlayheadSec(clipStartRef.current);
      }
    };

    const handleClipVisibility = () => {
      const videoEl = adapterRef.current.getVideoElement();
      if (document.visibilityState === 'hidden') {
        wasPreviewPlayingBeforeHiddenRef.current = Boolean(
          videoEl && !videoEl.paused && !userPausedPreviewRef.current
        );
        return;
      }
      if (document.visibilityState === 'visible') {
        if (
          !isExportingRef.current &&
          !isDraggingRef.current &&
          !userPausedPreviewRef.current &&
          wasPreviewPlayingBeforeHiddenRef.current &&
          videoEl?.paused
        ) {
          void videoEl.play().catch(() => {});
          setIsPlayingPreview(true);
        }
        tick();
      }
    };

    tick();
    const interval = window.setInterval(tick, 200);
    document.addEventListener('visibilitychange', handleClipVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleClipVisibility);
    };
  }, [frameStore, initializeSelectionFromPos, isEditorOpen, syncSourceMute]);

  const startExport = useCallback(async () => {
    if (isExportingRef.current) return;

    const startSec = clipStartRef.current;
    const endSec = clipEndRef.current;
    const span = Math.max(MIN_CLIP_SPAN_SECONDS, endSec - startSec);
    const finalName =
      clipTitle.trim() || `${titleRef.current.split(' · ')[0]?.trim() || 'Clip'} Clip`;

    setClipError(null);

    const fastExtractor = adapterRef.current.extractClipFast;
    if (fastExtractor) {
      // Immediately return the viewer to live / normal playback while extraction & auto-save run in background
      closeEditor(false);
      enqueueBackgroundClipSave({
        title: finalName,
        durationSeconds: span,
        task: async ({ onProgress, signal }) => {
          const fastResult = await fastExtractor(
            { startSec, endSec, title: finalName },
            onProgress,
            signal
          );
          if (!fastResult) {
            throw new Error('Could not save clip for this range — try a more recent moment.');
          }
          return fastResult;
        },
      });
      return;
    }

    const videoEl = adapterRef.current.getVideoElement();
    if (!videoEl) {
      setClipError('Player is not ready yet — wait a moment and try again.');
      return;
    }

    setIsExporting(true);
    setExportProgress(0);
    setExportElapsedSec(0);
    setExportTotalSec(span);

    let aborted = false;
    let checkTimer = 0;

    exportAbortRef.current = () => {
      aborted = true;
      if (checkTimer) window.clearInterval(checkTimer);
    };

    try {
      videoEl.pause();
      adapterRef.current.seekToOffset(startSec);

      await new Promise<void>((resolve) => {
        let done = false;
        const finishSeek = () => {
          if (done) return;
          done = true;
          videoEl.removeEventListener('seeked', finishSeek);
          window.clearTimeout(timeoutId);
          resolve();
        };
        videoEl.addEventListener('seeked', finishSeek);
        const timeoutId = window.setTimeout(finishSeek, 650);
      });

      if (aborted) return;
      await new Promise((r) => window.setTimeout(r, 120));
      if (aborted) return;

      videoEl.playbackRate = 1;
      await videoEl.play().catch(() => {});
      if (aborted) return;

      const handle = startVideoClipRecorder(videoEl, {
        maxDurationSeconds: span + 3,
        onError: (msg) => {
          if (!aborted) {
            clearExportResources();
            setClipError(msg);
          }
        },
      });
      captureHandleRef.current = handle;

      const startedAt = performance.now();

      await new Promise<void>((resolve) => {
        const finishCapture = () => {
          if (checkTimer) {
            window.clearInterval(checkTimer);
            checkTimer = 0;
          }
          resolve();
        };

        checkTimer = window.setInterval(() => {
          if (aborted) {
            finishCapture();
            return;
          }

          const wallElapsed = (performance.now() - startedAt) / 1000;
          const pos = adapterRef.current.getPlaybackPosition();
          const offsetElapsed = pos ? Math.max(0, pos.currentSec - startSec) : wallElapsed;
          const displayElapsed = Math.min(span, Math.max(wallElapsed, offsetElapsed));

          setExportElapsedSec(displayElapsed);
          setExportProgress(Math.min(99, Math.round((displayElapsed / span) * 100)));

          const reachedEndOffset =
            wallElapsed >= 0.35 && pos !== null && pos.currentSec >= endSec - 0.05;
          const reachedMaxWall = wallElapsed >= span + 0.35;

          if (reachedEndOffset || reachedMaxWall || videoEl.ended) {
            finishCapture();
          }
        }, 75);
      });

      if (aborted) return;

      const rawBlob = await handle.stop();
      captureHandleRef.current = null;
      exportAbortRef.current = null;

      if (aborted || rawBlob.size === 0) {
        setIsExporting(false);
        if (!aborted) {
          setClipError('Exported clip was empty — keep the video playing and try again.');
        }
        return;
      }

      setIsExporting(false);
      setExportProgress(0);
      closeEditor(false);

      enqueueBackgroundClipSave({
        title: finalName,
        durationSeconds: span,
        task: async ({ onProgress, signal }) => {
          onProgress(70);
          const stored = await convertAndStoreClipMp4(rawBlob, handle.mimeType, handle.extension, {
            title: finalName,
            signal,
          });
          onProgress(100);
          return {
            downloadUrl: stored.downloadUrl,
            blob: stored.blob,
            filename: stored.filename || sanitizeClipFilename(finalName, stored.extension),
            durationSeconds: span,
          };
        },
      });
    } catch (err) {
      if (!aborted) {
        clearExportResources();
        setClipError(err instanceof Error ? err.message : 'Unable to create clip.');
      }
    }
  }, [clearExportResources, clipTitle, closeEditor]);

  const cancelExport = useCallback(() => {
    clearExportResources();
  }, [clearExportResources]);

  const dismissError = useCallback(() => {
    setClipError(null);
  }, []);

  return {
    isSupported,
    isEditorOpen,
    isPlayingPreview,
    isExporting,
    exportProgress,
    exportElapsedSec,
    exportTotalSec,
    isSourceMuted,
    clipError,
    totalDurationSec,
    playheadSec,
    clipStart,
    clipEnd,
    clipTitle,
    isLive,
    hasJumpToLive: Boolean(adapter.jumpToLive),
    thumbnailVersion,
    getThumbnailAtOffset,
    setClipTitle,
    openEditor,
    closeEditor,
    toggleEditor,
    toggleMuteSource,
    unmuteSource,
    togglePreviewPlay,
    updateClipRange,
    finishRangeDrag,
    applyPresetDuration,
    jumpSelectionAroundOffset,
    startExport,
    cancelExport,
    dismissError,
  };
}

export function ClipControlHud({
  studio,
}: {
  studio: VideoClipStudioController;
  bottomOffsetClass?: string;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const overviewRef = useRef<HTMLDivElement | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{ timeSec: number; pct: number } | null>(null);

  const totalDur = Math.max(0, studio.totalDurationSec);
  const canSelectClip = totalDur >= MIN_CLIP_SPAN_SECONDS;

  // Compute zoom window [windowStart, windowEnd] up to 120s around the clip selection
  const { windowStart, windowEnd } = useMemo(() => {
    if (totalDur <= TIMELINE_WINDOW_SECONDS) {
      return { windowStart: 0, windowEnd: Math.max(MIN_CLIP_SPAN_SECONDS, totalDur) };
    }
    const center = (studio.clipStart + studio.clipEnd) / 2;
    const half = TIMELINE_WINDOW_SECONDS / 2;
    let wStart = clamp(center - half, 0, totalDur - TIMELINE_WINDOW_SECONDS);
    const wEnd = wStart + TIMELINE_WINDOW_SECONDS;
    // Guarantee full selection sits inside the window if clip span <= TIMELINE_WINDOW_SECONDS
    if (studio.clipStart < wStart) {
      wStart = Math.max(0, studio.clipStart - 4);
    } else if (studio.clipEnd > wEnd) {
      wStart = Math.min(totalDur - TIMELINE_WINDOW_SECONDS, studio.clipEnd - TIMELINE_WINDOW_SECONDS + 4);
    }
    return {
      windowStart: wStart,
      windowEnd: Math.min(totalDur, wStart + TIMELINE_WINDOW_SECONDS),
    };
  }, [studio.clipEnd, studio.clipStart, totalDur]);

  const windowSpan = Math.max(0.5, windowEnd - windowStart);

  const startHandleDrag = (
    mode: 'start' | 'end' | 'move' | 'scrub',
    e: ReactPointerEvent<HTMLElement>
  ) => {
    if (!canSelectClip || studio.isExporting) return;
    e.preventDefault();
    e.stopPropagation();

    const trackEl = trackRef.current;
    if (!trackEl) return;

    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;

    const initialClientX = e.clientX;
    const initialStart = studio.clipStart;
    const initialEnd = studio.clipEnd;
    const initialSpan = Math.max(MIN_CLIP_SPAN_SECONDS, initialEnd - initialStart);

    const clientXToTime = (clientX: number) => {
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      return windowStart + ratio * windowSpan;
    };

    let lastSeekCallAt = 0;

    if (mode === 'scrub') {
      const targetTime = clientXToTime(e.clientX);
      const half = initialSpan / 2;
      const nextStart = clamp(targetTime - half, 0, Math.max(0, totalDur - initialSpan));
      const nextEnd = Math.min(totalDur, nextStart + initialSpan);
      studio.updateClipRange(nextStart, nextEnd, nextStart, true);
    }

    const handleMove = (ev: PointerEvent) => {
      const now = performance.now();
      const shouldSeek = now - lastSeekCallAt > 110;

      if (mode === 'start') {
        const minSpan = Math.min(MIN_CLIP_SPAN_SECONDS, totalDur);
        const minAllowed = Math.max(0, initialEnd - MAX_CLIP_SPAN_SECONDS);
        const maxAllowed = Math.max(minAllowed, initialEnd - minSpan);
        const nextStart = clamp(clientXToTime(ev.clientX), minAllowed, maxAllowed);
        if (shouldSeek) lastSeekCallAt = now;
        studio.updateClipRange(nextStart, initialEnd, shouldSeek ? nextStart : undefined, true);
        setHoverPreview({
          timeSec: nextStart,
          pct: clamp(((nextStart - windowStart) / windowSpan) * 100, 0, 100),
        });
      } else if (mode === 'end') {
        const minSpan = Math.min(MIN_CLIP_SPAN_SECONDS, totalDur);
        const minAllowed = Math.min(totalDur, initialStart + minSpan);
        const maxAllowed = Math.min(totalDur, initialStart + MAX_CLIP_SPAN_SECONDS);
        const nextEnd = clamp(clientXToTime(ev.clientX), minAllowed, maxAllowed);
        if (shouldSeek) lastSeekCallAt = now;
        studio.updateClipRange(
          initialStart,
          nextEnd,
          shouldSeek ? Math.max(initialStart, nextEnd - 0.6) : undefined,
          true
        );
        setHoverPreview({
          timeSec: nextEnd,
          pct: clamp(((nextEnd - windowStart) / windowSpan) * 100, 0, 100),
        });
      } else if (mode === 'move' || mode === 'scrub') {
        const deltaPx = ev.clientX - initialClientX;
        const deltaSec = (deltaPx / rect.width) * windowSpan;
        const baseStart = mode === 'scrub' ? clientXToTime(initialClientX) - initialSpan / 2 : initialStart;
        const nextStart = clamp(baseStart + deltaSec, 0, Math.max(0, totalDur - initialSpan));
        const nextEnd = Math.min(totalDur, nextStart + initialSpan);
        if (shouldSeek) lastSeekCallAt = now;
        studio.updateClipRange(nextStart, nextEnd, shouldSeek ? nextStart : undefined, true);
        setHoverPreview({
          timeSec: nextStart,
          pct: clamp(((nextStart - windowStart) / windowSpan) * 100, 0, 100),
        });
      }
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      setHoverPreview(null);
      studio.finishRangeDrag();
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleOverviewPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canSelectClip || studio.isExporting) return;
    e.preventDefault();
    e.stopPropagation();

    const el = overviewRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;

    const jumpAt = (clientX: number) => {
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      studio.jumpSelectionAroundOffset(ratio * totalDur);
    };

    jumpAt(e.clientX);

    const onMove = (ev: PointerEvent) => {
      jumpAt(ev.clientX);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (!studio.isSupported) return null;

  const stopBubble = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
  };

  if (!studio.isEditorOpen && studio.clipError) {
    return (
      <div
        data-player-controls="true"
        onClick={stopBubble}
        onMouseDown={stopBubble}
        onPointerDown={stopBubble}
        onTouchStart={stopBubble}
        className="absolute bottom-20 left-1/2 -translate-x-1/2 z-[100000] flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#161614]/95 border border-red-500/40 text-white text-xs font-medium shadow-2xl backdrop-blur-md max-w-[92vw]"
      >
        <span>{studio.clipError}</span>
        <button
          type="button"
          onClick={studio.dismissError}
          aria-label="Dismiss clip error"
          className="p-1 rounded hover:bg-white/15 text-white/80 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (!studio.isEditorOpen) return null;

  const leftPct = clamp(((studio.clipStart - windowStart) / windowSpan) * 100, 0, 100);
  const rightPct = clamp(((studio.clipEnd - windowStart) / windowSpan) * 100, leftPct, 100);
  const widthPct = Math.max(2, rightPct - leftPct);
  const playheadPct = clamp(((studio.playheadSec - windowStart) / windowSpan) * 100, 0, 100);
  const selectedSpan = Math.max(0, studio.clipEnd - studio.clipStart);

  return (
    <div
      data-player-controls="true"
      onClick={stopBubble}
      onMouseDown={stopBubble}
      onPointerDown={stopBubble}
      onTouchStart={stopBubble}
      className="absolute inset-x-0 bottom-0 z-[100000] px-2.5 sm:px-5 pb-2.5 sm:pb-4 pt-10 bg-gradient-to-t from-black via-black/90 to-transparent pointer-events-none"
    >
      <div className="pointer-events-auto mx-auto max-w-4xl rounded-2xl bg-[#121211]/95 border border-white/12 shadow-2xl p-3 sm:p-4 text-white space-y-2.5">
        {/* Top Row: Selected Range / Audio / Live / Close */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Scissors className="w-4 h-4 text-white/80 shrink-0" />
            {canSelectClip ? (
              <span className="text-xs sm:text-sm font-semibold tabular-nums text-white truncate">
                {formatClipClock(studio.clipStart, true)} – {formatClipClock(studio.clipEnd, true)}
                <span className="text-white/50 font-medium ml-1.5">
                  · {selectedSpan.toFixed(1)}s
                </span>
              </span>
            ) : (
              <span className="text-xs text-white/75">
                Buffering playback… ({Math.floor(totalDur)}s)
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={studio.toggleMuteSource}
              disabled={studio.isExporting}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] sm:text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                studio.isSourceMuted
                  ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-200'
                  : 'bg-white/8 hover:bg-white/15 border-white/10 text-white/85'
              }`}
              title={studio.isSourceMuted ? 'Unmute to include audio in clip' : 'Mute clip audio'}
            >
              {studio.isSourceMuted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5 shrink-0" />
                  <span>Audio Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Audio On</span>
                </>
              )}
            </button>

            {studio.isLive && studio.hasJumpToLive && (
              <button
                type="button"
                onClick={() => studio.closeEditor(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/8 hover:bg-red-600/80 border border-white/12 text-white text-[11px] sm:text-xs font-medium transition cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5 text-red-400 shrink-0" />
                <span className="hidden xs:inline">Live</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => studio.closeEditor(false)}
              aria-label="Close clip editor"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-white/12 text-white/70 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Full Playback Overview Minibar (shown whenever playback exceeds 2 minutes) */}
        {canSelectClip && totalDur > TIMELINE_WINDOW_SECONDS && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-white/50 tabular-nums">
              <span>Full playback ({formatClipClock(totalDur)})</span>
              <span>
                {formatClipClock(windowStart)} – {formatClipClock(windowEnd)}
              </span>
            </div>
            <div
              ref={overviewRef}
              onPointerDown={handleOverviewPointerDown}
              className="relative h-2.5 w-full rounded-full bg-white/10 hover:bg-white/15 cursor-pointer touch-none overflow-hidden"
            >
              <div
                className="absolute inset-y-0 bg-white/20 rounded-full"
                style={{
                  left: `${(windowStart / totalDur) * 100}%`,
                  width: `${Math.max(2, ((windowEnd - windowStart) / totalDur) * 100)}%`,
                }}
              />
              <div
                className="absolute inset-y-0 bg-white rounded-full"
                style={{
                  left: `${(studio.clipStart / totalDur) * 100}%`,
                  width: `${Math.max(1.5, ((studio.clipEnd - studio.clipStart) / totalDur) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Modern Filmstrip Timeline with White Bracket Handles */}
        {canSelectClip ? (
          <div className="space-y-1 relative">
            {hoverPreview && (
              <div
                className="pointer-events-none absolute -top-24 -translate-x-1/2 z-20 flex flex-col items-center"
                style={{ left: `${clamp(hoverPreview.pct, 10, 90)}%` }}
              >
                <div className="w-28 sm:w-32 aspect-video rounded-lg overflow-hidden border border-white/30 bg-black shadow-2xl relative">
                  {studio.getThumbnailAtOffset(hoverPreview.timeSec) ? (
                    <img
                      src={studio.getThumbnailAtOffset(hoverPreview.timeSec) || ''}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-[#1C1C1A]" />
                  )}
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-semibold tabular-nums text-white">
                    {formatClipClock(hoverPreview.timeSec, true)}
                  </span>
                </div>
              </div>
            )}

            <div
              ref={trackRef}
              data-thumb-ver={studio.thumbnailVersion}
              onPointerDown={(e) => startHandleDrag('scrub', e)}
              onPointerMove={(e) => {
                if (e.pointerType !== 'mouse' || studio.isExporting) return;
                const el = trackRef.current;
                if (!el) return;
                const rect = el.getBoundingClientRect();
                if (rect.width <= 0) return;
                const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
                const nextTime = windowStart + ratio * windowSpan;
                setHoverPreview((prev) => {
                  if (prev && Math.abs(prev.timeSec - nextTime) < 0.45) {
                    return prev;
                  }
                  return {
                    timeSec: nextTime,
                    pct: ratio * 100,
                  };
                });
              }}
              onPointerLeave={() => setHoverPreview(null)}
              className="relative h-14 w-full rounded-xl bg-[#1A1A18] border border-white/12 select-none touch-none overflow-hidden cursor-pointer"
            >
              {/* Video Frame Filmstrip Background */}
              <div className="pointer-events-none absolute inset-0 grid grid-cols-8">
                {Array.from({ length: 8 }).map((_, idx) => {
                  const sampleTime = windowStart + ((idx + 0.5) / 8) * windowSpan;
                  const thumbSrc = studio.getThumbnailAtOffset(sampleTime);
                  return (
                    <div
                      key={idx}
                      className="relative w-full h-full border-r border-black/35 last:border-r-0 bg-[#1B1B18] overflow-hidden"
                    >
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt=""
                          draggable={false}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-white/[0.03]" />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Dimmed regions outside selected bracket */}
              <div
                className="pointer-events-none absolute inset-y-0 left-0 bg-black/65"
                style={{ width: `${leftPct}%` }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 bg-black/65"
                style={{ width: `${Math.max(0, 100 - rightPct)}%` }}
              />

              {/* Highlighted Clip Window (Draggable Middle Area) */}
              <div
                onPointerDown={(e) => startHandleDrag('move', e)}
                className="absolute inset-y-0 border-y-2 border-white cursor-grab active:cursor-grabbing"
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                }}
              >
                {/* Left Start Handle */}
                <div
                  role="slider"
                  aria-label="Clip start time"
                  aria-valuemin={0}
                  aria-valuemax={studio.clipEnd}
                  aria-valuenow={studio.clipStart}
                  onPointerDown={(e) => startHandleDrag('start', e)}
                  className="absolute -left-2 inset-y-0 w-4 sm:w-3.5 bg-white hover:bg-neutral-200 rounded-l-md flex items-center justify-center cursor-ew-resize shadow"
                >
                  <span className="w-0.5 h-5 rounded-full bg-[#121211]" />
                </div>

                {/* Right End Handle */}
                <div
                  role="slider"
                  aria-label="Clip end time"
                  aria-valuemin={studio.clipStart}
                  aria-valuemax={totalDur}
                  aria-valuenow={studio.clipEnd}
                  onPointerDown={(e) => startHandleDrag('end', e)}
                  className="absolute -right-2 inset-y-0 w-4 sm:w-3.5 bg-white hover:bg-neutral-200 rounded-r-md flex items-center justify-center cursor-ew-resize shadow"
                >
                  <span className="w-0.5 h-5 rounded-full bg-[#121211]" />
                </div>
              </div>

              {/* Live Preview Playhead Needle */}
              <div
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]"
                style={{ left: `${playheadPct}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-white/50 tabular-nums px-0.5">
              <span>{formatClipClock(windowStart)}</span>
              {studio.isExporting && (
                <span className="text-white/85 font-medium">
                  Saving {formatClipClock(studio.exportElapsedSec)} / {formatClipClock(studio.exportTotalSec)} ({studio.exportProgress}%)
                </span>
              )}
              <span>{formatClipClock(windowEnd)}</span>
            </div>
          </div>
        ) : (
          <div className="h-12 rounded-xl bg-[#1A1A18] border border-white/10 flex items-center justify-center gap-2 text-xs text-white/70">
            <Loader2 className="w-4 h-4 animate-spin text-white/80" />
            <span>Collecting playback…</span>
          </div>
        )}

        {studio.clipError && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-red-500/15 border border-red-500/35 text-xs text-red-200">
            <span>{studio.clipError}</span>
            <button
              type="button"
              onClick={studio.dismissError}
              className="p-0.5 hover:text-white cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Bottom Controls: Play/Pause, Preset Lengths, Clip Title, Download Clip */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canSelectClip || studio.isExporting}
            onClick={studio.togglePreviewPlay}
            aria-label={studio.isPlayingPreview ? 'Pause preview' : 'Play preview'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-white/10 hover:bg-white/18 text-white transition cursor-pointer disabled:opacity-45 shrink-0"
          >
            {studio.isPlayingPreview ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          {/* Preset Length Chips */}
          <div className="flex items-center gap-1 bg-white/6 p-1 rounded-lg border border-white/10 shrink-0">
            {[15, 30, 60].map((sec) => {
              const disabled = !canSelectClip || studio.isExporting || totalDur < sec;
              const isActive = canSelectClip && Math.abs(selectedSpan - sec) < 0.7;
              return (
                <button
                  key={sec}
                  type="button"
                  disabled={disabled}
                  onClick={() => studio.applyPresetDuration(sec)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold tabular-nums transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isActive
                      ? 'bg-white text-[#121211]'
                      : 'text-white/75 hover:bg-white/10'
                  }`}
                >
                  {sec}s
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={studio.clipTitle}
            disabled={studio.isExporting}
            onChange={(e) => studio.setClipTitle(e.target.value)}
            placeholder="Clip name..."
            aria-label="Clip title"
            className="flex-1 min-w-[140px] h-9 px-3 rounded-lg bg-[#0D0D0C] border border-white/12 focus:border-white/40 text-xs sm:text-sm text-white outline-none transition disabled:opacity-60"
          />

          {studio.isExporting ? (
            <button
              type="button"
              onClick={studio.cancelExport}
              className="inline-flex items-center justify-center gap-2 px-3.5 h-9 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-semibold transition cursor-pointer shrink-0"
            >
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cancel ({studio.exportProgress}%)</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSelectClip}
              onClick={() => void studio.startExport()}
              className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-white hover:bg-neutral-200 text-[#121211] text-xs sm:text-sm font-semibold shadow transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>Save Clip</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ClipSaveToast({ fixed = false }: { fixed?: boolean }) {
  const jobs = useClipSaveJobs();
  if (jobs.length === 0) return null;

  const stopBubble = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
  };

  return (
    <div
      data-player-controls="true"
      onClick={stopBubble}
      onMouseDown={stopBubble}
      onPointerDown={stopBubble}
      onTouchStart={stopBubble}
      className={`${
        fixed ? 'fixed' : 'absolute'
      } top-14 sm:top-16 right-3 sm:right-5 z-[100020] flex flex-col gap-2 w-72 max-w-[calc(100vw-24px)] pointer-events-none`}
    >
      {jobs.map((job) => {
        const href = job.downloadUrl || job.blobUrl;
        return (
          <div
            key={job.id}
            role="status"
            aria-live="polite"
            className="pointer-events-auto rounded-xl bg-[#141412]/95 border border-white/15 px-3 py-2.5 text-white shadow-2xl backdrop-blur-md space-y-1.5"
          >
            <div className="flex items-center gap-2">
              {job.status === 'saving' ? (
                <Loader2 className="w-4 h-4 animate-spin text-white/85 shrink-0" />
              ) : job.status === 'saved' ? (
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Scissors className="w-4 h-4 text-red-400 shrink-0" />
              )}

              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold truncate">
                  {job.status === 'saving'
                    ? 'Saving clip…'
                    : job.status === 'saved'
                      ? 'Clip ready'
                      : 'Clip save failed'}
                </p>
                <p className="text-[11px] text-white/60 truncate">
                  {job.status === 'error' ? job.error : job.filename}
                </p>
              </div>

              {job.status === 'saved' && href && (
                <a
                  href={href}
                  download={job.filename}
                  rel="noopener"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-[#121211] hover:bg-neutral-200 text-[11px] font-semibold shrink-0 transition"
                >
                  <Download className="w-3 h-3" />
                  <span>Save</span>
                </a>
              )}

              <button
                type="button"
                onClick={() =>
                  job.status === 'saving'
                    ? cancelClipSaveJob(job.id)
                    : dismissClipSaveJob(job.id)
                }
                aria-label={job.status === 'saving' ? 'Cancel saving clip' : 'Dismiss'}
                className="p-1 rounded-md text-white/60 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {job.status === 'saving' && (
              <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-white rounded-full transition-[width] duration-200"
                  style={{ width: `${Math.max(8, job.progress)}%` }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
