import { Check, Eye, Forward, Loader2, Play, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeLiveViewerCounts } from '../services/viewerStats';
import { VideoItem } from '../types/media';
import {
  fetchServerLiveThumbnails,
  getLiveThumbnailsSnapshot,
  subscribeLiveThumbnails,
} from '../utils/liveThumbnails';
import { DEFAULT_SOCIAL_IMAGE, resolveSocialShareImageUrl } from '../utils/seoMetadata';
import { copyTextToClipboard, createAuthenticatedShareUrl } from '../utils/shareLink';
import { LiveStreamSnapshotThumbnail } from './LiveStreamSnapshotThumbnail';

interface LiveViewProps {
  streams: VideoItem[];
  onSelectStream: (stream: VideoItem) => void;
}

export function LiveView({ streams, onSelectStream }: LiveViewProps) {
  const [liveCounts, setLiveCounts] = useState<Record<string, number>>({});
  const [liveThumbnails, setLiveThumbnails] = useState<Record<string, string>>(() =>
    getLiveThumbnailsSnapshot()
  );
  const [shareStates, setShareStates] = useState<Record<string, 'idle' | 'loading' | 'copied' | 'error'>>({});
  const shareTimersRef = useRef<Record<string, number>>({});
  const captureCallbacksRef = useRef<Record<string, () => Promise<string | null>>>({});

  useEffect(() => {
    const unsubCounts = subscribeLiveViewerCounts(setLiveCounts);
    const unsubThumbs = subscribeLiveThumbnails(setLiveThumbnails);
    void fetchServerLiveThumbnails();
    return () => {
      unsubCounts();
      unsubThumbs();
    };
  }, []);

  useEffect(() => {
    const timers = shareTimersRef.current;
    return () => {
      for (const timerId of Object.values(timers)) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  const handleRegisterCapture = useCallback(
    (streamId: string, captureFn: (() => Promise<string | null>) | null) => {
      if (captureFn) {
        captureCallbacksRef.current[streamId] = captureFn;
      } else {
        delete captureCallbacksRef.current[streamId];
      }
    },
    []
  );

  const handleShareCard = async (stream: VideoItem) => {
    if (stream.isOffline || shareStates[stream.id] === 'loading') return;

    setShareStates((prev) => ({ ...prev, [stream.id]: 'loading' }));
    try {
      const capturedDataUrl = (await captureCallbacksRef.current[stream.id]?.()) ?? null;
      const shareUrl = await createAuthenticatedShareUrl(stream, {
        thumbnailDataUrl: capturedDataUrl,
      });
      const copied = await copyTextToClipboard(shareUrl);
      setShareStates((prev) => ({ ...prev, [stream.id]: copied ? 'copied' : 'error' }));
    } catch {
      setShareStates((prev) => ({ ...prev, [stream.id]: 'error' }));
    }

    if (shareTimersRef.current[stream.id]) {
      window.clearTimeout(shareTimersRef.current[stream.id]);
    }
    shareTimersRef.current[stream.id] = window.setTimeout(() => {
      setShareStates((prev) => ({ ...prev, [stream.id]: 'idle' }));
      delete shareTimersRef.current[stream.id];
    }, 2200);
  };

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-5 sm:space-y-7 lg:space-y-8">
      {/* Header */}
      <section className="flex items-baseline justify-between gap-4 border-b border-[#E4E4DF] dark:border-[#2C2C28] pb-3 sm:pb-4">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF]">
          Live
        </h1>
        <span className="text-xs sm:text-sm font-medium text-[#6B6B66] dark:text-[#A3A39D] tabular-nums">
          {streams.length} {streams.length === 1 ? 'channel' : 'channels'}
        </span>
      </section>

      {/* Live Stream Grid: 1 column on mobile, 2 on tablet, 3 on desktop */}
      {streams.length === 0 ? (
        <div className="bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-xl p-8 sm:p-10 text-center">
          <p className="text-sm font-medium text-[#161614] dark:text-[#F3F3EF]">
            No live streams available yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 lg:gap-6">
          {streams.map((stream) => {
            const isOffline = Boolean(stream.isOffline);
            const viewerCount = liveCounts[stream.id] ?? 0;
            const shareState = shareStates[stream.id] ?? 'idle';
            const cardUrl = currentOrigin
              ? `${currentOrigin}/?page=live&id=${encodeURIComponent(stream.id)}`
              : `/?page=live&id=${encodeURIComponent(stream.id)}`;
            const rawCardThumb =
              (!isOffline && liveThumbnails[stream.id]) ||
              stream.thumbnailSrc ||
              DEFAULT_SOCIAL_IMAGE;
            const cardThumbnailUrl = resolveSocialShareImageUrl(
              rawCardThumb,
              currentOrigin || undefined
            );

            return (
              <article
                key={stream.id}
                itemScope
                itemType="https://schema.org/VideoObject"
                aria-disabled={isOffline ? 'true' : undefined}
                className={`flex flex-col bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-2xl overflow-hidden transition-colors duration-150 ${
                  isOffline ? 'opacity-80 select-none cursor-not-allowed' : ''
                }`}
              >
                <meta itemProp="name" content={stream.title} />
                <meta itemProp="description" content={stream.description} />
                <meta itemProp="url" content={cardUrl} />
                <meta itemProp="thumbnailUrl" content={cardThumbnailUrl} />

                {/* Live Snapshot Thumbnail (display only) */}
                <div className="relative w-full aspect-video bg-[#1E1E1B] overflow-hidden">
                  <LiveStreamSnapshotThumbnail
                    stream={stream}
                    intervalMs={15_000}
                    onRegisterCapture={handleRegisterCapture}
                  />

                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent z-20"
                  />

                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3.5 py-2.5 flex items-end justify-between gap-2">
                    <span className="text-[11px] font-medium text-white/90 tracking-wide">
                      {stream.resolution}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                        isOffline ? 'text-white/60' : 'text-white'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isOffline
                            ? 'bg-white/40'
                            : viewerCount > 0
                              ? 'bg-red-500 animate-pulse'
                              : 'bg-white/70'
                        }`}
                      />
                      <span>{isOffline ? 'Offline' : 'Live'}</span>
                    </span>
                  </div>
                </div>

                {/* Card Body */}
                <div className="flex-1 p-4 sm:p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-base sm:text-lg font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF] leading-snug text-balance">
                      {stream.title}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#6B6B66] dark:text-[#A3A39D] tabular-nums">
                      {isOffline ? (
                        <span className="inline-flex items-center gap-1.5">
                          <WifiOff className="w-3.5 h-3.5 shrink-0" />
                          <span>Stream offline</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              viewerCount > 0
                                ? 'bg-red-500 animate-pulse'
                                : 'bg-[#A3A39D] dark:bg-[#5A5A54]'
                            }`}
                          />
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                          <span>{viewerCount.toLocaleString()} watching</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="pt-3 border-t border-[#E4E4DF]/80 dark:border-[#2C2C28]/80 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={isOffline}
                      onClick={() => {
                        if (!isOffline) {
                          onSelectStream(stream);
                        }
                      }}
                      className={
                        isOffline
                          ? 'inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-[#E4E4DF] dark:bg-[#2C2C28] text-[#6B6B66] dark:text-[#A3A39D] text-xs font-semibold whitespace-nowrap shrink-0 cursor-not-allowed pointer-events-none'
                          : 'inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614] text-xs font-semibold hover:bg-[#2C2C28] dark:hover:bg-[#E4E4DF] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]'
                      }
                    >
                      {isOffline ? (
                        <>
                          <WifiOff className="w-3.5 h-3.5 shrink-0" />
                          <span>Stream Offline</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                          <span>Watch Now</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isOffline || shareState === 'loading'}
                      onClick={() => void handleShareCard(stream)}
                      aria-label={
                        isOffline
                          ? `${stream.title} is offline`
                          : shareState === 'copied'
                            ? `Link copied for ${stream.title}`
                            : `Share ${stream.title}`
                      }
                      title={
                        isOffline
                          ? 'Stream is offline'
                          : shareState === 'copied'
                            ? 'Link copied!'
                            : shareState === 'error'
                              ? 'Failed to copy link'
                              : 'Share live stream link'
                      }
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[36px] px-1 bg-transparent border-0 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
                        isOffline
                          ? 'text-[#64645E] dark:text-[#A3A39B] opacity-40 cursor-not-allowed pointer-events-none'
                          : shareState === 'copied'
                            ? 'cursor-pointer disabled:opacity-60 text-emerald-600 dark:text-emerald-400'
                            : shareState === 'error'
                              ? 'cursor-pointer disabled:opacity-60 text-amber-600 dark:text-amber-400'
                              : 'cursor-pointer disabled:opacity-60 text-[#64645E] dark:text-[#A3A39B] hover:text-[#161614] dark:hover:text-[#F3F3EF]'
                      }`}
                    >
                      {shareState === 'loading' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>Sharing...</span>
                        </>
                      ) : shareState === 'copied' ? (
                        <>
                          <Check className="w-4 h-4 shrink-0" />
                          <span>Copied</span>
                        </>
                      ) : shareState === 'error' ? (
                        <>
                          <Forward className="w-4 h-4 shrink-0" />
                          <span>Failed</span>
                        </>
                      ) : (
                        <>
                          <Forward className="w-4 h-4 shrink-0" />
                          <span>Share</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
