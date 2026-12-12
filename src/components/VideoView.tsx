import { Check, ChevronDown, Eye, Forward, Loader2, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchVideoViewCounts,
  getCachedVideoViewCounts,
  subscribeToVideoViewCounts,
} from '../services/viewerStats';
import { VideoItem } from '../types/media';
import { getSavedPlaybackTime } from '../utils/playbackProgress';
import { formatIsoDuration, resolveSocialShareImageUrl } from '../utils/seoMetadata';
import { copyTextToClipboard, createAuthenticatedShareUrl } from '../utils/shareLink';
import { MediaImage } from './MediaImage';

interface VideoViewProps {
  videos: VideoItem[];
  onSelectVideo: (video: VideoItem) => void;
}

function getCleanEpisodeTitle(rawTitle: string): string {
  const [primary] = rawTitle.split(' · ');
  return (primary || rawTitle).trim();
}

const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';
const MOBILE_PAGE_SIZE = 6;
const DESKTOP_PAGE_SIZE = 9;

export function VideoView({ videos, onSelectVideo }: VideoViewProps) {
  const orderedVideos = videos;
  const videoIdsKey = useMemo(() => videos.map((v) => v.id).join('|'), [videos]);
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
  });
  const [visibleCount, setVisibleCount] = useState<number>(() =>
    isDesktop ? DESKTOP_PAGE_SIZE : MOBILE_PAGE_SIZE
  );
  const [viewCounts, setViewCounts] = useState<Record<string, number>>(() =>
    getCachedVideoViewCounts(videos.map((v) => v.id))
  );
  const [shareStates, setShareStates] = useState<Record<string, 'idle' | 'loading' | 'copied' | 'error'>>({});
  const shareTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);

    const syncViewportBatch = (matches: boolean) => {
      setIsDesktop(matches);
      setVisibleCount((prev) => {
        const nextInitial = matches ? DESKTOP_PAGE_SIZE : MOBILE_PAGE_SIZE;
        const prevInitial = matches ? MOBILE_PAGE_SIZE : DESKTOP_PAGE_SIZE;
        return prev <= prevInitial ? nextInitial : prev;
      });
    };

    syncViewportBatch(mediaQuery.matches);
    const handleMediaChange = (event: MediaQueryListEvent) => {
      syncViewportBatch(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
      return () => mediaQuery.removeEventListener('change', handleMediaChange);
    }
    mediaQuery.addListener(handleMediaChange);
    return () => mediaQuery.removeListener(handleMediaChange);
  }, []);

  const pageSize = isDesktop ? DESKTOP_PAGE_SIZE : MOBILE_PAGE_SIZE;
  const visibleVideos = useMemo(
    () => orderedVideos.slice(0, visibleCount),
    [orderedVideos, visibleCount]
  );
  const hasMoreVideos = visibleCount < orderedVideos.length;

  const handleLoadMore = () => {
    setVisibleCount((prev) => Math.min(orderedVideos.length, prev + pageSize));
  };

  useEffect(() => {
    const timers = shareTimersRef.current;
    return () => {
      for (const timerId of Object.values(timers)) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  const handleShareCard = async (video: VideoItem) => {
    if (shareStates[video.id] === 'loading') return;

    setShareStates((prev) => ({ ...prev, [video.id]: 'loading' }));
    try {
      const shareUrl = await createAuthenticatedShareUrl(video);
      const copied = await copyTextToClipboard(shareUrl);
      setShareStates((prev) => ({ ...prev, [video.id]: copied ? 'copied' : 'error' }));
    } catch {
      setShareStates((prev) => ({ ...prev, [video.id]: 'error' }));
    }

    if (shareTimersRef.current[video.id]) {
      window.clearTimeout(shareTimersRef.current[video.id]);
    }
    shareTimersRef.current[video.id] = window.setTimeout(() => {
      setShareStates((prev) => ({ ...prev, [video.id]: 'idle' }));
      delete shareTimersRef.current[video.id];
    }, 2200);
  };

  useEffect(() => {
    let cancelled = false;
    const ids = videoIdsKey ? videoIdsKey.split('|') : [];

    void fetchVideoViewCounts(ids).then((counts) => {
      if (!cancelled) {
        setViewCounts(counts);
      }
    });

    const unsubscribe = subscribeToVideoViewCounts((videoId, views) => {
      if (!cancelled) {
        setViewCounts((prev) => ({
          ...prev,
          [videoId]: views,
        }));
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [videoIdsKey]);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-5 sm:space-y-7 lg:space-y-8">
      {/* Header */}
      <section className="flex items-baseline justify-between gap-4 border-b border-[#E4E4DF] dark:border-[#2C2C28] pb-3 sm:pb-4">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF]">
          Videos
        </h1>
        <span className="text-xs sm:text-sm font-medium text-[#6B6B66] dark:text-[#A3A39D] tabular-nums">
          {orderedVideos.length} {orderedVideos.length === 1 ? 'episode' : 'episodes'}
        </span>
      </section>

      {/* Video Grid: 2 columns on mobile & tablet, 3 on desktop */}
      {orderedVideos.length === 0 ? (
        <div className="bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-xl p-8 sm:p-10 text-center">
          <p className="text-sm font-medium text-[#161614] dark:text-[#F3F3EF]">
            No videos available yet.
          </p>
        </div>
      ) : (
        <div className="space-y-6 sm:space-y-8">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5 lg:gap-6">
            {visibleVideos.map((video) => {
            const viewerCount = viewCounts[video.id] ?? 0;
            const shareState = shareStates[video.id] ?? 'idle';
            const displayTitle = getCleanEpisodeTitle(video.title);
            const savedSeconds = getSavedPlaybackTime(video.id);
            const progressPercent =
              savedSeconds > 0 && video.durationSeconds > 0
                ? Math.min(100, Math.max(3, Math.round((savedSeconds / video.durationSeconds) * 100)))
                : 0;
            const ogThumbnailUrl = resolveSocialShareImageUrl(video.thumbnailSrc, currentOrigin);
            const isoDuration = formatIsoDuration(video.durationSeconds);
            const cardUrl = currentOrigin
              ? `${currentOrigin}/?page=video&id=${encodeURIComponent(video.id)}`
              : `/?page=video&id=${encodeURIComponent(video.id)}`;

            return (
              <article
                key={video.id}
                itemScope
                itemType="https://schema.org/VideoObject"
                className="flex flex-col bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-2xl overflow-hidden transition-colors duration-150"
              >
                <meta itemProp="name" content={video.title} />
                <meta itemProp="description" content={video.description} />
                <meta itemProp="thumbnailUrl" content={ogThumbnailUrl} />
                <meta itemProp="url" content={cardUrl} />
                {isoDuration && <meta itemProp="duration" content={isoDuration} />}

                {/* Media Thumbnail (display only) */}
                <div className="relative block w-full aspect-video bg-[#1E1E1B] overflow-hidden">
                  <MediaImage
                    src={video.thumbnailSrc}
                    alt={video.title}
                    className="w-full h-full object-cover"
                  />

                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent"
                  />

                  {/* Bottom-left metadata & bottom-right duration */}
                  <div className="absolute inset-x-0 bottom-0 px-2.5 sm:px-3.5 py-1.5 sm:py-2.5 flex items-end justify-between gap-2">
                    <span className="text-[10px] sm:text-[11px] font-medium text-white/90 tracking-wide">
                      {video.resolution}
                    </span>
                    <span className="text-[10px] sm:text-[11px] font-semibold text-white tabular-nums">
                      {video.durationLabel}
                    </span>
                  </div>

                  {progressPercent > 0 && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[3px] bg-white/25"
                    >
                      <div
                        className="h-full bg-[#1D4ED8] dark:bg-[#60A5FA]"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* Card Body */}
                <div className="flex-1 p-3 sm:p-4 lg:p-5 flex flex-col justify-between gap-3 sm:gap-4">
                  <div className="space-y-1 sm:space-y-1.5">
                    <h2 className="font-display text-xs sm:text-base lg:text-lg font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF] leading-snug text-balance">
                      {displayTitle}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-1.5 sm:gap-x-2 gap-y-0.5 text-[11px] sm:text-xs font-medium text-[#6B6B66] dark:text-[#A3A39D] tabular-nums">
                      <span>{video.publishedAt}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Eye className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                        <span>
                          {viewerCount.toLocaleString()}{' '}
                          {viewerCount === 1 ? 'viewer' : 'viewers'}
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="pt-2.5 sm:pt-3 border-t border-[#E4E4DF]/80 dark:border-[#2C2C28]/80 flex items-center justify-between gap-2 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectVideo(video)}
                      className="inline-flex items-center justify-center gap-1.5 sm:gap-2 h-8 sm:h-9 px-2.5 sm:px-4 rounded-lg bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614] text-[11px] sm:text-xs font-semibold hover:bg-[#2C2C28] dark:hover:bg-[#E4E4DF] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                    >
                      <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current shrink-0" />
                      <span>{savedSeconds > 0 ? 'Resume' : 'Watch Now'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={shareState === 'loading'}
                      onClick={() => void handleShareCard(video)}
                      aria-label={
                        shareState === 'copied'
                          ? `Link copied for ${displayTitle}`
                          : `Share ${displayTitle}`
                      }
                      title={
                        shareState === 'copied'
                          ? 'Link copied!'
                          : shareState === 'error'
                            ? 'Failed to copy link'
                            : 'Share video link'
                      }
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[32px] sm:min-h-[36px] px-1 bg-transparent border-0 text-[11px] sm:text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
                        shareState === 'copied'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : shareState === 'error'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-[#64645E] dark:text-[#A3A39B] hover:text-[#161614] dark:hover:text-[#F3F3EF]'
                      }`}
                    >
                      {shareState === 'loading' ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin shrink-0" />
                          <span className="hidden sm:inline">Sharing...</span>
                        </>
                      ) : shareState === 'copied' ? (
                        <>
                          <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                          <span className="hidden sm:inline">Copied</span>
                        </>
                      ) : shareState === 'error' ? (
                        <>
                          <Forward className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                          <span className="hidden sm:inline">Failed</span>
                        </>
                      ) : (
                        <>
                          <Forward className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                          <span className="hidden sm:inline">Share</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
          </div>

          {hasMoreVideos && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={handleLoadMore}
                className="inline-flex items-center justify-center gap-2 h-10 px-6 rounded-lg border border-[#E4E4DF] dark:border-[#2C2C28] bg-white dark:bg-[#1A1A18] text-xs sm:text-sm font-semibold text-[#161614] dark:text-[#F3F3EF] hover:border-[#161614] dark:hover:border-[#52524D] hover:bg-[#F7F7F5] dark:hover:bg-[#242421] transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <span>Load More</span>
                <ChevronDown className="w-4 h-4 shrink-0" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
