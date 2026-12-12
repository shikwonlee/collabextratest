import {
  ChevronLeft,
  ChevronRight,
  Film,
  LocateFixed,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  TouchEvent as ReactTouchEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { VideoItem } from '../types/media';
import {
  buildStorylineSegments,
  findActiveStorylineIndex,
  formatStorylineTime,
  getCachedMuxStoryboard,
  LoadedStoryboard,
  loadMuxStoryboard,
  StoryboardCue,
  StoryboardSheetDimensions,
  StorylineSegment,
} from '../utils/storyline';
import { extractMuxPlaybackId } from '../utils/timelineThumbnails';

interface PlaybackStorylineProps {
  video: VideoItem;
  currentTimeSeconds: number;
  durationSeconds: number;
  isOpen: boolean;
  isControlsVisible: boolean;
  onClose: () => void;
  onSeekToSeconds: (seconds: number) => void;
  onInteractionChange?: (interacting: boolean) => void;
}

type StoryboardLoadStatus = 'loading' | 'ready' | 'fallback';

function SpriteFrame({
  cue,
  dims,
}: {
  cue: StoryboardCue;
  dims: StoryboardSheetDimensions;
}) {
  const denomX = Math.max(1, dims.width - cue.w);
  const denomY = Math.max(1, dims.height - cue.h);
  const posX = dims.width > cue.w ? (cue.x / denomX) * 100 : 0;
  const posY = dims.height > cue.h ? (cue.y / denomY) * 100 : 0;
  const sizeX = (dims.width / cue.w) * 100;
  const sizeY = (dims.height / cue.h) * 100;

  return (
    <div
      aria-hidden="true"
      className="w-full h-full bg-no-repeat transition-transform duration-150"
      style={{
        backgroundImage: `url("${cue.spriteUrl}")`,
        backgroundSize: `${sizeX}% ${sizeY}%`,
        backgroundPosition: `${posX}% ${posY}%`,
      }}
    />
  );
}

function FallbackFrame({
  primaryUrl,
  posterUrl,
  label,
}: {
  primaryUrl: string;
  posterUrl: string;
  label: string;
}) {
  const [src, setSrc] = useState(primaryUrl || posterUrl);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(!primaryUrl && !posterUrl);

  useEffect(() => {
    const next = primaryUrl || posterUrl;
    setSrc(next);
    setLoaded(false);
    setFailed(!next);
  }, [primaryUrl, posterUrl]);

  if (failed || !src) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#262622] via-[#1C1C19] to-[#141412] flex items-center justify-center px-2">
        <span className="text-[10px] font-medium text-white/55 truncate">{label}</span>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-[#1C1C1A]">
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#1E1E1B] via-[#2A2A25] to-[#1E1E1B] animate-pulse"
        />
      )}
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (posterUrl && src !== posterUrl) {
            setSrc(posterUrl);
          } else {
            setFailed(true);
          }
        }}
        className={`w-full h-full object-cover transition-opacity duration-200 ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}

export function PlaybackStoryline({
  video,
  currentTimeSeconds,
  durationSeconds,
  isOpen,
  isControlsVisible,
  onClose,
  onSeekToSeconds,
  onInteractionChange,
}: PlaybackStorylineProps) {
  const playbackId = useMemo(
    () => extractMuxPlaybackId(video.videoUrl, video.thumbnailSrc),
    [video.thumbnailSrc, video.videoUrl]
  );

  const [storyboard, setStoryboard] = useState<LoadedStoryboard | null>(() =>
    playbackId ? getCachedMuxStoryboard(playbackId) : null
  );
  const [loadStatus, setLoadStatus] = useState<StoryboardLoadStatus>(() => {
    if (!playbackId) return 'fallback';
    return getCachedMuxStoryboard(playbackId) ? 'ready' : 'loading';
  });
  const [vttHadError, setVttHadError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [hoveredPart, setHoveredPart] = useState<{
    partId: string;
    cue: StoryboardCue | null;
    timeSec: number;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const activeCardRef = useRef<HTMLButtonElement | null>(null);
  const lastUserScrollAtRef = useRef<number>(0);
  const wasOpenRef = useRef<boolean>(false);
  const lastAutoScrolledPartRef = useRef<number>(-1);

  const effectiveDuration = useMemo(() => {
    if (durationSeconds > 0) return durationSeconds;
    return video.durationSeconds || 0;
  }, [durationSeconds, video.durationSeconds]);

  useEffect(() => {
    if (!playbackId) {
      setStoryboard(null);
      setLoadStatus('fallback');
      setVttHadError(false);
      return;
    }

    const cached = getCachedMuxStoryboard(playbackId);
    if (cached && reloadNonce === 0) {
      setStoryboard(cached);
      setLoadStatus('ready');
      setVttHadError(false);
      return;
    }

    const controller = new AbortController();
    setLoadStatus('loading');
    setVttHadError(false);

    void loadMuxStoryboard(playbackId, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setStoryboard(loaded);
        setLoadStatus('ready');
        setVttHadError(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setStoryboard(null);
        setLoadStatus('fallback');
        setVttHadError(true);
      });

    return () => {
      controller.abort();
    };
  }, [playbackId, reloadNonce]);

  const segments = useMemo(
    () => buildStorylineSegments(video, effectiveDuration, playbackId, storyboard),
    [effectiveDuration, playbackId, storyboard, video]
  );

  const activeIndex = useMemo(
    () => findActiveStorylineIndex(segments, currentTimeSeconds),
    [currentTimeSeconds, segments]
  );

  const scrollActiveIntoView = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const container = scrollContainerRef.current;
    const card = activeCardRef.current;
    if (!container || !card) return;
    const targetLeft =
      card.offsetLeft - container.clientWidth / 2 + card.clientWidth / 2;
    container.scrollTo({
      left: Math.max(0, targetLeft),
      behavior,
    });
  }, []);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      onInteractionChange?.(false);
      return;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;

    if (justOpened) {
      lastAutoScrolledPartRef.current = activeIndex;
      const raf = window.requestAnimationFrame(() => {
        scrollActiveIntoView('auto');
      });
      return () => window.cancelAnimationFrame(raf);
    }

    if (
      activeIndex >= 0 &&
      activeIndex !== lastAutoScrolledPartRef.current &&
      Date.now() - lastUserScrollAtRef.current > 4500
    ) {
      lastAutoScrolledPartRef.current = activeIndex;
      scrollActiveIntoView('smooth');
    }
  }, [activeIndex, isOpen, onInteractionChange, scrollActiveIntoView]);

  const scrollByStep = useCallback((direction: -1 | 1) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    lastUserScrollAtRef.current = Date.now();
    const delta = Math.max(220, Math.round(container.clientWidth * 0.65)) * direction;
    container.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  const stopBubble = useCallback(
    (
      e:
        | ReactMouseEvent<HTMLElement>
        | ReactPointerEvent<HTMLElement>
        | ReactTouchEvent<HTMLElement>
    ) => {
      e.stopPropagation();
    },
    []
  );

  const handleWheelScroll = useCallback((e: ReactWheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const container = scrollContainerRef.current;
    if (!container) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
      lastUserScrollAtRef.current = Date.now();
      container.scrollLeft += e.deltaY;
    }
  }, []);

  const handlePartPointerMove = useCallback(
    (segment: StorylineSegment, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.pointerType !== 'mouse' || loadStatus !== 'ready' || !storyboard) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;

      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const span = Math.max(1, segment.endSeconds - segment.startSeconds);
      const hoverTime = Math.min(
        segment.endSeconds - 1,
        Math.round(segment.startSeconds + ratio * span)
      );

      let matchedCue = segment.primaryCue;
      if (segment.cues.length > 0) {
        const idx = Math.min(
          segment.cues.length - 1,
          Math.floor(ratio * segment.cues.length)
        );
        matchedCue = segment.cues[idx] ?? segment.primaryCue;
      }

      setHoveredPart((prev) => {
        if (
          prev &&
          prev.partId === segment.id &&
          prev.cue === matchedCue &&
          Math.abs(prev.timeSec - hoverTime) < 2
        ) {
          return prev;
        }
        return {
          partId: segment.id,
          cue: matchedCue,
          timeSec: hoverTime,
        };
      });
    },
    [loadStatus, storyboard]
  );

  if (!isOpen || segments.length === 0) {
    return null;
  }

  const activeSegment = activeIndex >= 0 ? segments[activeIndex] : segments[0];
  const canGoPrev = activeIndex > 0;
  const canGoNext = activeIndex >= 0 && activeIndex < segments.length - 1;
  const isPanelVisible = isOpen && (isControlsVisible || true);
  const tabIndex = isPanelVisible ? 0 : -1;

  return (
    <section
      aria-label="Episode storyline parts"
      data-player-controls="true"
      onClick={stopBubble}
      onDoubleClick={stopBubble}
      onMouseDown={stopBubble}
      onMouseUp={stopBubble}
      onPointerDown={(e) => {
        stopBubble(e);
        onInteractionChange?.(true);
      }}
      onPointerUp={stopBubble}
      onTouchStart={(e) => {
        stopBubble(e);
        onInteractionChange?.(true);
      }}
      onTouchMove={(e) => {
        stopBubble(e);
        onInteractionChange?.(true);
      }}
      onTouchEnd={stopBubble}
      onMouseEnter={() => onInteractionChange?.(true)}
      onMouseLeave={() => {
        setHoveredPart(null);
        onInteractionChange?.(false);
      }}
      style={{
        position: 'absolute',
        left: 'clamp(10px, 2vw, 18px)',
        right: 'clamp(10px, 2vw, 18px)',
        bottom: 'clamp(62px, 10.5vh, 74px)',
        zIndex: 99998,
        pointerEvents: 'auto',
      }}
      className="rounded-xl bg-[#11110F]/92 border border-white/12 text-white backdrop-blur-md shadow-2xl opacity-100 transition-opacity duration-200 select-none"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 px-2.5 sm:px-3.5 pt-2 pb-1.5 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white/80 shrink-0" />
          <span className="font-display text-xs sm:text-sm font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            Storyline
          </span>
          <span className="text-white/35 hidden xs:inline" aria-hidden="true">
            ·
          </span>
          <span className="text-[11px] sm:text-xs text-white/75 tabular-nums truncate">
            {activeSegment.title} of {segments.length}
            <span className="hidden sm:inline text-white/55">
              {' '}
              · {formatStorylineTime(currentTimeSeconds)} / {formatStorylineTime(effectiveDuration)}
            </span>
          </span>
          {loadStatus === 'loading' && (
            <span className="hidden md:inline text-[11px] text-white/50 whitespace-nowrap">
              · Loading frames…
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {vttHadError && playbackId && (
            <button
              type="button"
              tabIndex={tabIndex}
              onClick={() => setReloadNonce((n) => n + 1)}
              aria-label="Reload storyline frames"
              title="Reload storyline frames"
              className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-amber-300 hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              <span className="hidden sm:inline">Reload frames</span>
            </button>
          )}

          <button
            type="button"
            tabIndex={tabIndex}
            disabled={!canGoPrev}
            onClick={() => {
              if (canGoPrev) {
                onSeekToSeconds(segments[activeIndex - 1].startSeconds);
              }
            }}
            aria-label="Previous part"
            title="Previous part"
            className="hidden sm:inline-flex items-center justify-center h-7 px-2 rounded-md text-[11px] font-medium text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer whitespace-nowrap"
          >
            Prev
          </button>

          <button
            type="button"
            tabIndex={tabIndex}
            disabled={!canGoNext}
            onClick={() => {
              if (canGoNext) {
                onSeekToSeconds(segments[activeIndex + 1].startSeconds);
              }
            }}
            aria-label="Next part"
            title="Next part"
            className="hidden sm:inline-flex items-center justify-center h-7 px-2 rounded-md text-[11px] font-medium text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer whitespace-nowrap"
          >
            Next
          </button>

          <button
            type="button"
            tabIndex={tabIndex}
            onClick={() => {
              lastUserScrollAtRef.current = 0;
              scrollActiveIntoView('smooth');
            }}
            aria-label="Scroll to current part"
            title="Jump list to current part"
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
          >
            <LocateFixed className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Current</span>
          </button>

          <button
            type="button"
            tabIndex={tabIndex}
            onClick={onClose}
            aria-label="Hide storyline"
            title="Hide storyline"
            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-white/70 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Horizontal Storyline Strip */}
      <div className="relative px-2 sm:px-3 py-2">
        {/* Desktop Left Scroll Button */}
        <button
          type="button"
          tabIndex={tabIndex}
          onClick={() => scrollByStep(-1)}
          aria-label="Scroll storyline left"
          className="hidden sm:flex items-center justify-center absolute left-1.5 top-1/2 -translate-y-1/2 z-10 w-7 h-12 rounded-lg bg-black/75 hover:bg-black border border-white/15 text-white shadow-lg transition cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {/* Scrollable Part Cards */}
        <div
          ref={scrollContainerRef}
          onScroll={() => {
            lastUserScrollAtRef.current = Date.now();
          }}
          onWheel={handleWheelScroll}
          className="flex items-stretch gap-2 sm:gap-2.5 overflow-x-auto sm:px-7 py-0.5 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {loadStatus === 'loading'
            ? segments.map((segment) => (
                <div
                  key={segment.id}
                  className="shrink-0 w-24 sm:w-32 md:w-36 rounded-lg overflow-hidden border border-white/10 bg-[#1B1B18]"
                >
                  <div className="aspect-video w-full bg-gradient-to-r from-[#1F1F1B] via-[#2B2B25] to-[#1F1F1B] animate-pulse" />
                  <div className="px-2 py-1 flex items-center justify-between gap-1 text-[10px] sm:text-[11px] tabular-nums">
                    <span className="font-semibold text-white/75 truncate">{segment.title}</span>
                    <span className="text-white/45 shrink-0">
                      {formatStorylineTime(segment.startSeconds)}
                    </span>
                  </div>
                </div>
              ))
            : segments.map((segment, idx) => {
                const isActive = idx === activeIndex;
                const isHovered = hoveredPart?.partId === segment.id;
                const activeCue =
                  isHovered && hoveredPart?.cue ? hoveredPart.cue : segment.primaryCue;
                const sheetDims =
                  activeCue && storyboard ? storyboard.sheets[activeCue.spriteUrl] : undefined;

                const segDuration = Math.max(1, segment.endSeconds - segment.startSeconds);
                const partProgressPct = isActive
                  ? Math.min(
                      100,
                      Math.max(0, ((currentTimeSeconds - segment.startSeconds) / segDuration) * 100)
                    )
                  : 0;

                const targetSeekSec =
                  isHovered && hoveredPart ? hoveredPart.timeSec : segment.startSeconds;

                return (
                  <button
                    key={segment.id}
                    ref={isActive ? activeCardRef : undefined}
                    type="button"
                    tabIndex={tabIndex}
                    onPointerMove={(e) => handlePartPointerMove(segment, e)}
                    onPointerLeave={() => {
                      setHoveredPart((prev) => (prev?.partId === segment.id ? null : prev));
                    }}
                    onClick={() => onSeekToSeconds(targetSeekSec)}
                    aria-label={`${segment.title}, ${formatStorylineTime(segment.startSeconds)} to ${formatStorylineTime(segment.endSeconds)}`}
                    aria-current={isActive ? 'true' : undefined}
                    className={`group shrink-0 w-24 sm:w-32 md:w-36 text-left rounded-lg overflow-hidden border transition-[border-color,background-color,transform] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                      isActive
                        ? 'border-white bg-white/12 ring-1 ring-white/80'
                        : 'border-white/12 bg-[#1B1B18] hover:border-white/45 hover:bg-[#242420]'
                    }`}
                  >
                    {/* Thumbnail Viewport */}
                    <div className="relative aspect-video w-full overflow-hidden bg-[#171714]">
                      {loadStatus === 'ready' && activeCue && sheetDims ? (
                        <SpriteFrame cue={activeCue} dims={sheetDims} />
                      ) : (
                        <FallbackFrame
                          primaryUrl={segment.fallbackThumbUrl}
                          posterUrl={video.thumbnailSrc}
                          label={segment.title}
                        />
                      )}

                      {/* Contrast Scrim */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20"
                      />

                      {/* Timestamp Overlay */}
                      <div className="pointer-events-none absolute inset-x-1.5 bottom-1 flex items-center justify-between gap-1 text-[10px] font-semibold tabular-nums text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
                        <span>
                          {formatStorylineTime(
                            isHovered && hoveredPart ? hoveredPart.timeSec : segment.startSeconds
                          )}
                        </span>
                        {isActive && !isHovered && (
                          <span className="text-[#93C5FD] font-semibold">Playing</span>
                        )}
                      </div>

                      {/* Part Progress Bar */}
                      {isActive && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/25"
                        >
                          <div
                            className="h-full bg-[#60A5FA]"
                            style={{ width: `${partProgressPct}%` }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Part Footer Label */}
                    <div className="px-2 py-1 flex items-center justify-between gap-1 text-[10px] sm:text-[11px] leading-tight">
                      <span
                        className={`font-semibold truncate ${
                          isActive ? 'text-white' : 'text-white/85 group-hover:text-white'
                        }`}
                      >
                        {segment.title}
                      </span>
                      <span className="hidden sm:inline text-[10px] text-white/50 tabular-nums shrink-0">
                        {Math.max(1, Math.round(segDuration / 60))}m
                      </span>
                    </div>
                  </button>
                );
              })}
        </div>

        {/* Desktop Right Scroll Button */}
        <button
          type="button"
          tabIndex={tabIndex}
          onClick={() => scrollByStep(1)}
          aria-label="Scroll storyline right"
          className="hidden sm:flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 z-10 w-7 h-12 rounded-lg bg-black/75 hover:bg-black border border-white/15 text-white shadow-lg transition cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </section>
  );
}
