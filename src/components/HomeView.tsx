import { ArrowRight, Eye, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { subscribeLiveViewerCounts } from '../services/viewerStats';
import { AppView, HomeSlide, ImageItem, VideoItem } from '../types/media';
import { getSavedPlaybackTime } from '../utils/playbackProgress';
import { LiveStreamSnapshotThumbnail } from './LiveStreamSnapshotThumbnail';
import { MediaImage } from './MediaImage';

interface HomeViewProps {
  slides: HomeSlide[];
  videos: VideoItem[];
  liveStreams: VideoItem[];
  images: ImageItem[];
  onNavigate: (view: AppView) => void;
  onSelectVideo: (video: VideoItem) => void;
  onSelectStream: (stream: VideoItem) => void;
}

interface InfoCardItem {
  id: string;
  title: string;
  summary: string;
  eyebrow: string;
  body: string[];
  icon: 'about' | 'video' | 'live';
}

function getCleanEpisodeTitle(rawTitle: string): string {
  const [primary] = rawTitle.split(' · ');
  return (primary || rawTitle).trim();
}

function formatClockPosition(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

type ManilaWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const WEEKDAY_MAP: Record<string, ManilaWeekday> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const WEEKDAY_LABELS: Record<ManilaWeekday, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

interface PrimetimeSlot {
  startMinutes: number;
  endMinutes: number;
  startLabel: string;
  windowLabel: string;
}

function getPrimetimeSlotForWeekday(day: ManilaWeekday): PrimetimeSlot {
  if (day === 6) {
    // Saturday: 6:15 PM – 7:15 PM PHT
    return {
      startMinutes: 18 * 60 + 15,
      endMinutes: 19 * 60 + 15,
      startLabel: '6:15 PM',
      windowLabel: '6:15 PM – 7:15 PM',
    };
  }
  if (day === 0) {
    // Sunday: 4:44 PM – 5:55 PM PHT
    return {
      startMinutes: 16 * 60 + 44,
      endMinutes: 17 * 60 + 55,
      startLabel: '4:44 PM',
      windowLabel: '4:44 PM – 5:55 PM',
    };
  }
  // Monday – Friday: 9:35 PM – 10:20 PM PHT
  return {
    startMinutes: 21 * 60 + 35,
    endMinutes: 22 * 60 + 20,
    startLabel: '9:35 PM',
    windowLabel: '9:35 PM – 10:20 PM',
  };
}

function getManilaClockParts(date: Date = new Date()): {
  day: ManilaWeekday;
  totalMinutes: number;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);

    const weekdayStr = parts.find((part) => part.type === 'weekday')?.value;
    const hourStr = parts.find((part) => part.type === 'hour')?.value;
    const minuteStr = parts.find((part) => part.type === 'minute')?.value;

    const day = weekdayStr ? WEEKDAY_MAP[weekdayStr] : undefined;
    const hour = hourStr !== undefined ? Number.parseInt(hourStr, 10) : Number.NaN;
    const minute = minuteStr !== undefined ? Number.parseInt(minuteStr, 10) : Number.NaN;

    if (day !== undefined && Number.isFinite(hour) && Number.isFinite(minute)) {
      return {
        day,
        totalMinutes: hour * 60 + minute,
      };
    }
  } catch {
    // Fallback to local clock if Intl timeZone is unavailable
  }

  return {
    day: date.getDay() as ManilaWeekday,
    totalMinutes: date.getHours() * 60 + date.getMinutes(),
  };
}

interface PrimetimeScheduleState {
  isPrimetime: boolean;
  windowLabel: string;
  nextPrimetimeHint: string;
}

function getPrimetimeScheduleState(date: Date = new Date()): PrimetimeScheduleState {
  const { day, totalMinutes } = getManilaClockParts(date);
  const todaySlot = getPrimetimeSlotForWeekday(day);
  const isPrimetime =
    totalMinutes >= todaySlot.startMinutes && totalMinutes < todaySlot.endMinutes;

  if (totalMinutes < todaySlot.startMinutes) {
    return {
      isPrimetime,
      windowLabel: todaySlot.windowLabel,
      nextPrimetimeHint: `switches to PRIME TIME at ${todaySlot.startLabel}`,
    };
  }

  const tomorrowDay = ((day + 1) % 7) as ManilaWeekday;
  const tomorrowSlot = getPrimetimeSlotForWeekday(tomorrowDay);
  const nextPrimetimeHint =
    tomorrowSlot.startLabel === todaySlot.startLabel
      ? `returns to PRIME TIME at ${tomorrowSlot.startLabel}`
      : `next PRIME TIME: ${WEEKDAY_LABELS[tomorrowDay]} at ${tomorrowSlot.startLabel}`;

  return {
    isPrimetime,
    windowLabel: todaySlot.windowLabel,
    nextPrimetimeHint,
  };
}

function InfoBadgeIcon({ type }: { type: InfoCardItem['icon'] }) {
  if (type === 'video') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
        <path d="M4.5 4.5a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h8.25a3 3 0 0 0 3-3v-9a3 3 0 0 0-3-3H4.5ZM19.94 18.75l-2.69-2.69V7.94l2.69-2.69c.944-.945 2.56-.276 2.56 1.06v11.38c0 1.336-1.616 2.005-2.56 1.06Z" />
      </svg>
    );
  }

  if (type === 'live') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
        <path d="M5.636 4.575a.75.75 0 0 1 0 1.06 9 9 0 0 0 0 12.729.75.75 0 0 1-1.06 1.06c-4.101-4.1-4.101-10.748 0-14.849a.75.75 0 0 1 1.06 0Zm12.728 0a.75.75 0 0 1 1.06 0c4.101 4.1 4.101 10.75 0 14.85a.75.75 0 1 1-1.06-1.061 9 9 0 0 0 0-12.728.75.75 0 0 1 0-1.06ZM8.818 7.757a.75.75 0 0 1 0 1.061 4.5 4.5 0 0 0 0 6.364.75.75 0 0 1-1.06 1.06 6 6 0 0 1 0-8.485.75.75 0 0 1 1.06 0Zm6.364 0a.75.75 0 0 1 1.06 0 6 6 0 0 1 0 8.485.75.75 0 0 1-1.06-1.06 4.5 4.5 0 0 0 0-6.364.75.75 0 0 1 0-1.06Zm-1.414 4.243a1.768 1.768 0 1 1-3.536 0 1.768 1.768 0 0 1 3.536 0Z" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12Zm8.706-1.442c1.146-.573 2.437.463 2.126 1.706l-.709 2.836.042-.02a.75.75 0 0 1 .67 1.34l-.04.022c-1.147.573-2.438-.463-2.127-1.706l.71-2.836-.042.02a.75.75 0 1 1-.671-1.34l.041-.022ZM12 9a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function SectionHeadingIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className="w-5 h-5 text-[#161614] dark:text-[#F3F3EF]"
      aria-hidden="true"
    >
      <path d="M11.644 1.59a.75.75 0 0 1 .712 0l9.75 5.25a.75.75 0 0 1 0 1.32l-9.75 5.25a.75.75 0 0 1-.712 0l-9.75-5.25a.75.75 0 0 1 0-1.32l9.75-5.25Z" />
      <path d="m3.265 10.602 7.668 4.129a2.25 2.25 0 0 0 2.134 0l7.668-4.13 1.37.739a.75.75 0 0 1 0 1.32l-9.75 5.25a.75.75 0 0 1-.71 0l-9.75-5.25a.75.75 0 0 1 0-1.32l1.37-.738Z" />
      <path d="m10.933 19.231-7.668-4.13-1.37.739a.75.75 0 0 0 0 1.32l9.75 5.25c.221.12.489.12.71 0l9.75-5.25a.75.75 0 0 0 0-1.32l-1.37-.738-7.668 4.13a2.25 2.25 0 0 1-2.134-.001Z" />
    </svg>
  );
}

function CloseSolidIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5" aria-hidden="true">
      <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
    </svg>
  );
}

export function HomeView({
  slides,
  videos,
  liveStreams,
  onNavigate,
  onSelectVideo,
  onSelectStream,
}: HomeViewProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [prevIndex, setPrevIndex] = useState<number | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [selectedInfo, setSelectedInfo] = useState<InfoCardItem | null>(null);

  const [liveCounts, setLiveCounts] = useState<Record<string, number>>({});
  const [primetimeSchedule, setPrimetimeSchedule] = useState<PrimetimeScheduleState>(() =>
    getPrimetimeScheduleState()
  );

  useEffect(() => {
    return subscribeLiveViewerCounts(setLiveCounts);
  }, []);

  useEffect(() => {
    const syncSchedule = () => {
      const next = getPrimetimeScheduleState();
      setPrimetimeSchedule((prev) =>
        prev.isPrimetime === next.isPrimetime &&
        prev.windowLabel === next.windowLabel &&
        prev.nextPrimetimeHint === next.nextPrimetimeHint
          ? prev
          : next
      );
    };
    syncSchedule();
    const timer = window.setInterval(syncSchedule, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const safeIndex = slides.length > 0 ? Math.min(activeIndex, slides.length - 1) : 0;
  const activeSlide = slides[safeIndex];
  const prevSlide = prevIndex !== null && prevIndex !== safeIndex ? slides[prevIndex] : null;

  const continueWatching = useMemo(() => {
    return videos
      .map((video) => ({
        video,
        savedSeconds: getSavedPlaybackTime(video.id),
      }))
      .filter((entry) => entry.savedSeconds > 0);
  }, [videos]);

  const featuredLiveStream = useMemo(() => {
    const targetId = primetimeSchedule.isPrimetime ? 'live-prime-time' : 'live-pbb-extra';
    return (
      liveStreams.find((stream) => stream.id === targetId && !stream.isOffline) ??
      liveStreams.find((stream) => stream.id === 'live-pbb-extra' && !stream.isOffline) ??
      liveStreams.find((stream) => !stream.isOffline) ??
      liveStreams[0]
    );
  }, [liveStreams, primetimeSchedule.isPrimetime]);

  const infoCards: InfoCardItem[] = [
    {
      id: 'about-collab-extra',
      title: 'About CollabEXTRA',
      summary: 'Independent fan-made website for PBB EXTRA VOD content.',
      eyebrow: 'About',
      icon: 'about',
      body: [
        'CollabEXTRA is an independent, fan-made website created to provide viewers with a convenient way to access and watch PBB EXTRA VOD content in one place.',
        'This website is not affiliated with, endorsed by, sponsored by, or officially connected to Pinoy Big Brother (PBB), ABS-CBN, iWant, or any of their subsidiaries or partners.',
        'Our goal is simply to make PBB EXTRA VOD content more accessible to viewers who want to catch up on episodes and moments they may have missed.',
        'CollabEXTRA is an independent fan project. We do not claim ownership of any third-party content featured on this website. All respective rights, trademarks, and content belong to their original owners and copyright holders.',
        'Thank you for visiting CollabEXTRA! We hope to make your PBB EXTRA viewing experience easier and more convenient.',
      ],
    },
    {
      id: 'video-playback-info',
      title: 'Video Playback Information',
      summary: 'Mux video hosting, streaming delivery, and viewer privacy.',
      eyebrow: 'Playback & Hosting',
      icon: 'video',
      body: [
        "CollabEXTRA uses Mux as its video hosting and delivery provider for the VOD content available on this website.",
        "Videos are delivered through Mux's streaming infrastructure to provide a smooth and reliable playback experience across different devices and browsers.",
        'Please note that video playback may require the processing of certain technical information by Mux, such as IP addresses and browser-related data, to deliver and maintain the streaming service.',
        'CollabEXTRA does not intentionally collect or use this information to personally identify viewers or track their individual viewing activities.',
        'Our goal is to provide a convenient and reliable viewing experience while respecting the privacy of our visitors.',
        'Thank you for watching on CollabEXTRA!',
      ],
    },
    {
      id: 'live-stream-info',
      title: 'LIVE Streaming Information',
      summary: 'PlayerJS with built-in HLS.js support and live stream notes.',
      eyebrow: 'Stream',
      icon: 'live',
      body: [
        'The LIVE page on CollabEXTRA uses PlayerJS with built-in HLS.js support to deliver live video streams.',
        'We aim to provide a smooth and reliable live viewing experience across different devices and browsers.',
        'If you experience buffering, stream interruptions, playback errors, loading delays, or sudden disconnections, we sincerely apologize for the inconvenience. These issues may occur due to stream source stability, network conditions, or unexpected technical difficulties.',
        'If the primary stream is not working properly, please try refreshing the page or switching to another available stream, if provided.',
        'We appreciate your patience and understanding as we continue working to improve the LIVE viewing experience.',
        'Thank you for watching with CollabEXTRA!',
      ],
    },
  ];

  const changeSlide = (nextIdx: number) => {
    if (nextIdx === safeIndex || slides.length === 0) return;
    setPrevIndex(safeIndex);
    setActiveIndex(nextIdx);
  };

  useEffect(() => {
    if (isHovered || selectedInfo || slides.length <= 1) {
      return;
    }

    const timer = window.setInterval(() => {
      setPrevIndex(safeIndex);
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 4500);

    return () => window.clearInterval(timer);
  }, [isHovered, selectedInfo, safeIndex, slides.length]);

  useEffect(() => {
    if (!selectedInfo) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedInfo(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [selectedInfo]);

  return (
    <div className="space-y-8 sm:space-y-10 lg:space-y-12">
      {/* 1. Hero Slideshow Banner */}
      <section
        aria-label="Featured slideshow"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className="relative w-full h-[clamp(220px,36vw,580px)] max-h-[70vh] rounded-2xl overflow-hidden bg-[#181816] border border-[#E4E4DF] dark:border-[#2C2C28]"
      >
        {prevSlide && (
          <MediaImage
            src={prevSlide.imageSrc}
            alt=""
            className="absolute inset-0 w-full h-full object-cover"
            eager
          />
        )}

        {activeSlide && (
          <div key={activeSlide.id} className="absolute inset-0 animate-hero-slide">
            <MediaImage
              src={activeSlide.imageSrc}
              alt={activeSlide.title}
              className="w-full h-full object-cover"
              eager
            />
          </div>
        )}

        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent"
        />

        <div className="absolute inset-x-0 bottom-0 z-10 p-4 sm:p-6 lg:p-8 flex flex-col gap-3 sm:gap-4 lg:gap-5">
          {activeSlide && (
            <div key={`title-${activeSlide.id}`} className="max-w-4xl animate-hero-title">
              <h1 className="font-display text-[clamp(1.15rem,2.3vw,2.5rem)] font-bold tracking-tight text-white leading-[1.15] text-balance">
                {activeSlide.title}
              </h1>
            </div>
          )}

          {slides.length > 0 && (
            <div className="flex items-center gap-2 sm:gap-2.5 overflow-x-auto py-1">
              {slides.map((slide, idx) => {
                const isSelected = idx === safeIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => changeSlide(idx)}
                    aria-label={`Show slide ${slide.title}`}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`relative w-14 h-8 sm:w-[76px] sm:h-12 rounded-lg overflow-hidden shrink-0 transition-[opacity,border-color] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                      isSelected
                        ? 'border-2 border-white opacity-100 shadow-[0_2px_10px_rgba(0,0,0,0.45)]'
                        : 'border border-white/40 opacity-75 hover:opacity-100 hover:border-white/75'
                    }`}
                  >
                    <MediaImage
                      src={slide.imageSrc}
                      alt={slide.title}
                      className="w-full h-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 2. Continue Watching (shown when viewer has saved progress) */}
      {continueWatching.length > 0 && (
        <section aria-label="Continue watching">
          <div className="flex items-baseline justify-between gap-4 border-b border-[#E4E4DF] dark:border-[#2C2C28] pb-3 mb-4">
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF]">
              Continue Watching
            </h2>
            <span className="text-xs font-medium text-[#6B6B66] dark:text-[#A3A39D] tabular-nums">
              {continueWatching.length} in progress
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
            {continueWatching.slice(0, 3).map(({ video, savedSeconds }) => {
              const progressPercent =
                video.durationSeconds > 0
                  ? Math.min(
                      100,
                      Math.max(4, Math.round((savedSeconds / video.durationSeconds) * 100))
                    )
                  : 0;
              const remainingSeconds = Math.max(0, video.durationSeconds - savedSeconds);

              return (
                <article
                  key={`resume-${video.id}`}
                  className="flex items-center gap-3.5 p-3 rounded-2xl bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28]"
                >
                  <div className="relative w-28 sm:w-32 aspect-video rounded-xl overflow-hidden bg-[#1E1E1B] shrink-0">
                    <MediaImage
                      src={video.thumbnailSrc}
                      alt={video.title}
                      className="w-full h-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-1 bg-white/25"
                    >
                      <div
                        className="h-full bg-[#1D4ED8] dark:bg-[#60A5FA]"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-bold text-[#161614] dark:text-[#F3F3EF] truncate">
                        {getCleanEpisodeTitle(video.title)}
                      </h3>
                      <p className="text-xs text-[#6B6B66] dark:text-[#A3A39D] tabular-nums mt-0.5">
                        At {formatClockPosition(savedSeconds)}
                        {remainingSeconds > 0 ? ` · ${formatClockPosition(remainingSeconds)} left` : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectVideo(video)}
                      className="self-start inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614] text-xs font-semibold hover:bg-[#2C2C28] dark:hover:bg-[#E4E4DF] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                    >
                      <Play className="w-3 h-3 fill-current shrink-0" />
                      <span>Resume</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Live Channel Spotlight (Mon-Fri 9:35PM-10:20PM, Sat 6:15PM-7:15PM, Sun 4:44PM-5:55PM PHT) */}
      {featuredLiveStream && (
        <section aria-label="Live channel">
          <div className="flex items-baseline justify-between gap-4 border-b border-[#E4E4DF] dark:border-[#2C2C28] pb-3 mb-4 sm:mb-5">
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF]">
              Live Channel
            </h2>

            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              <span>All channels</span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>

          <article className="grid grid-cols-1 md:grid-cols-12 items-stretch bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-2xl overflow-hidden">
            <div className="md:col-span-7 relative w-full aspect-video bg-[#1E1E1B] overflow-hidden">
              <LiveStreamSnapshotThumbnail
                key={featuredLiveStream.id}
                stream={featuredLiveStream}
                intervalMs={15_000}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent z-20"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 py-2.5 flex items-end justify-between gap-2">
                <span className="text-[11px] font-medium text-white/90 tracking-wide">
                  {featuredLiveStream.resolution}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-white">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      (liveCounts[featuredLiveStream.id] ?? 0) > 0
                        ? 'bg-red-500 animate-pulse'
                        : 'bg-white/75'
                    }`}
                  />
                  <span>Live</span>
                </span>
              </div>
            </div>

            <div className="md:col-span-5 p-4 sm:p-6 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#6B6B66] dark:text-[#A3A39D] tabular-nums">
                  <span>{featuredLiveStream.resolution}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        (liveCounts[featuredLiveStream.id] ?? 0) > 0
                          ? 'bg-red-500 animate-pulse'
                          : 'bg-[#A3A39D] dark:bg-[#5A5A54]'
                      }`}
                    />
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {(liveCounts[featuredLiveStream.id] ?? 0).toLocaleString()} watching
                    </span>
                  </span>
                </div>

                <h3 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF]">
                  {featuredLiveStream.title}
                </h3>

                <p className="text-xs sm:text-sm text-[#64645E] dark:text-[#A3A39B] leading-relaxed">
                  {primetimeSchedule.isPrimetime
                    ? `Watch the PRIME TIME live broadcast feed in high definition (${primetimeSchedule.windowLabel}).`
                    : `Watch the PBB 3.0 EXTRA live broadcast feed in high definition (${primetimeSchedule.nextPrimetimeHint}).`}
                </p>
              </div>

              <div className="pt-4 border-t border-[#E4E4DF]/80 dark:border-[#2C2C28]/80 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={Boolean(featuredLiveStream.isOffline)}
                  onClick={() => {
                    if (!featuredLiveStream.isOffline) {
                      onSelectStream(featuredLiveStream);
                    }
                  }}
                  className={
                    featuredLiveStream.isOffline
                      ? 'inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg bg-[#E4E4DF] dark:bg-[#2C2C28] text-[#6B6B66] dark:text-[#A3A39D] text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-not-allowed pointer-events-none'
                      : 'inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614] text-xs sm:text-sm font-semibold hover:bg-[#2C2C28] dark:hover:bg-[#E4E4DF] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]'
                  }
                >
                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>{featuredLiveStream.isOffline ? 'Stream Offline' : 'Watch Now'}</span>
                </button>
              </div>
            </div>
          </article>
        </section>
      )}

      {/* 4. Updates & Info Section */}
      <section aria-label="Updates and Info">
        <div className="flex items-center gap-2 border-b border-[#E4E4DF] dark:border-[#2C2C28] pb-3 mb-4 sm:mb-5">
          <SectionHeadingIcon />
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#161614] dark:text-[#F3F3EF]">
            Updates &amp; Info
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4 lg:gap-6">
          {infoCards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => setSelectedInfo(card)}
              className="text-left p-4 sm:p-5 lg:p-6 rounded-2xl bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] hover:border-[#161614] dark:hover:border-[#52524D] transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] flex flex-col justify-between"
            >
              <div>
                <div className="w-10 h-10 rounded-lg bg-[#F1F1EE] dark:bg-[#242421] flex items-center justify-center text-[#161614] dark:text-[#F3F3EF] mb-3.5">
                  <InfoBadgeIcon type={card.icon} />
                </div>
                <h3 className="text-base font-semibold text-[#161614] dark:text-[#F3F3EF]">
                  {card.title}
                </h3>
                <p className="mt-1.5 text-xs text-[#64645E] dark:text-[#A3A39B] leading-relaxed">
                  {card.summary}
                </p>
              </div>
              <span className="mt-4 text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                Read details
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Card Detail Modal */}
      {selectedInfo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selectedInfo.title}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setSelectedInfo(null)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#1A1A18] text-[#161614] dark:text-[#F3F3EF] rounded-2xl border border-[#E4E4DF] dark:border-[#2C2C28] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-[#E4E4DF] dark:border-[#2C2C28]">
              <div>
                <p className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] mb-1">
                  {selectedInfo.eyebrow}
                </p>
                <h2 className="font-display text-xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF]">
                  {selectedInfo.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setSelectedInfo(null)}
                aria-label="Close details modal"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-lg text-[#52524D] dark:text-[#A3A39B] hover:bg-[#F1F1EE] dark:hover:bg-[#242421] hover:text-[#161614] dark:hover:text-[#F3F3EF] transition-colors duration-150 cursor-pointer shrink-0"
              >
                <CloseSolidIcon />
              </button>
            </div>

            <div className="px-6 py-5 space-y-3 max-h-[60vh] overflow-y-auto">
              {selectedInfo.body.map((paragraph, index) => (
                <p
                  key={index}
                  className="text-sm text-[#3F3F3A] dark:text-[#D4D4CE] leading-relaxed"
                >
                  {paragraph}
                </p>
              ))}
            </div>

            <div className="px-6 py-4 bg-[#F7F7F5] dark:bg-[#141413] border-t border-[#E4E4DF] dark:border-[#2C2C28] flex items-center justify-end">
              <button
                type="button"
                onClick={() => setSelectedInfo(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-lg border border-[#D8D8D2] dark:border-[#363631] bg-white dark:bg-[#1A1A18] text-sm font-medium text-[#161614] dark:text-[#F3F3EF] hover:bg-[#F1F1EE] dark:hover:bg-[#242421] transition-colors duration-150 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
