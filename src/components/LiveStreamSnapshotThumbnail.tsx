import { useCallback, useEffect, useRef, useState } from 'react';
import shaka from 'shaka-player';
import { VideoItem } from '../types/media';
import {
  getLiveThumbnailsSnapshot,
  setLiveThumbnailForStream,
} from '../utils/liveThumbnails';
import {
  createProtectedStreamSession,
  extractEdgeCamIdFromUrl,
  isDashStreamUrl,
  isDynamicHlsFeedUrl,
  isHlsStreamUrl,
  requestServerStreamSession,
} from '../utils/streamProtection';
import { captureVideoFrameDataUrl } from '../utils/timelineThumbnails';
import {
  loadShakaStreamWithFallbacks,
  unregisterDynamicHlsSids,
} from './DashShakaPlayer';

interface LiveStreamSnapshotThumbnailProps {
  stream: VideoItem;
  intervalMs?: number;
  onRegisterCapture?: (streamId: string, captureFn: (() => Promise<string | null>) | null) => void;
}

type WebkitWindow = Window & {
  ManagedMediaSource?: typeof MediaSource;
};

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const shakaErr = err as { code?: unknown; data?: unknown; status?: unknown };
  if (typeof shakaErr.status === 'number' && shakaErr.status >= 400 && shakaErr.status < 600) {
    return shakaErr.status;
  }
  if (
    shakaErr.code === shaka.util.Error.Code.BAD_HTTP_STATUS &&
    Array.isArray(shakaErr.data)
  ) {
    const parsed = Number(shakaErr.data[1]);
    if (Number.isFinite(parsed) && parsed >= 400 && parsed < 600) {
      return parsed;
    }
  }
  return null;
}

export function LiveStreamSnapshotThumbnail({
  stream,
  intervalMs = 15_000,
  onRegisterCapture,
}: LiveStreamSnapshotThumbnailProps) {
  const triggerFreshCaptureRef = useRef<(() => Promise<string | null>) | null>(null);
  const latestSnapshotRef = useRef<string | null>(
    stream.isOffline ? null : getLiveThumbnailsSnapshot()[stream.id] ?? null
  );
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(() =>
    stream.isOffline ? null : getLiveThumbnailsSnapshot()[stream.id] ?? null
  );
  const [thumbnailErrorCode, setThumbnailErrorCode] = useState<number | null>(null);

  const rawUrl = stream.videoUrl?.trim() || '';
  const isDash = isDashStreamUrl(rawUrl, stream.streamType);
  const isHlsSource = !isDash || isHlsStreamUrl(rawUrl);

  const captureCurrentSnapshot = useCallback(async (): Promise<string | null> => {
    if (stream.isOffline) return null;
    if (triggerFreshCaptureRef.current) {
      const fresh = await triggerFreshCaptureRef.current();
      if (fresh) return fresh;
    }
    return latestSnapshotRef.current;
  }, [stream.isOffline]);

  useEffect(() => {
    if (!onRegisterCapture) return;
    onRegisterCapture(stream.id, captureCurrentSnapshot);
    return () => {
      onRegisterCapture(stream.id, null);
    };
  }, [captureCurrentSnapshot, onRegisterCapture, stream.id]);

  useEffect(() => {
    if (!rawUrl || stream.isOffline) {
      latestSnapshotRef.current = null;
      setSnapshotUrl(null);
      setThumbnailErrorCode(null);
      return;
    }

    const cached = getLiveThumbnailsSnapshot()[stream.id] ?? null;
    latestSnapshotRef.current = cached;
    setSnapshotUrl(cached);
    setThumbnailErrorCode(null);

    if (typeof document === 'undefined' || !document.body) {
      return;
    }

    let cancelled = false;
    let refreshTimer: number | null = null;
    let retryTimer: number | null = null;
    let pauseTimer: number | null = null;

    // Off-screen decoding host: never mounted inside the visible thumbnail card so only <img> thumbnails render in the UI
    const hostEl = document.createElement('div');
    hostEl.setAttribute('aria-hidden', 'true');
    hostEl.style.position = 'fixed';
    hostEl.style.left = '-9999px';
    hostEl.style.top = '-9999px';
    hostEl.style.width = '16px';
    hostEl.style.height = '9px';
    hostEl.style.opacity = '0.001';
    hostEl.style.pointerEvents = 'none';
    hostEl.style.overflow = 'hidden';

    const videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.volume = 0;
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.disablePictureInPicture = true;
    videoEl.disableRemotePlayback = true;
    videoEl.tabIndex = -1;
    videoEl.style.width = '100%';
    videoEl.style.height = '100%';
    hostEl.appendChild(videoEl);
    document.body.appendChild(hostEl);

    const win = window as WebkitWindow;
    if (
      typeof window.MediaSource === 'undefined' &&
      typeof win.ManagedMediaSource !== 'undefined'
    ) {
      try {
        (window as unknown as { MediaSource: typeof MediaSource }).MediaSource =
          win.ManagedMediaSource;
      } catch {
        // Ignore immutable MediaSource assignment
      }
    }

    shaka.polyfill.installAll();

    const frameWaiters = new Set<() => void>();
    const notifyFrameWaiters = () => {
      for (const waiter of frameWaiters) {
        waiter();
      }
      frameWaiters.clear();
    };

    const offscreenCanvas = document.createElement('canvas');

    const encodeSnapshotFromOffscreenVideo = (): string | null => {
      if (videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
        return null;
      }
      const viaHelper = captureVideoFrameDataUrl(videoEl, 960, 0.82);
      if (viaHelper) return viaHelper;
      try {
        const scale = videoEl.videoWidth > 960 ? 960 / videoEl.videoWidth : 1;
        const w = Math.max(2, Math.round(videoEl.videoWidth * scale));
        const h = Math.max(2, Math.round(videoEl.videoHeight * scale));
        if (offscreenCanvas.width !== w) offscreenCanvas.width = w;
        if (offscreenCanvas.height !== h) offscreenCanvas.height = h;
        const ctx = offscreenCanvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(videoEl, 0, 0, w, h);
        const url = offscreenCanvas.toDataURL('image/jpeg', 0.82);
        return url && url.startsWith('data:image/') ? url : null;
      } catch {
        return null;
      }
    };

    let streamReady = false;
    let shakaPlayer: shaka.Player | null = null;
    let usingNativeHls = false;
    let streamSession: ReturnType<typeof createProtectedStreamSession> | null = null;
    const registeredHlsSids = new Set<string>();
    let samplerRetries = 0;

    const captureSnapshotAndPause = () => {
      if (cancelled) return;
      if (pauseTimer !== null) {
        window.clearTimeout(pauseTimer);
        pauseTimer = null;
      }
      const dataUrl = encodeSnapshotFromOffscreenVideo();
      if (dataUrl) {
        latestSnapshotRef.current = dataUrl;
        setSnapshotUrl(dataUrl);
        setThumbnailErrorCode(null);
        setLiveThumbnailForStream(stream.id, dataUrl);
      }
      try {
        videoEl.pause();
      } catch {
        // Ignore pause errors
      }
      notifyFrameWaiters();
    };

    const grabNextFrameAtLiveEdge = () => {
      if (cancelled) return;
      videoEl.muted = true;
      videoEl.defaultMuted = true;
      videoEl.volume = 0;

      try {
        if (shakaPlayer && shakaPlayer.isLive()) {
          const range = shakaPlayer.seekRange();
          if (range && Number.isFinite(range.end) && range.end > range.start) {
            const offset = isHlsSource ? 3 : 2;
            videoEl.currentTime = Math.max(range.start, range.end - offset);
          }
        } else if (usingNativeHls && videoEl.seekable && videoEl.seekable.length > 0) {
          const liveEnd = videoEl.seekable.end(videoEl.seekable.length - 1);
          if (Number.isFinite(liveEnd) && liveEnd > 0) {
            videoEl.currentTime = Math.max(0, liveEnd - 1.5);
          }
        }
      } catch {
        // Ignore seek errors
      }

      const anyVideo = videoEl as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };

      let captured = false;
      const onDecodedFrame = () => {
        if (captured || cancelled) return;
        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          captured = true;
          captureSnapshotAndPause();
        }
      };

      if (typeof anyVideo.requestVideoFrameCallback === 'function') {
        anyVideo.requestVideoFrameCallback(onDecodedFrame);
      }

      const onTimeUpdate = () => {
        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          videoEl.removeEventListener('timeupdate', onTimeUpdate);
          onDecodedFrame();
        }
      };
      videoEl.addEventListener('timeupdate', onTimeUpdate);

      if (pauseTimer !== null) {
        window.clearTimeout(pauseTimer);
      }
      pauseTimer = window.setTimeout(() => {
        videoEl.removeEventListener('timeupdate', onTimeUpdate);
        onDecodedFrame();
      }, 1500);

      void videoEl.play().catch(() => {});
    };

    triggerFreshCaptureRef.current = async (): Promise<string | null> => {
      if (cancelled) return latestSnapshotRef.current;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          frameWaiters.delete(finish);
          resolve();
        };
        frameWaiters.add(finish);
        window.setTimeout(finish, streamReady ? 1600 : 2000);
        if (streamReady) {
          grabNextFrameAtLiveEdge();
        }
      });
      if (cancelled) return latestSnapshotRef.current;
      return encodeSnapshotFromOffscreenVideo() || latestSnapshotRef.current;
    };

    const scheduleSamplerRetry = (resync: boolean, delayMs: number) => {
      if (cancelled) return;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      retryTimer = window.setTimeout(() => {
        if (!cancelled) {
          void startShakaSampler(resync);
        }
      }, delayMs);
    };

    const startShakaSampler = async (resync = false) => {
      if (cancelled || !shakaPlayer || !streamSession) return;
      try {
        await loadShakaStreamWithFallbacks({
          player: shakaPlayer,
          src: rawUrl,
          streamType: stream.streamType,
          isLive: true,
          resync,
          streamSession,
          registeredHlsSids,
          isCancelled: () => cancelled,
        });
        if (cancelled) return;

        // Prefer 360p/480p for lightweight 15-second thumbnail capture
        try {
          const tracks = shakaPlayer.getVariantTracks();
          if (tracks.length > 0) {
            const sorted = [...tracks].sort((a, b) => (a.height || 9999) - (b.height || 9999));
            const previewTrack =
              sorted.find((t) => (t.height || 0) >= 360 && (t.height || 0) <= 480) || sorted[0];
            if (previewTrack) {
              shakaPlayer.configure({ abr: { enabled: false } });
              shakaPlayer.selectVariantTrack(previewTrack, false);
            }
          }
        } catch {
          // Keep ABR defaults
        }

        streamReady = true;
        samplerRetries = 0;
        setThumbnailErrorCode(null);
        grabNextFrameAtLiveEdge();
      } catch (err) {
        if (cancelled) return;
        const code = extractHttpStatus(err);
        if (code !== null) {
          setThumbnailErrorCode(code);
        }
        // Retry transient 5xx/network/expired-token glitches; stop fast on offline 404/400
        if (code !== 404 && code !== 400 && samplerRetries < 3) {
          samplerRetries += 1;
          scheduleSamplerRetry(true, 3500 * samplerRetries);
        }
      }
    };

    if (shaka.Player.isBrowserSupported()) {
      const player = new shaka.Player();
      shakaPlayer = player;
      streamSession = createProtectedStreamSession(rawUrl, {
        kind: isHlsSource ? 'hls' : 'dash',
        isLive: true,
      });

      void player
        .attach(videoEl)
        .then(() => {
          if (cancelled) return;
          player.configure({
            streaming: {
              bufferingGoal: 6,
              rebufferingGoal: 1.5,
              bufferBehind: 6,
              stallEnabled: false,
              safeSeekOffset: 2,
              retryParameters: {
                maxAttempts: isHlsSource ? 2 : 4,
                baseDelay: 400,
                backoffFactor: 1.5,
                fuzzFactor: 0.25,
                timeout: 12000,
              },
            },
            manifest: {
              defaultPresentationDelay: isHlsSource ? 0 : 18,
              dash: {
                ignoreMinBufferTime: true,
                autoCorrectDrift: true,
              },
              hls: {
                liveSegmentsDelay: 2,
                ignoreManifestProgramDateTime: false,
              },
            },
            abr: {
              enabled: true,
              defaultBandwidthEstimate: 450_000,
              restrictions: {
                maxHeight: 480,
              },
              restrictToElementSize: false,
            },
          });

          const onPlayerError = (event: Event) => {
            if (cancelled) return;
            const detail = (event as Event & { detail?: { severity?: number } }).detail;
            if (!detail || detail.severity !== shaka.util.Error.Severity.CRITICAL) return;
            const code = extractHttpStatus(detail);
            if (code !== null) {
              setThumbnailErrorCode(code);
            }
            if (code !== 404 && code !== 400 && samplerRetries < 3) {
              samplerRetries += 1;
              scheduleSamplerRetry(true, 3000 * samplerRetries);
            }
          };
          player.addEventListener('error', onPlayerError);

          void startShakaSampler(false);
        })
        .catch(() => {});
    } else if (
      isHlsSource &&
      !extractEdgeCamIdFromUrl(rawUrl) &&
      videoEl.canPlayType('application/vnd.apple.mpegurl')
    ) {
      usingNativeHls = true;
      void (async () => {
        let nativeUrl = rawUrl;
        if (isDynamicHlsFeedUrl(rawUrl)) {
          const session = await requestServerStreamSession({
            url: rawUrl,
            kind: 'hls',
            isLive: true,
          });
          if (cancelled || !session?.manifestUrl) return;
          nativeUrl = session.manifestUrl;
        }
        let retriedWithoutCors = false;
        videoEl.crossOrigin = 'anonymous';
        const handleNativeError = () => {
          if (cancelled || retriedWithoutCors) return;
          retriedWithoutCors = true;
          videoEl.removeAttribute('crossorigin');
          videoEl.crossOrigin = null;
          videoEl.src = nativeUrl;
          try {
            videoEl.load();
          } catch {
            // Ignore load error
          }
        };
        videoEl.addEventListener('error', handleNativeError);
        videoEl.src = nativeUrl;
        videoEl.addEventListener(
          'loadeddata',
          () => {
            videoEl.removeEventListener('error', handleNativeError);
            if (!cancelled) {
              streamReady = true;
              grabNextFrameAtLiveEdge();
            }
          },
          { once: true }
        );
        try {
          videoEl.load();
        } catch {
          // Ignore load error
        }
      })();
    }

    refreshTimer = window.setInterval(() => {
      if (cancelled || document.visibilityState === 'hidden') return;
      if (streamReady) {
        grabNextFrameAtLiveEdge();
      }
    }, intervalMs);

    return () => {
      cancelled = true;
      triggerFreshCaptureRef.current = null;
      notifyFrameWaiters();
      streamSession?.revoke();
      unregisterDynamicHlsSids(registeredHlsSids);
      registeredHlsSids.clear();
      if (refreshTimer !== null) window.clearInterval(refreshTimer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (pauseTimer !== null) window.clearTimeout(pauseTimer);
      if (shakaPlayer) {
        void shakaPlayer.destroy().catch(() => {});
        shakaPlayer = null;
      }
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {
        // Ignore teardown error
      }
      hostEl.remove();
    };
  }, [intervalMs, isHlsSource, rawUrl, stream.id, stream.isOffline, stream.streamType]);

  return (
    <div className="relative flex w-full aspect-video items-center justify-center bg-[#161614] dark:bg-[#111110] px-6 text-center overflow-hidden select-none">
      {/* Fallback title while initial snapshot captures or when stream is offline */}
      <div
        className={`relative z-10 flex flex-col items-center gap-1.5 transition-opacity duration-300 ${
          snapshotUrl ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        <span className="font-display text-[clamp(1.25rem,1.8vw,2.25rem)] font-bold tracking-tight text-white uppercase">
          {stream.title}
        </span>
        {stream.isOffline ? (
          <span className="text-xs font-medium tracking-wide text-[#A3A39D]">
            Stream Offline
          </span>
        ) : (
          thumbnailErrorCode !== null && (
            <span className="text-[11px] font-medium tracking-wide text-red-400/90">
              {thumbnailErrorCode === 400
                ? 'Error 400 · Proxy update needed'
                : thumbnailErrorCode === 403
                  ? 'Error 403 · Access denied'
                  : thumbnailErrorCode === 404
                    ? 'Error 404 · Stream offline'
                    : `Error ${thumbnailErrorCode} · Unavailable`}
            </span>
          )
        )}
      </div>

      {snapshotUrl && (
        <img
          src={snapshotUrl}
          alt={`${stream.title} live preview thumbnail`}
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-300 opacity-100"
        />
      )}
    </div>
  );
}
