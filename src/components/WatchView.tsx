import { AlertCircle, ArrowLeft, Check, Eye, Film, Forward, MessageSquare, PictureInPicture2, RotateCcw, RotateCw, SkipForward } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getCachedVideoViewCounts,
  incrementVideoView,
  subscribeLiveViewerCounts,
  trackLiveStreamViewer,
} from '../services/viewerStats';
import { PlayerjsInstance, VideoItem } from '../types/media';
import {
  exitDocumentFullscreen,
  getFullscreenElement,
  isMobileDevice,
  lockLandscapeOrientation,
  unlockOrientation,
} from '../utils/device';
import { HlsLiveDvrController } from '../utils/hlsLiveDvr';
import {
  clearOtherLiveDvrSessions,
  ensureLiveDvrSessionActive,
  markLiveDvrSessionPaused,
  openOrResumeLiveDvrSessionSync,
} from '../utils/liveDvrStore';
import {
  clearPlaybackTime,
  getSavedPlaybackTime,
  savePlaybackTime,
} from '../utils/playbackProgress';
import { copyTextToClipboard, createAuthenticatedShareUrl } from '../utils/shareLink';
import {
  createDynamicHlsPlaylistLoaderClass,
  createDynamicHlsPlaylistTracker,
  createProtectedHlsPlaylistLoaderClass,
  createProtectedStreamSession,
  detectNodeBackendHost,
  DynamicHlsPlaylistTracker,
  isDashStreamUrl,
  isDynamicHlsFeedUrl,
  isHlsStreamUrl,
  ProtectedStreamSession,
  requestServerStreamSession,
} from '../utils/streamProtection';
import {
  buildStorylineSegments,
  findActiveStorylineIndex,
  findClosestCue,
  getCachedMuxStoryboard,
  LoadedStoryboard,
  loadMuxStoryboard,
} from '../utils/storyline';
import {
  captureVideoFrameDataUrl,
  captureVideoFrameWithWait,
  extractMuxPlaybackId,
  getMuxThumbnailUrl,
  PlaybackFrameStore,
} from '../utils/timelineThumbnails';
import { DashShakaPlayer } from './DashShakaPlayer';
import { LiveChatPanel } from './LiveChatPanel';
import { PlaybackStoryline } from './PlaybackStoryline';
import { TimelinePreviewTooltip } from './TimelinePreviewTooltip';

interface WatchViewProps {
  video: VideoItem;
  initialStartSeconds?: number;
  onBack: () => void;
}

const WATCH_STAGE_ID = 'collabextra-watch-stage';
const PLAYER_CONTAINER_ID = 'collabextra-playerjs-root';

let playerScriptPromise: Promise<void> | null = null;

function resolvePlayerScriptUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}assets/aistudio/playerjs_898f977b.js`;
}

function ensurePlayerJsLoaded(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.Playerjs === 'function') {
    return Promise.resolve();
  }
  if (playerScriptPromise) {
    return playerScriptPromise;
  }

  playerScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="playerjs_898f977b.js"]'
    );
    if (existing) {
      if (typeof window.Playerjs === 'function') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load PlayerJS')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = resolvePlayerScriptUrl();
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load PlayerJS'));
    document.head.appendChild(script);
  });

  return playerScriptPromise;
}

function formatSkipTimeLabel(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatWatchHttpError(statusCode: number | null, isLive: boolean): string {
  if (statusCode === 403) {
    return 'Error 403: Access denied — stream token expired or blocked.';
  }
  if (statusCode === 404) {
    return 'Error 404: Stream not found — this feed is currently offline.';
  }
  if (statusCode === 401) {
    return 'Error 401: Unauthorized — stream authentication failed.';
  }
  if (statusCode === 410) {
    return 'Error 410: Stream ended or no longer available.';
  }
  if (statusCode !== null && statusCode >= 500) {
    return `Error ${statusCode}: Stream server unavailable.`;
  }
  if (statusCode !== null && statusCode >= 400) {
    return `Error ${statusCode}: Unable to load this stream.`;
  }
  return isLive
    ? 'This live stream is currently offline or unavailable.'
    : 'Unable to load this video right now.';
}

export function WatchView({ video, initialStartSeconds, onBack }: WatchViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const playerInstanceRef = useRef<PlayerjsInstance | null>(null);
  const persistNowRef = useRef<() => void>(() => {});
  const pendingSkipTargetRef = useRef<number | null>(null);
  const hasExitedRef = useRef(false);
  const onBackRef = useRef(onBack);
  const isPlayingRef = useRef(false);
  const syncControlsRef = useRef<() => void>(() => {});
  const shareTimerRef = useRef<number | null>(null);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [playerFrameEl, setPlayerFrameEl] = useState<HTMLElement | null>(null);
  const [viewerCount, setViewerCount] = useState<number | null>(() =>
    video.isLive ? 0 : (getCachedVideoViewCounts([video.id])[video.id] ?? 0)
  );
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [retrySeed, setRetrySeed] = useState(0);
  const autoReauthAttemptsRef = useRef(0);
  const [shareStatus, setShareStatus] = useState<'idle' | 'loading' | 'copied' | 'error'>('idle');
  const [isLiveChatOpen, setIsLiveChatOpen] = useState(false);
  const [isPlayerJsPiP, setIsPlayerJsPiP] = useState(false);
  const [isPlayerJsPiPSupported, setIsPlayerJsPiPSupported] = useState(false);
  const playerJsVideoRef = useRef<HTMLVideoElement | null>(null);
  const isDashShaka =
    isDashStreamUrl(video.videoUrl, video.streamType) ||
    video.id === 'live-pbb-extra-2' ||
    isDynamicHlsFeedUrl(video.videoUrl);
  const dvrSessionId = useMemo(
    () => (video.isLive ? openOrResumeLiveDvrSessionSync(video.id).sessionId : null),
    [video.id, video.isLive]
  );
  const dvrSessionIdRef = useRef<string | null>(dvrSessionId);
  dvrSessionIdRef.current = dvrSessionId;
  const hlsDvrAnchorRef = useRef<number | null>(null);
  const isScrubbingHlsDvrRef = useRef(false);
  const hlsDvrFillRef = useRef<HTMLDivElement | null>(null);
  const hlsDvrThumbRef = useRef<HTMLDivElement | null>(null);
  const hlsDvrDisplayPctRef = useRef<number | null>(null);
  const [hlsDvrState, setHlsDvrState] = useState({
    currentSec: 0,
    durationSec: 0,
    isBehindLive: false,
  });
  const hlsDvrTrackRef = useRef<HTMLDivElement | null>(null);
  const hlsFrameStoreRef = useRef<PlaybackFrameStore | null>(null);
  if (!hlsFrameStoreRef.current) {
    hlsFrameStoreRef.current = new PlaybackFrameStore();
  }
  const [hlsDvrPreview, setHlsDvrPreview] = useState<{
    offsetSec: number;
    centerX: number;
    trackWidth: number;
    isLiveEdge: boolean;
    frameUrl: string | null;
  } | null>(null);
  const skipSegment = !video.isLive ? video.skipSegment : undefined;
  const isVodWithStoryline = !video.isLive && !isDashShaka;
  const vodPlaybackId = useMemo(
    () => (isVodWithStoryline ? extractMuxPlaybackId(video.videoUrl, video.thumbnailSrc) : null),
    [isVodWithStoryline, video.thumbnailSrc, video.videoUrl]
  );
  const [vodStoryboard, setVodStoryboard] = useState<LoadedStoryboard | null>(() =>
    vodPlaybackId ? getCachedMuxStoryboard(vodPlaybackId) : null
  );
  const [vodTimelinePreview, setVodTimelinePreview] = useState<{
    timeSeconds: number;
    centerX: number;
    containerWidth: number;
    bottomOffsetPx: number;
  } | null>(null);
  const resolveInitialVodTime = useCallback(() => {
    if (video.isLive) return 0;
    if (
      typeof initialStartSeconds === 'number' &&
      Number.isFinite(initialStartSeconds) &&
      initialStartSeconds > 0
    ) {
      return Math.floor(initialStartSeconds);
    }
    return getSavedPlaybackTime(video.id);
  }, [initialStartSeconds, video.id, video.isLive]);
  const [isStorylineOpen, setIsStorylineOpen] = useState<boolean>(false);
  const [isStorylineInteracting, setIsStorylineInteracting] = useState(false);
  const [currentTimeSeconds, setCurrentTimeSeconds] = useState<number>(resolveInitialVodTime);
  const [mediaDurationSeconds, setMediaDurationSeconds] = useState<number>(
    () => video.durationSeconds || 0
  );
  const pendingStorylineSeekRef = useRef<number | null>(null);
  const [isInSkipSegment, setIsInSkipSegment] = useState<boolean>(() => {
    if (!skipSegment) return false;
    const initialTime = resolveInitialVodTime();
    return initialTime >= skipSegment.startSeconds && initialTime < skipSegment.endSeconds;
  });

  useEffect(() => {
    setIsStorylineOpen(false);
    setIsStorylineInteracting(false);
    setCurrentTimeSeconds(resolveInitialVodTime());
    setMediaDurationSeconds(video.durationSeconds || 0);
    setVodTimelinePreview(null);
    pendingStorylineSeekRef.current = null;
  }, [isVodWithStoryline, resolveInitialVodTime, video.durationSeconds, video.id]);

  useEffect(() => {
    if (!isVodWithStoryline || !vodPlaybackId) {
      setVodStoryboard(null);
      return;
    }

    const cached = getCachedMuxStoryboard(vodPlaybackId);
    if (cached) {
      setVodStoryboard(cached);
      return;
    }

    const controller = new AbortController();
    setVodStoryboard(null);

    void loadMuxStoryboard(vodPlaybackId, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) {
          setVodStoryboard(loaded);
        }
      })
      .catch(() => {
        // Fallback to direct Mux frame URLs or poster if storyboard fails
      });

    return () => {
      controller.abort();
    };
  }, [isVodWithStoryline, vodPlaybackId]);

  useEffect(() => {
    hlsDvrAnchorRef.current = null;
    hlsDvrDisplayPctRef.current = null;
    hlsFrameStoreRef.current?.clear();
    setHlsDvrPreview(null);
    setHlsDvrState({ currentSec: 0, durationSec: 0, isBehindLive: false });
    if (!dvrSessionId) return;

    ensureLiveDvrSessionActive(dvrSessionId, video.id);
    void clearOtherLiveDvrSessions(dvrSessionId);

    const heartbeatTimer = window.setInterval(() => {
      ensureLiveDvrSessionActive(dvrSessionId, video.id);
    }, 15_000);

    const handlePageHide = () => {
      markLiveDvrSessionPaused(dvrSessionId);
    };
    const clearScrub = () => {
      isScrubbingHlsDvrRef.current = false;
      setHlsDvrPreview(null);
    };
    const handlePointerMove = (ev: globalThis.PointerEvent) => {
      if (isScrubbingHlsDvrRef.current && ev.pointerType === 'mouse' && ev.buttons === 0) {
        clearScrub();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    window.addEventListener('pointerup', clearScrub);
    window.addEventListener('pointercancel', clearScrub);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('touchend', clearScrub);
    window.addEventListener('touchcancel', clearScrub);
    window.addEventListener('blur', clearScrub);
    return () => {
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      window.removeEventListener('pointerup', clearScrub);
      window.removeEventListener('pointercancel', clearScrub);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('touchend', clearScrub);
      window.removeEventListener('touchcancel', clearScrub);
      window.removeEventListener('blur', clearScrub);
      markLiveDvrSessionPaused(dvrSessionId);
    };
  }, [dvrSessionId, video.id]);

  const handlePlayingChange = useCallback((playing: boolean) => {
    isPlayingRef.current = playing;
  }, []);

  useEffect(() => {
    setShareStatus('idle');
    setIsLiveChatOpen(false);
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
        shareTimerRef.current = null;
      }
    };
  }, [video.id]);

  useEffect(() => {
    const t1 = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 30);
    const t2 = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 220);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isLiveChatOpen]);

  const handleShareClick = useCallback(async () => {
    if (shareStatus === 'loading') return;

    let timestampSeconds: number | undefined;
    if (!video.isLive && !isDashShaka && playerInstanceRef.current) {
      try {
        const rawTime = Number(playerInstanceRef.current.api('time') ?? 0);
        if (Number.isFinite(rawTime) && rawTime >= 1) {
          timestampSeconds = Math.floor(rawTime);
        }
      } catch {
        timestampSeconds = undefined;
      }
    }

    setShareStatus('loading');
    try {
      let thumbnailDataUrl: string | null = null;
      if (video.isLive) {
        const activeVideoEl =
          (isDashShaka
            ? stageRef.current?.querySelector('video')
            : playerJsVideoRef.current || playerContainerRef.current?.querySelector('video')) ??
          null;
        if (activeVideoEl) {
          thumbnailDataUrl = await captureVideoFrameWithWait(activeVideoEl, 960, 0.78, 1200);
        }
      }

      const shareUrl = await createAuthenticatedShareUrl(video, {
        timestampSeconds,
        thumbnailDataUrl,
      });
      const copied = await copyTextToClipboard(shareUrl);
      setShareStatus(copied ? 'copied' : 'error');
    } catch {
      setShareStatus('error');
    }

    if (shareTimerRef.current !== null) {
      window.clearTimeout(shareTimerRef.current);
    }
    shareTimerRef.current = window.setTimeout(() => {
      setShareStatus('idle');
      shareTimerRef.current = null;
    }, 2200);
  }, [isDashShaka, shareStatus, video]);

  const togglePlayerJsPiP = useCallback(async () => {
    const videoEl = (playerJsVideoRef.current ||
      playerContainerRef.current?.querySelector('video')) as
      | (HTMLVideoElement & {
          webkitSupportsPresentationMode?: (
            mode: 'inline' | 'fullscreen' | 'picture-in-picture'
          ) => boolean;
          webkitSetPresentationMode?: (
            mode: 'inline' | 'fullscreen' | 'picture-in-picture'
          ) => void;
          webkitPresentationMode?: 'inline' | 'fullscreen' | 'picture-in-picture';
        })
      | null;
    if (!videoEl) return;

    playerJsVideoRef.current = videoEl;

    try {
      if (document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture();
        videoEl.disablePictureInPicture = true;
        setIsPlayerJsPiP(false);
        return;
      }

      if (videoEl.webkitPresentationMode === 'picture-in-picture') {
        videoEl.webkitSetPresentationMode?.('inline');
        videoEl.disablePictureInPicture = true;
        setIsPlayerJsPiP(false);
        return;
      }

      if (
        typeof document !== 'undefined' &&
        document.pictureInPictureEnabled &&
        typeof videoEl.requestPictureInPicture === 'function'
      ) {
        videoEl.disablePictureInPicture = false;
        await videoEl.requestPictureInPicture();
        setIsPlayerJsPiP(true);
      } else if (
        typeof videoEl.webkitSetPresentationMode === 'function' &&
        videoEl.webkitSupportsPresentationMode?.('picture-in-picture')
      ) {
        videoEl.webkitSetPresentationMode('picture-in-picture');
        setIsPlayerJsPiP(true);
      }
    } catch {
      videoEl.disablePictureInPicture = true;
      setIsPlayerJsPiP(false);
    }
  }, []);

  const handleSkipAdClick = useCallback(() => {
    if (!skipSegment) return;
    const targetSeconds = skipSegment.endSeconds;
    pendingStorylineSeekRef.current = null;
    pendingSkipTargetRef.current = targetSeconds;
    setIsInSkipSegment(false);
    setCurrentTimeSeconds(targetSeconds);

    const player = playerInstanceRef.current;
    if (!player) return;

    try {
      savePlaybackTime(video.id, targetSeconds);
      player.api('seek', targetSeconds);
      if (!isPlayingRef.current) {
        player.api('play');
      }
    } catch {
      // Pending skip target will be applied once metadata is ready
    }
  }, [skipSegment, video.id]);

  const handleStorylineSeek = useCallback(
    (targetSeconds: number) => {
      const clampedTarget = Math.max(0, Math.floor(targetSeconds));
      pendingSkipTargetRef.current = null;
      pendingStorylineSeekRef.current = clampedTarget;
      setCurrentTimeSeconds(clampedTarget);

      if (skipSegment) {
        setIsInSkipSegment(
          clampedTarget >= skipSegment.startSeconds && clampedTarget < skipSegment.endSeconds
        );
      }

      const knownDuration =
        mediaDurationSeconds > 0 ? mediaDurationSeconds : video.durationSeconds || undefined;
      savePlaybackTime(video.id, clampedTarget, knownDuration);

      const player = playerInstanceRef.current;
      if (!player) return;

      try {
        player.api('seek', clampedTarget);
        if (!isPlayingRef.current) {
          player.api('play');
        }
      } catch {
        // Pending storyline seek will be applied once player metadata is ready
      }
    },
    [mediaDurationSeconds, skipSegment, video.durationSeconds, video.id]
  );

  useEffect(() => {
    let cancelled = false;

    if (video.isLive) {
      setViewerCount(0);
      const untrack = trackLiveStreamViewer(video.id);
      const unsubscribe = subscribeLiveViewerCounts((counts) => {
        if (!cancelled) {
          setViewerCount(counts[video.id] ?? 0);
        }
      });

      return () => {
        cancelled = true;
        unsubscribe();
        untrack();
      };
    }

    setViewerCount(getCachedVideoViewCounts([video.id])[video.id] ?? 0);
    void incrementVideoView(video.id).then((nextCount) => {
      if (!cancelled) {
        setViewerCount(nextCount);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [video.id, video.isLive]);

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    if (!playerFrameEl) return;

    const arePlayerControlsVisibleInDom = (): boolean => {
      if (playerFrameEl.style.cursor === 'none') {
        return false;
      }

      const cntrlBg = document.getElementById(`${PLAYER_CONTAINER_ID}cntrlbg`);
      if (cntrlBg) {
        return cntrlBg.style.display !== 'none';
      }

      const children = playerFrameEl.children;
      let sawPjsControl = false;

      for (let i = 0; i < children.length; i += 1) {
        const el = children[i] as HTMLElement;
        if (el.tagName !== 'PJSDIV') continue;
        const hasControlContent = Boolean(el.querySelector('svg'));
        if (!hasControlContent) continue;

        sawPjsControl = true;
        const style = el.style;
        const topVal = Number.parseFloat(style.top || '0');
        const isHidden =
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.opacity === '0' ||
          (Number.isFinite(topVal) && topVal < -100);

        if (!isHidden) {
          return true;
        }
      }

      if (sawPjsControl) {
        return false;
      }

      return true;
    };

    const syncVisibility = () => {
      const next = !isPlayingRef.current ? true : arePlayerControlsVisibleInDom();
      setIsControlsVisible((prev) => (prev === next ? prev : next));
    };

    syncControlsRef.current = syncVisibility;
    syncVisibility();

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncVisibility();
      });
    };

    const observer = new MutationObserver(scheduleSync);

    observer.observe(playerFrameEl, {
      attributes: true,
      attributeFilter: ['style'],
      subtree: true,
      childList: true,
    });

    playerFrameEl.addEventListener('mousemove', scheduleSync, { passive: true });
    playerFrameEl.addEventListener('pointermove', scheduleSync, { passive: true });
    playerFrameEl.addEventListener('touchstart', scheduleSync, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      playerFrameEl.removeEventListener('mousemove', scheduleSync);
      playerFrameEl.removeEventListener('pointermove', scheduleSync);
      playerFrameEl.removeEventListener('touchstart', scheduleSync);
      syncControlsRef.current = () => {};
    };
  }, [playerFrameEl]);

  const leaveWatchPage = useCallback(() => {
    if (hasExitedRef.current) return;
    hasExitedRef.current = true;

    persistNowRef.current();
    if (dvrSessionIdRef.current) {
      markLiveDvrSessionPaused(dvrSessionIdRef.current);
    }
    unlockOrientation();
    void exitDocumentFullscreen();
    onBackRef.current();
  }, []);

  useEffect(() => {
    let isCancelled = false;
    const isMobile = isMobileDevice();
    let mobileSettled = false;
    let hadNativeFullscreen = Boolean(getFullscreenElement());

    if (isDashShaka) {
      setPlayerFrameEl(null);
      setIsControlsVisible(true);

      let dashSettleTimer: number | undefined;

      const handleDashFullscreenChange = () => {
        if (isCancelled) return;
        const currentFs = getFullscreenElement();
        if (currentFs) {
          hadNativeFullscreen = true;
        } else if (isMobile && mobileSettled && hadNativeFullscreen) {
          leaveWatchPage();
        }
      };

      const handleDashIosExitFullscreen = () => {
        if (isMobile && !isCancelled) {
          leaveWatchPage();
        }
      };

      document.addEventListener('fullscreenchange', handleDashFullscreenChange);
      document.addEventListener('webkitfullscreenchange', handleDashFullscreenChange);
      document.addEventListener('mozfullscreenchange', handleDashFullscreenChange);
      document.addEventListener('MSFullscreenChange', handleDashFullscreenChange);
      document.addEventListener('webkitendfullscreen', handleDashIosExitFullscreen, true);

      if (isMobile) {
        void lockLandscapeOrientation();
        dashSettleTimer = window.setTimeout(() => {
          if (!isCancelled) {
            mobileSettled = true;
            if (getFullscreenElement()) {
              hadNativeFullscreen = true;
            }
          }
        }, 650);
      }

      return () => {
        isCancelled = true;
        if (dashSettleTimer !== undefined) window.clearTimeout(dashSettleTimer);
        document.removeEventListener('fullscreenchange', handleDashFullscreenChange);
        document.removeEventListener('webkitfullscreenchange', handleDashFullscreenChange);
        document.removeEventListener('mozfullscreenchange', handleDashFullscreenChange);
        document.removeEventListener('MSFullscreenChange', handleDashFullscreenChange);
        document.removeEventListener('webkitendfullscreen', handleDashIosExitFullscreen, true);
        unlockOrientation();
        void exitDocumentFullscreen();
      };
    }

    setPlayerError(null);
    let autoReauthTimer: number | undefined;
    const isLiveStream = Boolean(video.isLive);
    const explicitStart =
      !isLiveStream &&
      typeof initialStartSeconds === 'number' &&
      Number.isFinite(initialStartSeconds) &&
      initialStartSeconds > 0
        ? Math.floor(initialStartSeconds)
        : 0;
    const resumeSeconds = isLiveStream
      ? 0
      : explicitStart > 0
        ? explicitStart
        : getSavedPlaybackTime(video.id);
    let resumeApplied = isLiveStream || resumeSeconds <= 0;
    let lastPersistAt = 0;
    let lastResumeSeekAt = 0;
    let resumeSeekAttempts = 0;
    let lastPendingSkipSeekAt = 0;
    let pendingSkipAttempts = 0;
    let lastPendingStorylineSeekAt = 0;
    let pendingStorylineAttempts = 0;
    pendingSkipTargetRef.current = null;
    pendingStorylineSeekRef.current = null;

    const syncSkipState = (seconds: number) => {
      if (!skipSegment) {
        setIsInSkipSegment(false);
        return;
      }
      const nextVisible =
        seconds >= skipSegment.startSeconds && seconds < skipSegment.endSeconds;
      setIsInSkipSegment((prev) => (prev === nextVisible ? prev : nextVisible));
    };

    const syncVodTimelineState = (seconds: number, duration?: number) => {
      if (isLiveStream) return;
      const floored = Math.max(0, Math.floor(seconds));
      setCurrentTimeSeconds((prev) => (prev === floored ? prev : floored));
      if (duration && duration > 0) {
        const flooredDur = Math.floor(duration);
        setMediaDurationSeconds((prev) => (prev === flooredDur ? prev : flooredDur));
      }
    };

    syncSkipState(resumeSeconds);
    syncVodTimelineState(resumeSeconds, video.durationSeconds);

    let settleTimer: number | undefined;
    let initFallbackTimer: number | undefined;
    let protectedHlsSession: ProtectedStreamSession | null = null;
    let activeHlsDvrController: HlsLiveDvrController | null = null;
    let lastHlsHttpCode: number | null = null;

    const containerEl = playerContainerRef.current;

    const readPlayerSeconds = (explicitSeconds?: unknown): number => {
      if (typeof explicitSeconds === 'number' && Number.isFinite(explicitSeconds)) {
        return explicitSeconds;
      }
      if (typeof explicitSeconds === 'string') {
        const parsed = Number.parseFloat(explicitSeconds);
        if (Number.isFinite(parsed)) return parsed;
      }
      try {
        const raw = Number(playerInstanceRef.current?.api('time') ?? 0);
        return Number.isFinite(raw) ? raw : 0;
      } catch {
        return 0;
      }
    };

    const readPlayerDuration = (): number | undefined => {
      try {
        const dur = Number(playerInstanceRef.current?.api('duration') ?? 0);
        return Number.isFinite(dur) && dur > 0 ? dur : undefined;
      } catch {
        return undefined;
      }
    };

    const persistCurrentTime = (force = false, explicitSeconds?: unknown) => {
      if (isLiveStream) return;
      const currentSeconds = readPlayerSeconds(explicitSeconds);
      if (!resumeApplied) {
        if (currentSeconds >= Math.max(2, resumeSeconds - 5)) {
          resumeApplied = true;
        } else {
          return;
        }
      }

      const now = Date.now();
      if (!force && now - lastPersistAt < 1500) {
        return;
      }

      const duration = readPlayerDuration();
      if (force && currentSeconds < 2 && resumeApplied) {
        clearPlaybackTime(video.id);
        lastPersistAt = now;
        return;
      }

      if (currentSeconds >= 2) {
        savePlaybackTime(video.id, currentSeconds, duration);
        lastPersistAt = now;
      }
    };

    persistNowRef.current = () => persistCurrentTime(true);

    const applyPendingStorylineSeekIfNeeded = () => {
      const target = pendingStorylineSeekRef.current;
      if (isCancelled || target === null) return false;
      const player = playerInstanceRef.current;
      if (!player) return false;

      const duration = readPlayerDuration();
      if (duration && duration > 0) {
        syncVodTimelineState(readPlayerSeconds(), duration);
      }

      const currentSeconds = readPlayerSeconds();
      if (Math.abs(currentSeconds - target) <= 8) {
        pendingStorylineSeekRef.current = null;
        resumeApplied = true;
        syncSkipState(currentSeconds);
        syncVodTimelineState(currentSeconds, duration);
        return true;
      }

      if (pendingStorylineAttempts >= 4) {
        pendingStorylineSeekRef.current = null;
        resumeApplied = true;
        return false;
      }

      const now = Date.now();
      if (now - lastPendingStorylineSeekAt < 500) {
        return false;
      }

      if (!duration || duration <= 0) {
        return false;
      }

      try {
        lastPendingStorylineSeekAt = now;
        pendingStorylineAttempts += 1;
        resumeApplied = true;
        player.api('seek', target);
        return true;
      } catch {
        return false;
      }
    };

    const applyPendingSkipSeekIfNeeded = () => {
      const target = pendingSkipTargetRef.current;
      if (isCancelled || target === null) return false;
      const player = playerInstanceRef.current;
      if (!player) return false;

      const currentSeconds = readPlayerSeconds();
      if (currentSeconds >= target - 3) {
        pendingSkipTargetRef.current = null;
        resumeApplied = true;
        syncSkipState(currentSeconds);
        syncVodTimelineState(currentSeconds, readPlayerDuration());
        return true;
      }

      const now = Date.now();
      if (now - lastPendingSkipSeekAt < 500 || pendingSkipAttempts >= 5) {
        return false;
      }

      const duration = readPlayerDuration();
      if (!duration || duration <= 0) {
        return false;
      }

      try {
        lastPendingSkipSeekAt = now;
        pendingSkipAttempts += 1;
        resumeApplied = true;
        player.api('seek', target);
        return true;
      } catch {
        return false;
      }
    };

    const applyResumeSeekIfNeeded = () => {
      const dur = readPlayerDuration();
      if (dur && dur > 0) {
        syncVodTimelineState(readPlayerSeconds(), dur);
      }
      if (pendingStorylineSeekRef.current !== null) {
        applyPendingStorylineSeekIfNeeded();
        return;
      }
      if (pendingSkipTargetRef.current !== null) {
        applyPendingSkipSeekIfNeeded();
        return;
      }
      if (isCancelled || resumeApplied || resumeSeconds <= 0) return;
      const player = playerInstanceRef.current;
      if (!player) return;

      const currentSeconds = readPlayerSeconds();
      if (currentSeconds >= resumeSeconds - 3) {
        resumeApplied = true;
        syncSkipState(currentSeconds);
        syncVodTimelineState(currentSeconds, dur);
        return;
      }

      const now = Date.now();
      if (resumeSeekAttempts >= 3) {
        if (now - lastResumeSeekAt >= 4000) {
          resumeApplied = true;
        }
        return;
      }
      if (now - lastResumeSeekAt < 1500) {
        return;
      }

      if (!dur || dur <= 0) {
        return;
      }

      try {
        lastResumeSeekAt = now;
        resumeSeekAttempts += 1;
        player.api('seek', resumeSeconds);
      } catch {
        // Ignore seek errors before media metadata is ready
      }
    };

    const handleNativeFullscreenChange = () => {
      if (isCancelled) return;
      const currentFs = getFullscreenElement();
      if (currentFs) {
        hadNativeFullscreen = true;
      } else if (isMobile && mobileSettled && hadNativeFullscreen) {
        leaveWatchPage();
      }
    };

    const handleIosNativeExitFullscreen = () => {
      if (isMobile && !isCancelled) {
        leaveWatchPage();
      }
    };

    const handlePlayerInit = () => {
      if (isCancelled) return;
      const frameEl =
        document.getElementById(`oframe${PLAYER_CONTAINER_ID}`) ||
        (containerEl?.firstElementChild as HTMLElement | null);
      if (frameEl) {
        setPlayerFrameEl(frameEl);
      }

      if (!isMobile) return;
      const player = playerInstanceRef.current;
      try {
        if (player && !player.api('isfullscreen')) {
          player.api('fullscreen');
        }
      } catch {
        // Ignore PlayerJS fullscreen API error
      }
      void lockLandscapeOrientation();
    };

    const handlePlayerExitFullscreen = () => {
      if (isMobile && mobileSettled && hadNativeFullscreen && !isCancelled) {
        leaveWatchPage();
      }
    };

    const handlePlayerUiToggle = (event: Event) => {
      if (isCancelled) return;
      const info = (event as Event & { info?: unknown }).info;
      if (info === 1 || info === '1' || info === true) {
        setIsControlsVisible(true);
        return;
      }
      if (info === 0 || info === '0' || info === false) {
        if (!isPlayingRef.current) {
          setIsControlsVisible(true);
        } else {
          setIsControlsVisible(false);
        }
        return;
      }
      window.requestAnimationFrame(() => {
        if (!isCancelled) {
          syncControlsRef.current();
        }
      });
    };

    const handleShowControls = () => {
      if (!isCancelled) {
        isPlayingRef.current = false;
        setIsControlsVisible(true);
      }
    };

    const handlePlayerError = (event: Event) => {
      if (!isCancelled) {
        const info = (event as Event & { info?: unknown }).info;
        let code = lastHlsHttpCode;
        if (code === null && typeof info === 'string') {
          const match = info.match(/\b(4\d{2}|5\d{2})\b/);
          if (match) {
            code = Number.parseInt(match[1], 10);
          }
        }
        isPlayingRef.current = false;
        setIsControlsVisible(true);
        setPlayerError(formatWatchHttpError(code, isLiveStream));
      }
    };

    const handlePlayerPlay = () => {
      if (isCancelled) return;
      isPlayingRef.current = true;
      autoReauthAttemptsRef.current = 0;
      protectedHlsSession?.touch();
      setPlayerError(null);
      applyResumeSeekIfNeeded();
      window.requestAnimationFrame(() => {
        if (!isCancelled) {
          syncControlsRef.current();
        }
      });
    };

    const handlePlayerTime = (event: Event) => {
      if (isCancelled) return;
      protectedHlsSession?.touch();
      const info = (event as Event & { info?: unknown }).info;
      const timeVal = readPlayerSeconds(info);
      const durationVal = readPlayerDuration();
      if (pendingStorylineSeekRef.current !== null) {
        resumeApplied = true;
        if (Math.abs(timeVal - pendingStorylineSeekRef.current) <= 8) {
          pendingStorylineSeekRef.current = null;
          syncSkipState(timeVal);
          syncVodTimelineState(timeVal, durationVal);
        } else {
          applyPendingStorylineSeekIfNeeded();
          return;
        }
      }
      if (pendingSkipTargetRef.current !== null) {
        if (timeVal >= pendingSkipTargetRef.current - 3) {
          pendingSkipTargetRef.current = null;
          resumeApplied = true;
          syncSkipState(timeVal);
        } else {
          applyPendingSkipSeekIfNeeded();
          return;
        }
      }
      if (!resumeApplied && resumeSeconds > 0 && timeVal < resumeSeconds - 3) {
        applyResumeSeekIfNeeded();
        return;
      }
      if (timeVal >= 2) {
        resumeApplied = true;
      }
      setPlayerError(null);
      syncSkipState(timeVal);
      syncVodTimelineState(timeVal, durationVal);
      persistCurrentTime(false, timeVal);
    };

    const handlePlayerPause = () => {
      isPlayingRef.current = false;
      setIsControlsVisible(true);
      persistCurrentTime(true);
    };

    const handlePlayerSeek = (event: Event) => {
      resumeApplied = true;
      protectedHlsSession?.touch();
      const info = (event as Event & { info?: unknown }).info;
      const seekSeconds = readPlayerSeconds(info);
      const durationVal = readPlayerDuration();
      if (event.type === 'userseek') {
        pendingSkipTargetRef.current = null;
        pendingStorylineSeekRef.current = null;
        syncSkipState(seekSeconds);
        syncVodTimelineState(seekSeconds, durationVal);
      } else if (pendingStorylineSeekRef.current !== null) {
        if (Math.abs(seekSeconds - pendingStorylineSeekRef.current) <= 8) {
          pendingStorylineSeekRef.current = null;
          syncSkipState(seekSeconds);
          syncVodTimelineState(seekSeconds, durationVal);
        }
      } else if (pendingSkipTargetRef.current !== null) {
        if (seekSeconds >= pendingSkipTargetRef.current - 3) {
          pendingSkipTargetRef.current = null;
          syncSkipState(seekSeconds);
          syncVodTimelineState(seekSeconds, durationVal);
        }
      } else {
        syncSkipState(seekSeconds);
        syncVodTimelineState(seekSeconds, durationVal);
      }
      persistCurrentTime(true, info);
      window.requestAnimationFrame(() => {
        if (!isCancelled) {
          syncControlsRef.current();
        }
      });
    };

    const handlePlayerEnded = () => {
      isPlayingRef.current = false;
      setIsControlsVisible(true);
      resumeApplied = true;
      pendingStorylineSeekRef.current = null;
      syncVodTimelineState(readPlayerDuration() || readPlayerSeconds(), readPlayerDuration());
      clearPlaybackTime(video.id);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistCurrentTime(true);
        activeHlsDvrController?.persistTimelineSnapshot(true);
      }
    };

    const handlePageUnload = () => {
      persistCurrentTime(true);
      activeHlsDvrController?.persistTimelineSnapshot(true);
    };

    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleNativeFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleNativeFullscreenChange);
    document.addEventListener('webkitendfullscreen', handleIosNativeExitFullscreen, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageUnload);
    window.addEventListener('beforeunload', handlePageUnload);

    let networkRecoverAttempts = 0;
    let mediaRecoverAttempts = 0;
    let lastNetworkRecoverAt = 0;
    let lastMediaRecoverAt = 0;
    let lastStallNudgeAt = 0;

    const handleHlsCreated = (event: Event) => {
      if (isCancelled) return;
      const hlsInstance = (event as Event & { info?: unknown }).info as
        | {
            config?: Record<string, unknown>;
            media?: HTMLMediaElement | null;
            levels?: Array<{ height?: number; bitrate?: number }>;
            currentLevel?: number;
            autoLevelEnabled?: boolean;
            startLoad?: (startPosition?: number) => void;
            recoverMediaError?: () => void;
            on?: (
              ev: string,
              cb: (
                _ev: string,
                data?: {
                  type?: string;
                  details?: string;
                  fatal?: boolean;
                  response?: { code?: number };
                  networkDetails?: { status?: number; code?: number };
                }
              ) => void
            ) => void;
          }
        | undefined;
      if (hlsInstance?.config) {
        // PlayerJS clamps maxMaxBufferLength to maxBufferLength; restore a deeper ceiling
        hlsInstance.config.maxMaxBufferLength = isLiveStream ? 60 : 120;
      }
      if (typeof hlsInstance?.on === 'function') {
        hlsInstance.on('hlsManifestParsed', () => {
          if (isCancelled) return;
          const levels = hlsInstance.levels || [];
          if (levels.length === 0) return;
          let targetIdx = levels.findIndex(
            (lvl) => typeof lvl.height === 'number' && lvl.height >= 900 && lvl.height <= 1150
          );
          if (targetIdx === -1) {
            let bestHeight = -1;
            let bestBitrate = -1;
            levels.forEach((lvl, idx) => {
              const h = typeof lvl.height === 'number' ? lvl.height : 0;
              const b = typeof lvl.bitrate === 'number' ? lvl.bitrate : 0;
              if (h > bestHeight || (h === bestHeight && b > bestBitrate)) {
                bestHeight = h;
                bestBitrate = b;
                targetIdx = idx;
              }
            });
          }
          if (
            targetIdx >= 0 &&
            (hlsInstance.autoLevelEnabled || hlsInstance.currentLevel === -1)
          ) {
            hlsInstance.currentLevel = targetIdx;
          }
        });
        hlsInstance.on('hlsError', (_ev, data) => {
          if (isCancelled || !data) return;
          const rawCode =
            typeof data.response?.code === 'number'
              ? data.response.code
              : typeof data.networkDetails?.status === 'number'
                ? data.networkDetails.status
                : typeof data.networkDetails?.code === 'number'
                  ? data.networkDetails.code
                  : null;
          if (rawCode !== null && rawCode >= 400 && rawCode < 600) {
            lastHlsHttpCode = rawCode;
          }

          if (!data.fatal) {
            if (data.details === 'bufferStalledError' || data.details === 'bufferNudgeOnStall') {
              const media = hlsInstance.media;
              const now = Date.now();
              if (
                media &&
                !media.paused &&
                media.buffered.length > 0 &&
                now - lastStallNudgeAt > 2500
              ) {
                const cur = media.currentTime;
                for (let i = 0; i < media.buffered.length; i += 1) {
                  const bStart = media.buffered.start(i);
                  const bEnd = media.buffered.end(i);
                  if (bStart > cur + 0.05 && bStart - cur <= 1.2 && bEnd > bStart + 0.2) {
                    lastStallNudgeAt = now;
                    media.currentTime = bStart + 0.04;
                    break;
                  }
                }
              }
            }
            return;
          }

          const now = Date.now();
          if (
            data.type === 'networkError' &&
            (rawCode === null || (rawCode !== 403 && rawCode !== 401 && rawCode !== 410)) &&
            networkRecoverAttempts < 3 &&
            now - lastNetworkRecoverAt > 1500 &&
            typeof hlsInstance.startLoad === 'function'
          ) {
            networkRecoverAttempts += 1;
            lastNetworkRecoverAt = now;
            hlsInstance.startLoad();
            return;
          }

          if (
            data.type === 'mediaError' &&
            mediaRecoverAttempts < 2 &&
            now - lastMediaRecoverAt > 2000 &&
            typeof hlsInstance.recoverMediaError === 'function'
          ) {
            mediaRecoverAttempts += 1;
            lastMediaRecoverAt = now;
            hlsInstance.recoverMediaError();
            return;
          }

          if (
            data.fatal &&
            isLiveStream &&
            data.type === 'networkError' &&
            (rawCode === 403 || rawCode === 401 || rawCode === 502 || rawCode === 503) &&
            autoReauthAttemptsRef.current < 3
          ) {
            autoReauthAttemptsRef.current += 1;
            const delayMs = 1200 + autoReauthAttemptsRef.current * 800;
            if (autoReauthTimer !== undefined) {
              window.clearTimeout(autoReauthTimer);
            }
            autoReauthTimer = window.setTimeout(() => {
              if (!isCancelled) {
                setRetrySeed((prev) => prev + 1);
              }
            }, delayMs);
            return;
          }

          if (data.fatal && lastHlsHttpCode !== null) {
            isPlayingRef.current = false;
            setIsControlsVisible(true);
            setPlayerError(formatWatchHttpError(lastHlsHttpCode, isLiveStream));
          }
        });
      }
    };

    if (containerEl) {
      containerEl.addEventListener('hls', handleHlsCreated);
      containerEl.addEventListener('init', handlePlayerInit);
      containerEl.addEventListener('exitfullscreen', handlePlayerExitFullscreen);
      containerEl.addEventListener('ui', handlePlayerUiToggle);
      containerEl.addEventListener('start', applyResumeSeekIfNeeded);
      containerEl.addEventListener('play', handlePlayerPlay);
      containerEl.addEventListener('duration', applyResumeSeekIfNeeded);
      containerEl.addEventListener('time', handlePlayerTime);
      containerEl.addEventListener('pause', handlePlayerPause);
      containerEl.addEventListener('seek', handlePlayerSeek);
      containerEl.addEventListener('userseek', handlePlayerSeek);
      containerEl.addEventListener('stop', handleShowControls);
      containerEl.addEventListener('finish', handlePlayerEnded);
      containerEl.addEventListener('end', handlePlayerEnded);
      containerEl.addEventListener('error', handlePlayerError);
    }

    if (isMobile) {
      void lockLandscapeOrientation();

      settleTimer = window.setTimeout(() => {
        if (!isCancelled) {
          mobileSettled = true;
          if (getFullscreenElement()) {
            hadNativeFullscreen = true;
          }
        }
      }, 650);
    }

    void ensurePlayerJsLoaded()
      .then(async () => {
        if (isCancelled || !containerEl || typeof window.Playerjs !== 'function') {
          return;
        }

        containerEl.innerHTML = '';

        const rawUrl = video.videoUrl || '';
        const isHls = isHlsStreamUrl(rawUrl) || video.streamType === 'hls';
        const win = window as Window & {
          ManagedMediaSource?: unknown;
          Hls?: { isSupported?: () => boolean };
        };
        const supportsMse =
          typeof window.MediaSource !== 'undefined' ||
          typeof win.ManagedMediaSource !== 'undefined';
        const hlsJsSupported =
          typeof win.Hls?.isSupported === 'function'
            ? Boolean(win.Hls.isSupported())
            : supportsMse;

        let playbackFile = rawUrl;
        let useCustomHlsLoader = false;
        let dynamicHlsTracker: DynamicHlsPlaylistTracker | null = null;
        let dynamicHlsSessionMeta: {
          manifestUrl: string;
          expiresAt: number;
        } | null = null;

        if (isHls && rawUrl) {
          // Mux allows CORS natively; resolving its playlists directly in the browser ensures Fastly
          // routes chunk URLs to the viewer's closest geo edge PoP instead of the Node server region.
          const isDynamicHls = isDynamicHlsFeedUrl(rawUrl);
          const preferClientDirectEdge =
            !isLiveStream && /^https:\/\/stream\.mux\.com\//i.test(rawUrl) && hlsJsSupported;
          let resolvedViaServer = false;
          let lastServerErrStatus: number | null = null;
          if (!preferClientDirectEdge && (isDynamicHls || (await detectNodeBackendHost()))) {
            const serverSession = await requestServerStreamSession({
              url: rawUrl,
              kind: 'hls',
              isLive: isLiveStream,
              onErrorStatus: (status) => {
                lastServerErrStatus = status;
              },
            });
            if (isCancelled) return;
            if (serverSession) {
              playbackFile = serverSession.manifestUrl;
              useCustomHlsLoader = false;
              resolvedViaServer = true;
              if (isDynamicHls && hlsJsSupported) {
                dynamicHlsSessionMeta = {
                  manifestUrl: serverSession.manifestUrl,
                  expiresAt: serverSession.expiresAt,
                };
                dynamicHlsTracker = createDynamicHlsPlaylistTracker({
                  sourceUrl: rawUrl,
                  initialMasterUrl: serverSession.manifestUrl,
                  initialExpiresAt: serverSession.expiresAt,
                  isLive: isLiveStream,
                });
              }
            }
          }

          if (!resolvedViaServer) {
            if (rawUrl.startsWith('/api/edge-fetch/')) {
              isPlayingRef.current = false;
              setIsControlsVisible(true);
              setPlayerError(formatWatchHttpError(lastServerErrStatus || 503, isLiveStream));
              return;
            }
            if (hlsJsSupported) {
              protectedHlsSession = createProtectedStreamSession(rawUrl, {
                kind: 'hls',
                isLive: isLiveStream,
              });
              playbackFile = protectedHlsSession.virtualManifestUrl;
              useCustomHlsLoader = true;
            } else {
              // Native Apple/Safari <video> cannot resolve virtual or blob: .m3u8 URLs
              playbackFile = rawUrl;
              useCustomHlsLoader = false;
            }
          }
        }

        if (isCancelled) return;

        const hlsDvrController =
          isLiveStream && hlsJsSupported && dvrSessionId
            ? new HlsLiveDvrController(dvrSessionId, video.id, dynamicHlsTracker)
            : null;
        activeHlsDvrController = hlsDvrController;

        const hlsConfig: Record<string, unknown> = {
          progressive: true,
          lowLatencyMode: false,
          preferManagedMediaSource: true,
          maxBufferLength: isLiveStream ? 24 : 30,
          backBufferLength: isLiveStream ? 60 : 30,
          maxBufferSize: isMobile ? 120_000_000 : 200_000_000,
          startFragPrefetch: true,
          maxBufferHole: 0.5,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 10,
          highBufferWatchdogPeriod: 2,
          abrEwmaDefaultEstimate: 20_000_000,
          abrBandWidthFactor: 0.8,
          abrBandWidthUpFactor: 0.65,
          abrEwmaFastLive: 3,
          abrEwmaSlowLive: 9,
          abrEwmaFastVoD: 3,
          abrEwmaSlowVoD: 9,
          fragLoadingTimeOut: 15_000,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 500,
          levelLoadingTimeOut: 10_000,
          levelLoadingMaxRetry: 5,
          maxStarvationDelay: 4,
          maxLoadingDelay: 4,
          ...(hlsDvrController
            ? {
                pLoader: hlsDvrController.createPlaylistLoaderClass(),
                fLoader: hlsDvrController.createFragmentLoaderClass(),
              }
            : dynamicHlsSessionMeta
              ? {
                  pLoader: createDynamicHlsPlaylistLoaderClass({
                    sourceUrl: rawUrl,
                    initialMasterUrl: dynamicHlsSessionMeta.manifestUrl,
                    initialExpiresAt: dynamicHlsSessionMeta.expiresAt,
                    isLive: isLiveStream,
                  }),
                }
              : useCustomHlsLoader
                ? {
                    pLoader: createProtectedHlsPlaylistLoaderClass(),
                  }
                : {}),
          ...(isLiveStream
            ? {
                liveBackBufferLength: 60,
                liveSyncDurationCount: 3,
                liveMaxLatencyDurationCount: 10,
                liveSyncOnStallIncrease: 1,
              }
            : {}),
        };

        const isPhoneViewport =
          isMobile || (typeof window !== 'undefined' && window.innerWidth < 640);

        const player = new window.Playerjs({
          id: PLAYER_CONTAINER_ID,
          file: playbackFile,
          hls: isHls && hlsJsSupported ? 1 : undefined,
          poster: video.thumbnailSrc || undefined,
          title: '',
          control_title: { on: 0 },
          autoplay: playbackFile ? 1 : 0,
          start: !isLiveStream && resumeSeconds > 0 ? resumeSeconds : undefined,
          timestore: 0,
          eventstracker: 1,
          eventlisteners: 1,
          cstmfs: 1,
          fsid: WATCH_STAGE_ID,
          nativefulldroid: 0,
          nativefullios: 0,
          nativehlsios: hlsJsSupported ? 0 : 1,
          nativehlsinsafari: hlsJsSupported ? 0 : 1,
          nativehlsinedge: hlsJsSupported ? 0 : 1,
          landfullmobile: isMobile ? 1 : 0,
          hlsautoquality: 0,
          default_quality: '1080p',
          hlschangequality: 'current',
          qualitystore: 0,
          pip: { on: 0 },
          toolbar: {
            h: isPhoneViewport ? 34 : 42,
            leftandrightpadding: isPhoneViewport ? 4 : 10,
          },
          control_line: {
            dom: 'timeline',
            tip: 0,
            h: isPhoneViewport ? 3 : 4,
            margin: isPhoneViewport ? '0 8 34 8' : '0 14 42 14',
            bgpadding: isPhoneViewport ? '6 0 6 0' : '6 0 6 0',
            handle: 1,
            handlescale: isPhoneViewport ? 0.95 : 1.1,
          },
          control_play: {
            scale: isPhoneViewport ? 1.05 : 1.3,
            scaleover: isPhoneViewport ? 1.15 : 1.45,
            margin: isPhoneViewport ? '0 8 0 10' : '0 16 0 18',
          },
          control_mute: {
            scale: isPhoneViewport ? 1.0 : 1.15,
            scaleover: isPhoneViewport ? 1.1 : 1.3,
            margin: isPhoneViewport ? '0 6 0 4' : '0 8 0 4',
          },
          control_volume: {
            h: 4,
            w: isPhoneViewport ? 72 : 100,
            handlescale: isPhoneViewport ? 0.95 : 1.1,
            bgpadding: '6 0 6 0',
          },
          control_time: {
            fontsize: isPhoneViewport ? 10 : 12,
            margin: isPhoneViewport ? '0 0 0 6' : '0 0 0 14',
          },
          control_duration: {
            fontsize: isPhoneViewport ? 10 : 12,
            margin: '0 0 0 2',
          },
          control_live: {
            fontsize: isPhoneViewport ? 10 : 11,
            margin: isPhoneViewport ? '0 0 0 6' : '0 0 0 14',
          },
          control_settings: {
            scale: isPhoneViewport ? 1.0 : 1.15,
            scaleover: isPhoneViewport ? 1.1 : 1.3,
            margin: isPhoneViewport ? '0 4 0 6' : '0 4 0 14',
          },
          control_full: {
            scale: isPhoneViewport ? 1.0 : 1.15,
            scaleover: isPhoneViewport ? 1.1 : 1.3,
            margin: isPhoneViewport ? '0 8 0 6' : '0 14 0 14',
          },
          control_start: {
            scale: isPhoneViewport ? 1.5 : 2.0,
            scaleover: isPhoneViewport ? 1.65 : 2.15,
          },
          settings: {
            fontsize: isPhoneViewport ? 11 : 13,
            headfontsize: isPhoneViewport ? 13 : 16,
            valuefontsize: isPhoneViewport ? 10 : 11,
            padding: isPhoneViewport ? '6 10 6 10' : '8 12 8 15',
          },
          hlsconfig: hlsConfig,
        });

        playerInstanceRef.current = player;

        const immediateFrame = document.getElementById(`oframe${PLAYER_CONTAINER_ID}`);
        if (immediateFrame) {
          setPlayerFrameEl(immediateFrame);
        }

        if (isMobile) {
          initFallbackTimer = window.setTimeout(() => {
            if (!isCancelled && playerInstanceRef.current) {
              try {
                if (!playerInstanceRef.current.api('isfullscreen')) {
                  playerInstanceRef.current.api('fullscreen');
                }
              } catch {
                // Ignore fallback fullscreen errors
              }
            }
          }, 120);
        }
      })
      .catch(() => {
        // Ignore script load error; back arrow remains accessible
      });

    return () => {
      isCancelled = true;
      activeHlsDvrController?.dispose();
      activeHlsDvrController = null;
      protectedHlsSession?.revoke();
      protectedHlsSession = null;
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      if (initFallbackTimer !== undefined) window.clearTimeout(initFallbackTimer);
      if (autoReauthTimer !== undefined) window.clearTimeout(autoReauthTimer);

      persistCurrentTime(true);

      document.removeEventListener('fullscreenchange', handleNativeFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleNativeFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleNativeFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleNativeFullscreenChange);
      document.removeEventListener('webkitendfullscreen', handleIosNativeExitFullscreen, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageUnload);
      window.removeEventListener('beforeunload', handlePageUnload);

      if (containerEl) {
        containerEl.removeEventListener('hls', handleHlsCreated);
        containerEl.removeEventListener('init', handlePlayerInit);
        containerEl.removeEventListener('exitfullscreen', handlePlayerExitFullscreen);
        containerEl.removeEventListener('ui', handlePlayerUiToggle);
        containerEl.removeEventListener('start', applyResumeSeekIfNeeded);
        containerEl.removeEventListener('play', handlePlayerPlay);
        containerEl.removeEventListener('duration', applyResumeSeekIfNeeded);
        containerEl.removeEventListener('time', handlePlayerTime);
        containerEl.removeEventListener('pause', handlePlayerPause);
        containerEl.removeEventListener('seek', handlePlayerSeek);
        containerEl.removeEventListener('userseek', handlePlayerSeek);
        containerEl.removeEventListener('stop', handleShowControls);
        containerEl.removeEventListener('finish', handlePlayerEnded);
        containerEl.removeEventListener('end', handlePlayerEnded);
        containerEl.removeEventListener('error', handlePlayerError);
      }

      if (playerInstanceRef.current) {
        try {
          playerInstanceRef.current.api('destroy');
        } catch {
          // Ignore cleanup errors if DOM already detached
        }
        playerInstanceRef.current = null;
      }

      persistNowRef.current = () => {};
      unlockOrientation();
      void exitDocumentFullscreen();
    };
  }, [
    initialStartSeconds,
    isDashShaka,
    leaveWatchPage,
    retrySeed,
    skipSegment,
    video.id,
    video.isLive,
    video.streamType,
    video.thumbnailSrc,
    video.title,
    video.videoUrl,
  ]);

  // Enforce disablePictureInPicture on PlayerJS <video> when not in PiP and track PiP support
  useEffect(() => {
    if (isDashShaka) {
      playerJsVideoRef.current = null;
      setIsPlayerJsPiP(false);
      setIsPlayerJsPiPSupported(false);
      return;
    }

    const containerEl = playerContainerRef.current;
    if (!containerEl) return;

    let boundVideo:
      | (HTMLVideoElement & {
          webkitSupportsPresentationMode?: (
            mode: 'inline' | 'fullscreen' | 'picture-in-picture'
          ) => boolean;
          webkitSetPresentationMode?: (
            mode: 'inline' | 'fullscreen' | 'picture-in-picture'
          ) => void;
          webkitPresentationMode?: 'inline' | 'fullscreen' | 'picture-in-picture';
        })
      | null = null;

    const handleEnterPiP = () => {
      setIsPlayerJsPiP(true);
    };

    const handleLeavePiP = () => {
      setIsPlayerJsPiP(false);
      if (boundVideo) {
        boundVideo.disablePictureInPicture = true;
      }
    };

    const handleWebkitPresentationChange = () => {
      if (!boundVideo) return;
      const active = boundVideo.webkitPresentationMode === 'picture-in-picture';
      setIsPlayerJsPiP(active);
      if (!active && document.pictureInPictureElement !== boundVideo) {
        boundVideo.disablePictureInPicture = true;
      }
    };

    const bindVideoElement = () => {
      const videoEl = containerEl.querySelector('video') as typeof boundVideo;
      if (!videoEl) return;

      if (document.pictureInPictureElement !== videoEl) {
        videoEl.disablePictureInPicture = true;
      }

      if (boundVideo === videoEl) return;

      if (boundVideo) {
        boundVideo.removeEventListener('enterpictureinpicture', handleEnterPiP);
        boundVideo.removeEventListener('leavepictureinpicture', handleLeavePiP);
        boundVideo.removeEventListener(
          'webkitpresentationmodechanged',
          handleWebkitPresentationChange
        );
      }

      boundVideo = videoEl;
      playerJsVideoRef.current = videoEl;

      const standardSupported =
        typeof document !== 'undefined' &&
        Boolean(document.pictureInPictureEnabled) &&
        typeof videoEl.requestPictureInPicture === 'function';
      const webkitSupported =
        typeof videoEl.webkitSetPresentationMode === 'function' &&
        Boolean(videoEl.webkitSupportsPresentationMode?.('picture-in-picture'));
      setIsPlayerJsPiPSupported(standardSupported || webkitSupported);

      videoEl.addEventListener('enterpictureinpicture', handleEnterPiP);
      videoEl.addEventListener('leavepictureinpicture', handleLeavePiP);
      videoEl.addEventListener('webkitpresentationmodechanged', handleWebkitPresentationChange);
    };

    bindVideoElement();
    const observer = new MutationObserver(bindVideoElement);
    observer.observe(containerEl, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      if (boundVideo) {
        boundVideo.removeEventListener('enterpictureinpicture', handleEnterPiP);
        boundVideo.removeEventListener('leavepictureinpicture', handleLeavePiP);
        boundVideo.removeEventListener(
          'webkitpresentationmodechanged',
          handleWebkitPresentationChange
        );
        if (document.pictureInPictureElement === boundVideo) {
          void document.exitPictureInPicture().catch(() => {});
        }
        boundVideo.disablePictureInPicture = true;
      }
      playerJsVideoRef.current = null;
    };
  }, [isDashShaka, retrySeed, video.id]);

  const getHlsDvrBounds = useCallback(() => {
    const videoEl = playerJsVideoRef.current;
    if (!videoEl || !video.isLive || isDashShaka) return null;

    const sk = videoEl.seekable;
    if (!sk || sk.length === 0) return null;

    const seekStart = sk.start(0);
    const seekEnd = sk.end(sk.length - 1);
    if (!Number.isFinite(seekEnd) || seekEnd <= 0) return null;

    const cur = videoEl.currentTime;
    if (hlsDvrAnchorRef.current === null && Number.isFinite(cur) && cur > 0) {
      hlsDvrAnchorRef.current = Math.max(seekStart, cur);
    }

    const effectiveMin = Math.max(seekStart, hlsDvrAnchorRef.current ?? seekStart);
    const effectiveMax = Math.max(effectiveMin, seekEnd);
    const durationSec = Math.max(0, effectiveMax - effectiveMin);
    const currentSec = Math.max(0, Math.min(durationSec, cur - effectiveMin));
    const behindLiveSec = Math.max(0, effectiveMax - cur);
    const isBehindLive = durationSec > 3 && behindLiveSec > 20;

    return { effectiveMin, effectiveMax, durationSec, currentSec, isBehindLive };
  }, [isDashShaka, video.isLive]);

  const resolveHlsDvrFrameForOffset = useCallback(
    (offsetSec: number, currentSec?: number): string | null => {
      const store = hlsFrameStoreRef.current;
      const videoEl = playerJsVideoRef.current;
      const nearby = store?.getNearestFrame(offsetSec, 180) ?? null;
      if (nearby) return nearby;
      if (
        videoEl &&
        typeof currentSec === 'number' &&
        Math.abs(offsetSec - currentSec) <= 2.5
      ) {
        const snap = captureVideoFrameDataUrl(videoEl, 160);
        if (snap) return snap;
      }
      return store?.getNearestFrame(offsetSec, Infinity) ?? video.thumbnailSrc ?? null;
    },
    [video.thumbnailSrc]
  );

  const updateHlsDvrPreviewAtRatio = useCallback(
    (ratio: number) => {
      const trackEl = hlsDvrTrackRef.current;
      const bounds = getHlsDvrBounds();
      const durationSec = bounds?.durationSec ?? hlsDvrState.durationSec;
      if (!trackEl || durationSec < 2) return;

      const clampedRatio = Math.min(1, Math.max(0, ratio));
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return;

      const offsetSec = clampedRatio * durationSec;
      const targetTime = (bounds?.effectiveMin ?? 0) + offsetSec;
      const isLiveEdge = bounds ? bounds.effectiveMax - targetTime <= 20 : clampedRatio > 0.94;
      const frameUrl = resolveHlsDvrFrameForOffset(
        offsetSec,
        bounds?.currentSec ?? hlsDvrState.currentSec
      );

      setHlsDvrPreview({
        offsetSec,
        centerX: clampedRatio * rect.width,
        trackWidth: rect.width,
        isLiveEdge,
        frameUrl,
      });
    },
    [getHlsDvrBounds, hlsDvrState.currentSec, hlsDvrState.durationSec, resolveHlsDvrFrameForOffset]
  );

  useEffect(() => {
    if (!isControlsVisible && !isScrubbingHlsDvrRef.current) {
      setHlsDvrPreview(null);
    }
  }, [isControlsVisible]);

  useEffect(() => {
    if (!video.isLive || isDashShaka) return;

    const captureHlsFrame = () => {
      const videoEl = playerJsVideoRef.current;
      const bounds = getHlsDvrBounds();
      if (!videoEl || !bounds || !hlsFrameStoreRef.current) return;
      const minGap = hlsFrameStoreRef.current.getCount() < 3 ? 0.5 : 1.8;
      hlsFrameStoreRef.current.recordFrame(bounds.currentSec, videoEl, minGap);
    };

    const syncHlsDvr = () => {
      captureHlsFrame();
      if (isScrubbingHlsDvrRef.current) return;
      const bounds = getHlsDvrBounds();
      if (!bounds) return;
      setHlsDvrState((prev) => {
        const nextCur = Math.floor(bounds.currentSec);
        const nextDur = Math.floor(bounds.durationSec);
        if (
          Math.floor(prev.currentSec) === nextCur &&
          Math.floor(prev.durationSec) === nextDur &&
          prev.isBehindLive === bounds.isBehindLive
        ) {
          return prev;
        }
        return {
          currentSec: bounds.currentSec,
          durationSec: bounds.durationSec,
          isBehindLive: bounds.isBehindLive,
        };
      });
    };

    let rafId = 0;
    let lastFrameAt = performance.now();

    const animateHlsRedLine = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastFrameAt) / 1000));
      lastFrameAt = now;

      if (!isScrubbingHlsDvrRef.current) {
        const bounds = getHlsDvrBounds();
        if (bounds && bounds.durationSec >= 2) {
          const targetPct = Math.min(
            100,
            Math.max(0, (bounds.currentSec / bounds.durationSec) * 100)
          );
          const prevPct = hlsDvrDisplayPctRef.current ?? targetPct;
          const diff = targetPct - prevPct;
          const nextPct =
            Math.abs(diff) < 0.01
              ? targetPct
              : prevPct + diff * Math.min(1, dtSec * 14);
          hlsDvrDisplayPctRef.current = nextPct;

          const pctCss = `${nextPct.toFixed(3)}%`;
          if (hlsDvrFillRef.current) {
            hlsDvrFillRef.current.style.width = pctCss;
          }
          if (hlsDvrThumbRef.current) {
            hlsDvrThumbRef.current.style.left = pctCss;
          }
        }
      }

      rafId = window.requestAnimationFrame(animateHlsRedLine);
    };

    const timer = window.setInterval(syncHlsDvr, 250);
    if (isControlsVisible) {
      rafId = window.requestAnimationFrame(animateHlsRedLine);
    }
    return () => {
      window.clearInterval(timer);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [getHlsDvrBounds, isControlsVisible, isDashShaka, retrySeed, video.isLive]);

  const seekHlsDvrOffset = useCallback(
    (offsetSeconds: number) => {
      const videoEl = playerJsVideoRef.current;
      const bounds = getHlsDvrBounds();
      if (!videoEl || !bounds) return;

      const clampedOffset = Math.max(0, Math.min(bounds.durationSec, offsetSeconds));
      const targetTime = Math.min(
        bounds.effectiveMax,
        Math.max(bounds.effectiveMin, bounds.effectiveMin + clampedOffset)
      );
      try {
        videoEl.currentTime = targetTime;
        playerInstanceRef.current?.api('seek', targetTime);
      } catch {
        videoEl.currentTime = targetTime;
      }
      if (isScrubbingHlsDvrRef.current && bounds.durationSec > 0) {
        const immediatePct = Math.min(
          100,
          Math.max(0, (clampedOffset / bounds.durationSec) * 100)
        );
        hlsDvrDisplayPctRef.current = immediatePct;
        const pctCss = `${immediatePct.toFixed(3)}%`;
        if (hlsDvrFillRef.current) hlsDvrFillRef.current.style.width = pctCss;
        if (hlsDvrThumbRef.current) hlsDvrThumbRef.current.style.left = pctCss;
      }
      setHlsDvrState({
        currentSec: clampedOffset,
        durationSec: bounds.durationSec,
        isBehindLive: bounds.durationSec > 3 && bounds.effectiveMax - targetTime > 20,
      });
    },
    [getHlsDvrBounds]
  );

  const seekHlsDvrRelative = useCallback(
    (deltaSec: number) => {
      const bounds = getHlsDvrBounds();
      if (!bounds) return;
      seekHlsDvrOffset(bounds.currentSec + deltaSec);
    },
    [getHlsDvrBounds, seekHlsDvrOffset]
  );

  const jumpHlsToLive = useCallback(() => {
    const videoEl = playerJsVideoRef.current;
    const bounds = getHlsDvrBounds();
    if (!videoEl || !bounds) return;

    const targetTime = Math.max(bounds.effectiveMin, bounds.effectiveMax - 2);
    try {
      videoEl.currentTime = targetTime;
      playerInstanceRef.current?.api('seek', targetTime);
      if (videoEl.paused) {
        void videoEl.play().catch(() => {});
      }
    } catch {
      videoEl.currentTime = targetTime;
    }
    setHlsDvrState((prev) => ({
      ...prev,
      currentSec: bounds.durationSec,
      isBehindLive: false,
    }));
  }, [getHlsDvrBounds]);

  const effectiveControlsVisible =
    isControlsVisible || (isVodWithStoryline && isStorylineOpen);
  const effectiveVodDuration =
    mediaDurationSeconds > 0 ? mediaDurationSeconds : video.durationSeconds || 0;
  const canShowStoryline = isVodWithStoryline && effectiveVodDuration > 0;

  const vodStorylineSegments = useMemo(
    () =>
      canShowStoryline
        ? buildStorylineSegments(video, effectiveVodDuration, vodPlaybackId, vodStoryboard)
        : [],
    [canShowStoryline, effectiveVodDuration, video, vodPlaybackId, vodStoryboard]
  );

  useEffect(() => {
    if (!effectiveControlsVisible) {
      setVodTimelinePreview(null);
    }
  }, [effectiveControlsVisible]);

  useEffect(() => {
    if (!playerFrameEl || !isVodWithStoryline) {
      setVodTimelinePreview(null);
      return;
    }

    let boundTimelineEl: HTMLElement | null = null;
    let isDraggingTimeline = false;

    const resolveTrackEl = (timelineEl: HTMLElement): HTMLElement => {
      const children = Array.from(timelineEl.children) as HTMLElement[];
      const linesCandidate = children[1];
      if (linesCandidate && linesCandidate.getBoundingClientRect().width > 40) {
        return linesCandidate;
      }
      for (const child of children) {
        if (child.getBoundingClientRect().width > 40) {
          return child;
        }
      }
      return timelineEl;
    };

    const updatePreviewFromClientX = (clientX: number) => {
      if (!boundTimelineEl) return;
      const trackRect = resolveTrackEl(boundTimelineEl).getBoundingClientRect();
      const frameRect = playerFrameEl.getBoundingClientRect();
      let dur = effectiveVodDuration;
      if (dur <= 0 && playerInstanceRef.current) {
        try {
          const rawDur = Number(playerInstanceRef.current.api('duration') ?? 0);
          if (Number.isFinite(rawDur) && rawDur > 0) {
            dur = rawDur;
          }
        } catch {
          dur = 0;
        }
      }
      if (dur <= 0 || trackRect.width <= 0 || frameRect.width <= 0) return;

      const ratio = Math.min(1, Math.max(0, (clientX - trackRect.left) / trackRect.width));
      const timeSeconds = Math.round(ratio * dur);
      const centerX = trackRect.left - frameRect.left + ratio * trackRect.width;
      const bottomOffsetPx = Math.max(52, Math.round(frameRect.bottom - trackRect.top + 14));

      setVodTimelinePreview({
        timeSeconds,
        centerX,
        containerWidth: frameRect.width,
        bottomOffsetPx,
      });
    };

    const onTimelinePointerMove = (e: PointerEvent) => {
      updatePreviewFromClientX(e.clientX);
    };

    const onTimelinePointerDown = (e: PointerEvent) => {
      isDraggingTimeline = true;
      updatePreviewFromClientX(e.clientX);
    };

    const onTimelinePointerLeave = () => {
      if (!isDraggingTimeline) {
        setVodTimelinePreview(null);
      }
    };

    const onTimelineTouchStart = (e: TouchEvent) => {
      isDraggingTimeline = true;
      if (e.touches[0]) {
        updatePreviewFromClientX(e.touches[0].clientX);
      }
    };

    const onTimelineTouchMove = (e: TouchEvent) => {
      isDraggingTimeline = true;
      if (e.touches[0]) {
        updatePreviewFromClientX(e.touches[0].clientX);
      }
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (isDraggingTimeline) {
        updatePreviewFromClientX(e.clientX);
      }
    };

    const onWindowTouchMove = (e: TouchEvent) => {
      if (isDraggingTimeline && e.touches[0]) {
        updatePreviewFromClientX(e.touches[0].clientX);
      }
    };

    const onDragEnd = () => {
      if (isDraggingTimeline) {
        isDraggingTimeline = false;
        setVodTimelinePreview(null);
      }
    };

    const attachToTimeline = () => {
      const target = document.getElementById(`${PLAYER_CONTAINER_ID}_control_timeline`);
      if (!target || target === boundTimelineEl) return;

      if (boundTimelineEl) {
        boundTimelineEl.removeEventListener('pointermove', onTimelinePointerMove, true);
        boundTimelineEl.removeEventListener('pointerdown', onTimelinePointerDown, true);
        boundTimelineEl.removeEventListener('pointerleave', onTimelinePointerLeave);
        boundTimelineEl.removeEventListener('touchstart', onTimelineTouchStart, true);
        boundTimelineEl.removeEventListener('touchmove', onTimelineTouchMove, true);
      }

      boundTimelineEl = target;
      boundTimelineEl.addEventListener('pointermove', onTimelinePointerMove, {
        passive: true,
        capture: true,
      });
      boundTimelineEl.addEventListener('pointerdown', onTimelinePointerDown, {
        passive: true,
        capture: true,
      });
      boundTimelineEl.addEventListener('pointerleave', onTimelinePointerLeave);
      boundTimelineEl.addEventListener('touchstart', onTimelineTouchStart, {
        passive: true,
        capture: true,
      });
      boundTimelineEl.addEventListener('touchmove', onTimelineTouchMove, {
        passive: true,
        capture: true,
      });
    };

    attachToTimeline();
    const observer = new MutationObserver(attachToTimeline);
    observer.observe(playerFrameEl, { childList: true, subtree: true });

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true, capture: true });
    window.addEventListener('touchmove', onWindowTouchMove, { passive: true, capture: true });
    window.addEventListener('pointerup', onDragEnd, true);
    window.addEventListener('touchend', onDragEnd, true);
    window.addEventListener('touchcancel', onDragEnd, true);

    return () => {
      observer.disconnect();
      if (boundTimelineEl) {
        boundTimelineEl.removeEventListener('pointermove', onTimelinePointerMove, true);
        boundTimelineEl.removeEventListener('pointerdown', onTimelinePointerDown, true);
        boundTimelineEl.removeEventListener('pointerleave', onTimelinePointerLeave);
        boundTimelineEl.removeEventListener('touchstart', onTimelineTouchStart, true);
        boundTimelineEl.removeEventListener('touchmove', onTimelineTouchMove, true);
      }
      window.removeEventListener('pointermove', onWindowPointerMove, true);
      window.removeEventListener('touchmove', onWindowTouchMove, true);
      window.removeEventListener('pointerup', onDragEnd, true);
      window.removeEventListener('touchend', onDragEnd, true);
      window.removeEventListener('touchcancel', onDragEnd, true);
    };
  }, [effectiveVodDuration, isVodWithStoryline, playerFrameEl]);

  const topControlsOverlay = (
    <div
      aria-hidden={!effectiveControlsVisible}
      style={{
        position: 'absolute',
        zIndex: 99999,
        pointerEvents: 'none',
      }}
      className={`top-2 left-2 right-2 @lg:top-3.5 @lg:left-4 @lg:right-4 flex items-center gap-1.5 @lg:gap-3 transition-opacity duration-200 ${
        effectiveControlsVisible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <button
        type="button"
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          leaveWatchPage();
        }}
        aria-label="Back to videos"
        tabIndex={effectiveControlsVisible ? 0 : -1}
        style={{
          background: 'transparent',
          border: 0,
          pointerEvents: effectiveControlsVisible ? 'auto' : 'none',
        }}
        className={`shrink-0 inline-flex items-center justify-center p-1 @lg:p-1.5 text-white hover:opacity-75 active:scale-95 transition-opacity duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
          effectiveControlsVisible ? 'cursor-pointer' : ''
        }`}
      >
        <ArrowLeft className="w-5 h-5 @lg:w-6 @lg:h-6 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
      </button>

      <span className="min-w-0 font-display text-xs @lg:text-base font-semibold text-white truncate select-none [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]">
        {video.title}
      </span>

      <div className="ml-auto shrink-0 flex items-center gap-1 @lg:gap-3">
        {viewerCount !== null && (
          <span className="inline-flex items-center gap-1 @lg:gap-1.5 text-[11px] @lg:text-sm font-medium text-white/90 tabular-nums select-none [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]">
            {video.isLive && (
              <span
                className={`w-1.5 h-1.5 @lg:w-2 @lg:h-2 rounded-full shrink-0 ${
                  viewerCount > 0 ? 'bg-red-500 animate-pulse' : 'bg-white/60'
                }`}
              />
            )}
            <Eye className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 shrink-0" />
            <span>
              {viewerCount.toLocaleString()}
              <span className={isLiveChatOpen ? 'hidden @xl:inline' : 'hidden @md:inline'}>
                {' '}
                {video.isLive ? 'watching' : viewerCount === 1 ? 'viewer' : 'viewers'}
              </span>
            </span>
          </span>
        )}

        {video.isLive && (
          <button
            type="button"
            data-player-controls="true"
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setIsLiveChatOpen((prev) => !prev);
            }}
            aria-label={isLiveChatOpen ? 'Hide live chat' : 'Open live chat'}
            aria-pressed={isLiveChatOpen}
            title={isLiveChatOpen ? 'Hide Live Chat' : 'Live Chat'}
            tabIndex={effectiveControlsVisible ? 0 : -1}
            style={{
              background: 'transparent',
              border: 0,
              pointerEvents: effectiveControlsVisible ? 'auto' : 'none',
            }}
            className={`inline-flex items-center gap-1 @lg:gap-1.5 p-1 @lg:p-1.5 bg-transparent border-0 text-[11px] @lg:text-sm font-medium [text-shadow:0_1px_4px_rgba(0,0,0,0.9)] hover:opacity-75 active:scale-95 transition-opacity duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
              isLiveChatOpen ? 'text-[#93C5FD]' : 'text-white'
            } ${effectiveControlsVisible ? 'cursor-pointer' : ''}`}
          >
            <MessageSquare className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 shrink-0 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
            <span className={isLiveChatOpen ? 'hidden @xl:inline' : 'hidden @sm:inline'}>Chat</span>
          </button>
        )}

        {canShowStoryline && (
          <button
            type="button"
            data-player-controls="true"
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setIsStorylineOpen((prev) => !prev);
            }}
            aria-label={isStorylineOpen ? 'Hide episode storyline' : 'Show episode storyline'}
            aria-pressed={isStorylineOpen}
            title={isStorylineOpen ? 'Hide Storyline' : 'Show Storyline'}
            tabIndex={effectiveControlsVisible ? 0 : -1}
            style={{
              background: 'transparent',
              border: 0,
              pointerEvents: effectiveControlsVisible ? 'auto' : 'none',
            }}
            className={`inline-flex items-center gap-1 @lg:gap-1.5 p-1 @lg:p-1.5 bg-transparent border-0 text-[11px] @lg:text-sm font-medium [text-shadow:0_1px_4px_rgba(0,0,0,0.9)] hover:opacity-75 active:scale-95 transition-opacity duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
              isStorylineOpen ? 'text-[#93C5FD]' : 'text-white'
            } ${effectiveControlsVisible ? 'cursor-pointer' : ''}`}
          >
            <Film className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 shrink-0 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
            <span className="hidden @lg:inline">Storyline</span>
          </button>
        )}

        {!isDashShaka && isPlayerJsPiPSupported && (
          <button
            type="button"
            data-player-controls="true"
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void togglePlayerJsPiP();
            }}
            aria-label={isPlayerJsPiP ? 'Exit picture-in-picture' : 'Enter picture-in-picture'}
            aria-pressed={isPlayerJsPiP}
            title={isPlayerJsPiP ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
            tabIndex={effectiveControlsVisible ? 0 : -1}
            style={{
              background: 'transparent',
              border: 0,
              pointerEvents: effectiveControlsVisible ? 'auto' : 'none',
            }}
            className={`inline-flex items-center justify-center p-1 @lg:p-1.5 bg-transparent border-0 text-[11px] @lg:text-sm font-medium [text-shadow:0_1px_4px_rgba(0,0,0,0.9)] hover:opacity-75 active:scale-95 transition-opacity duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
              isPlayerJsPiP ? 'text-[#60A5FA]' : 'text-white'
            } ${effectiveControlsVisible ? 'cursor-pointer' : ''}`}
          >
            <PictureInPicture2 className="w-4 h-4 @lg:w-[18px] @lg:h-[18px] shrink-0 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
          </button>
        )}

        <button
          type="button"
          data-player-controls="true"
          disabled={shareStatus === 'loading'}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void handleShareClick();
          }}
          aria-label="Share video link"
          tabIndex={effectiveControlsVisible ? 0 : -1}
          style={{
            background: 'transparent',
            border: 0,
            pointerEvents: effectiveControlsVisible ? 'auto' : 'none',
          }}
          className={`inline-flex items-center gap-1 @lg:gap-1.5 p-1 @lg:p-1.5 bg-transparent border-0 text-white text-[11px] @lg:text-sm font-medium [text-shadow:0_1px_4px_rgba(0,0,0,0.9)] hover:opacity-75 active:scale-95 transition-opacity duration-150 disabled:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
            effectiveControlsVisible ? 'cursor-pointer' : ''
          }`}
        >
          {shareStatus === 'copied' ? (
            <>
              <Check className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 text-emerald-400 shrink-0 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
              <span className={isLiveChatOpen ? 'hidden @xl:inline' : 'hidden @sm:inline'}>Copied</span>
            </>
          ) : shareStatus === 'error' ? (
            <>
              <Forward className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 text-amber-300 shrink-0 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
              <span className={isLiveChatOpen ? 'hidden @xl:inline' : 'hidden @sm:inline'}>Failed</span>
            </>
          ) : (
            <>
              <Forward className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 shrink-0 [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.9))]" />
              <span className={isLiveChatOpen ? 'hidden @xl:inline' : 'hidden @sm:inline'}>
                {shareStatus === 'loading' ? 'Sharing...' : 'Share'}
              </span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  const vodPreviewCue =
    vodTimelinePreview && vodStoryboard
      ? findClosestCue(vodStoryboard.cues, vodTimelinePreview.timeSeconds)
      : null;
  const vodPreviewDims =
    vodPreviewCue && vodStoryboard ? vodStoryboard.sheets[vodPreviewCue.spriteUrl] : null;
  const vodPreviewPartIdx =
    vodTimelinePreview && vodStorylineSegments.length > 0
      ? findActiveStorylineIndex(vodStorylineSegments, vodTimelinePreview.timeSeconds)
      : -1;
  const vodPreviewPartTitle =
    vodPreviewPartIdx >= 0 ? vodStorylineSegments[vodPreviewPartIdx]?.title ?? null : null;
  const vodPreviewFallbackUrl =
    vodTimelinePreview && vodPlaybackId
      ? getMuxThumbnailUrl(vodPlaybackId, vodTimelinePreview.timeSeconds, 284)
      : video.thumbnailSrc;

  const vodTimelinePreviewOverlay =
    isVodWithStoryline && vodTimelinePreview && effectiveControlsVisible && !isStorylineOpen ? (
      <TimelinePreviewTooltip
        visible
        timeSeconds={vodTimelinePreview.timeSeconds}
        centerX={vodTimelinePreview.centerX}
        containerWidth={vodTimelinePreview.containerWidth}
        cue={vodPreviewCue}
        sheetDims={vodPreviewDims}
        imageUrl={!vodPreviewCue ? vodPreviewFallbackUrl : null}
        fallbackImageUrl={video.thumbnailSrc}
        subtitle={vodPreviewPartTitle}
        bottomOffsetPx={vodTimelinePreview.bottomOffsetPx}
        zIndex={99999}
      />
    ) : null;

  const storylineOverlay = canShowStoryline ? (
    <PlaybackStoryline
      video={video}
      currentTimeSeconds={currentTimeSeconds}
      durationSeconds={mediaDurationSeconds}
      isOpen={isStorylineOpen}
      isControlsVisible={effectiveControlsVisible}
      onClose={() => {
        setIsStorylineInteracting(false);
        setIsStorylineOpen(false);
      }}
      onSeekToSeconds={handleStorylineSeek}
      onInteractionChange={setIsStorylineInteracting}
    />
  ) : null;

  const skipAdOverlay =
    skipSegment && isInSkipSegment ? (
      <div
        style={{
          position: 'absolute',
          right: 'clamp(12px, 2.5vw, 24px)',
          bottom: effectiveControlsVisible
            ? canShowStoryline && isStorylineOpen
              ? 'clamp(224px, 34vh, 256px)'
              : 'clamp(64px, 12vh, 80px)'
            : 'clamp(18px, 4vh, 28px)',
          zIndex: 99999,
          pointerEvents: 'auto',
        }}
        className="transition-all duration-200"
      >
        <button
          type="button"
          data-player-controls="true"
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            handleSkipAdClick();
          }}
          aria-label={`${skipSegment.label ?? 'Skip'} to ${formatSkipTimeLabel(skipSegment.endSeconds)}`}
          className="inline-flex items-center gap-2 px-4 py-2.5 sm:px-3.5 sm:py-2 rounded-lg bg-white hover:bg-white/90 text-[#161614] text-xs sm:text-sm font-semibold shadow-lg active:scale-95 transition cursor-pointer"
        >
          <span>{skipSegment.label ?? 'Skip'}</span>
          <span className="text-[#161614]/70 tabular-nums text-[11px] sm:text-xs">
            {formatSkipTimeLabel(skipSegment.endSeconds)}
          </span>
          <SkipForward className="w-4 h-4 shrink-0" />
        </button>
      </div>
    ) : null;

  const hlsLiveDvrOverlay =
    video.isLive && !isDashShaka && hlsDvrState.durationSec >= 2 ? (
      <div
        data-player-controls="true"
        aria-hidden={!isControlsVisible}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          left: 'clamp(8px, 2vw, 18px)',
          right: 'clamp(8px, 2vw, 18px)',
          bottom: 'clamp(42px, 8vh, 62px)',
          zIndex: 99998,
          pointerEvents: isControlsVisible ? 'auto' : 'none',
        }}
        className={`flex items-center gap-1 @lg:gap-2 rounded-lg @lg:rounded-xl bg-black/75 border border-white/15 px-2 py-1 @lg:px-3 @lg:py-1.5 backdrop-blur-md text-white text-[10px] @lg:text-xs font-medium tabular-nums shadow-lg transition-opacity duration-200 ${
          isControlsVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button
          type="button"
          onClick={() => seekHlsDvrRelative(-10)}
          aria-label="Rewind 10 seconds"
          title="Rewind 10s"
          tabIndex={isControlsVisible ? 0 : -1}
          className="inline-flex items-center gap-0.5 px-1 @lg:px-1.5 py-0.5 @lg:py-1 rounded-md hover:bg-white/15 active:scale-95 transition cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3 h-3 @lg:w-3.5 @lg:h-3.5" />
          <span className="hidden @lg:inline">10s</span>
        </button>

        <span className="shrink-0 min-w-[30px] @lg:min-w-[36px] text-white/90">
          {formatSkipTimeLabel(hlsDvrState.currentSec)}
        </span>

        <div
          ref={hlsDvrTrackRef}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width > 0) {
              updateHlsDvrPreviewAtRatio((e.clientX - rect.left) / rect.width);
            }
          }}
          onPointerLeave={() => {
            if (!isScrubbingHlsDvrRef.current) {
              setHlsDvrPreview(null);
            }
          }}
          onTouchMove={(e) => {
            const touch = e.touches[0];
            const rect = e.currentTarget.getBoundingClientRect();
            if (touch && rect.width > 0) {
              updateHlsDvrPreviewAtRatio((touch.clientX - rect.left) / rect.width);
            }
          }}
          className="relative flex-1 h-5 flex items-center group/scrubber"
        >
          <TimelinePreviewTooltip
            visible={Boolean(hlsDvrPreview)}
            timeSeconds={hlsDvrPreview?.offsetSec ?? 0}
            centerX={hlsDvrPreview?.centerX ?? 0}
            containerWidth={hlsDvrPreview?.trackWidth ?? 0}
            imageUrl={hlsDvrPreview?.frameUrl}
            fallbackImageUrl={video.thumbnailSrc}
            isLiveEdge={hlsDvrPreview?.isLiveEdge}
            bottomOffsetPx={28}
            zIndex={99999}
          />
          <div className="w-full h-1 group-hover/scrubber:h-1.5 bg-white/25 rounded-full overflow-hidden transition-[height] duration-150">
            <div
              ref={hlsDvrFillRef}
              className="h-full bg-red-500 rounded-full will-change-[width]"
              style={{
                width: `${
                  hlsDvrDisplayPctRef.current ??
                  (hlsDvrState.durationSec > 0
                    ? Math.min(100, Math.max(0, (hlsDvrState.currentSec / hlsDvrState.durationSec) * 100))
                    : 100)
                }%`,
              }}
            />
          </div>
          <div
            ref={hlsDvrThumbRef}
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-red-500 shadow ring-2 ring-white/80 transition-transform group-hover/scrubber:scale-110 will-change-[left]"
            style={{
              left: `${
                hlsDvrDisplayPctRef.current ??
                (hlsDvrState.durationSec > 0
                  ? Math.min(100, Math.max(0, (hlsDvrState.currentSec / hlsDvrState.durationSec) * 100))
                  : 100)
              }%`,
            }}
          />
          <input
            type="range"
            min={0}
            max={Math.max(0.1, hlsDvrState.durationSec)}
            step="any"
            value={Math.min(
              Math.max(0.1, hlsDvrState.durationSec),
              Math.max(0, hlsDvrState.currentSec)
            )}
            tabIndex={isControlsVisible ? 0 : -1}
            onPointerDown={(e) => {
              isScrubbingHlsDvrRef.current = true;
              const rect = hlsDvrTrackRef.current?.getBoundingClientRect();
              if (rect && rect.width > 0) {
                updateHlsDvrPreviewAtRatio((e.clientX - rect.left) / rect.width);
              }
            }}
            onPointerUp={() => {
              isScrubbingHlsDvrRef.current = false;
              setHlsDvrPreview(null);
            }}
            onPointerCancel={() => {
              isScrubbingHlsDvrRef.current = false;
              setHlsDvrPreview(null);
            }}
            onBlur={() => {
              isScrubbingHlsDvrRef.current = false;
              setHlsDvrPreview(null);
            }}
            onTouchStart={(e) => {
              isScrubbingHlsDvrRef.current = true;
              const touch = e.touches[0];
              const rect = hlsDvrTrackRef.current?.getBoundingClientRect();
              if (touch && rect && rect.width > 0) {
                updateHlsDvrPreviewAtRatio((touch.clientX - rect.left) / rect.width);
              }
            }}
            onTouchEnd={() => {
              isScrubbingHlsDvrRef.current = false;
              setHlsDvrPreview(null);
            }}
            onTouchCancel={() => {
              isScrubbingHlsDvrRef.current = false;
              setHlsDvrPreview(null);
            }}
            onChange={(e) => {
              const val = Number.parseFloat(e.target.value);
              seekHlsDvrOffset(val);
              if (isScrubbingHlsDvrRef.current && hlsDvrState.durationSec > 0) {
                updateHlsDvrPreviewAtRatio(val / hlsDvrState.durationSec);
              }
            }}
            aria-label="Playback position from stream start"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        </div>

        <span className="shrink-0 min-w-[30px] @lg:min-w-[36px] text-right text-white/70">
          {formatSkipTimeLabel(hlsDvrState.durationSec)}
        </span>

        <button
          type="button"
          onClick={() => seekHlsDvrRelative(10)}
          aria-label="Forward 10 seconds"
          title="Forward 10s"
          tabIndex={isControlsVisible ? 0 : -1}
          className="inline-flex items-center gap-0.5 px-1 @lg:px-1.5 py-0.5 @lg:py-1 rounded-md hover:bg-white/15 active:scale-95 transition cursor-pointer shrink-0"
        >
          <RotateCw className="w-3 h-3 @lg:w-3.5 @lg:h-3.5" />
          <span className="hidden @lg:inline">10s</span>
        </button>

        {hlsDvrState.isBehindLive ? (
          <button
            type="button"
            onClick={jumpHlsToLive}
            title="Jump back to live"
            tabIndex={isControlsVisible ? 0 : -1}
            className="inline-flex items-center gap-1 px-1.5 @lg:px-2 py-0.5 rounded bg-white/15 hover:bg-red-600/90 border border-white/20 text-[9.5px] @lg:text-[11px] font-bold tracking-wider uppercase transition cursor-pointer shrink-0"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            <span>GO LIVE</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 px-1.5 @lg:px-2 py-0.5 rounded bg-red-600/90 text-[9.5px] @lg:text-[11px] font-bold tracking-wider uppercase select-none shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            LIVE
          </span>
        )}
      </div>
    ) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black flex items-center justify-center overflow-hidden">
      <div
        ref={stageRef}
        id={WATCH_STAGE_ID}
        className="relative flex flex-row w-full h-full bg-black [&:fullscreen]:max-w-none [&:fullscreen]:w-full [&:fullscreen]:h-full [&:-webkit-full-screen]:max-w-none [&:-webkit-full-screen]:w-full [&:-webkit-full-screen]:h-full"
      >
        <div className="@container relative flex-1 min-w-0 h-full overflow-hidden">
          {/* Portal overlays inside a neutral wrapper within PlayerJS o.frame so pjsdiv > * rules cannot override top/left or background styles */}
          {!isDashShaka && playerFrameEl
            ? createPortal(
                <div
                  data-playerjs-overlay-root="true"
                  className="@container"
                  style={{
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    margin: 0,
                    padding: 0,
                    zIndex: 99998,
                    pointerEvents: 'none',
                  }}
                >
                  {topControlsOverlay}
                  {vodTimelinePreviewOverlay}
                  {storylineOverlay}
                  {hlsLiveDvrOverlay}
                  {skipAdOverlay}
                </div>,
                playerFrameEl
              )
            : (
              <>
                {topControlsOverlay}
                {vodTimelinePreviewOverlay}
                {storylineOverlay}
                {hlsLiveDvrOverlay}
                {skipAdOverlay}
              </>
            )}

          {isDashShaka ? (
            <DashShakaPlayer
              src={video.videoUrl || ''}
              streamType={video.streamType}
              posterUrl={video.thumbnailSrc}
              dvrSessionId={dvrSessionId}
              stageRef={stageRef}
              isControlsVisible={isControlsVisible}
              onControlsVisibilityChange={setIsControlsVisible}
              onPlayingChange={handlePlayingChange}
              onMobileExitFullscreen={leaveWatchPage}
            />
          ) : (
            <>
              {/* PlayerJS Mount Point */}
              <div
                ref={playerContainerRef}
                id={PLAYER_CONTAINER_ID}
                className="w-full h-full"
                style={{ width: '100%', height: '100%' }}
              />

              {playerError && (
                <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/80 px-4">
                  <div className="max-w-sm w-full rounded-2xl bg-[#161614]/95 border border-white/15 p-5 text-center space-y-3.5 shadow-2xl backdrop-blur-md">
                    <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-red-500/15 text-red-400 mx-auto">
                      <AlertCircle className="w-5 h-5" />
                    </div>
                    <p className="text-sm sm:text-base font-medium text-white text-balance">
                      {playerError}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setPlayerError(null);
                        setRetrySeed((prev) => prev + 1);
                      }}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white text-[#161614] text-xs sm:text-sm font-semibold hover:bg-white/90 transition cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {video.isLive && isLiveChatOpen && (
          <LiveChatPanel
            streamId={video.id}
            streamTitle={video.title}
            viewerCount={viewerCount}
            onClose={() => setIsLiveChatOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
