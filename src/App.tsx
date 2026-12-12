/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Loader2, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { HomeView } from './components/HomeView';
import { LiveView } from './components/LiveView';
import { NavigationShell } from './components/NavigationShell';
import { VideoView } from './components/VideoView';
import { WatchView } from './components/WatchView';
import { WelcomePage } from './components/WelcomePage';
import {
  INITIAL_HOME_SLIDES,
  INITIAL_IMAGES,
  INITIAL_LIVE_STREAMS,
  INITIAL_VIDEOS,
} from './data/mediaCatalog';
import { AppView, VideoItem } from './types/media';
import {
  exitDocumentFullscreen,
  isMobileDevice,
  lockLandscapeOrientation,
  requestElementFullscreen,
  unlockOrientation,
} from './utils/device';

import {
  fetchServerLiveThumbnails,
  getLiveThumbnailsSnapshot,
  subscribeLiveThumbnails,
} from './utils/liveThumbnails';
import {
  findCatalogVideoById,
  parseAndValidateRouteParams,
  parseValidatedPageParam,
  resolveAuthenticatedShareLink,
  ValidatedRouteState,
} from './utils/shareLink';
import { applyClientDocumentMetadata, buildPageMetadata } from './utils/seoMetadata';

const THEME_STORAGE_KEY = 'collabextra_theme';
const ROUTE_STORAGE_KEY = 'collabextra_route_state';

interface StoredRouteState {
  activeView: AppView;
  videoId?: string;
  watchReturnView?: 'video' | 'live';
}

function loadInitialTheme(): boolean {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  } catch {
    return false;
  }
}

function saveRouteStateToStorage(state: StoredRouteState): void {
  try {
    window.sessionStorage.setItem(ROUTE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage write errors
  }
}

function loadRouteStateFromStorage(): ValidatedRouteState | null {
  try {
    const raw = window.sessionStorage.getItem(ROUTE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRouteState>;

    if (parsed.activeView === 'watch' && parsed.videoId) {
      const matchedVideo = findCatalogVideoById(parsed.videoId);
      if (matchedVideo) {
        const returnView: 'video' | 'live' =
          parsed.watchReturnView === 'live' || matchedVideo.isLive ? 'live' : 'video';
        return {
          activeView: 'watch',
          activeVideo: matchedVideo,
          watchReturnView: returnView,
          hasInvalidParams: false,
        };
      }
    }

    const storedPage = parseValidatedPageParam(
      typeof parsed.activeView === 'string' ? parsed.activeView : null
    );
    if (storedPage) {
      return {
        activeView: storedPage,
        activeVideo: null,
        watchReturnView: storedPage === 'live' ? 'live' : 'video',
        hasInvalidParams: false,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function loadRouteStateFromUrl(useStorageFallback = false): ValidatedRouteState {
  try {
    const validated = parseAndValidateRouteParams(window.location.search);
    if (validated.pendingShareAuth || validated.activeVideo || validated.activeView !== 'welcome') {
      return validated;
    }

    if (useStorageFallback && !validated.hasInvalidParams) {
      const stored = loadRouteStateFromStorage();
      if (stored) {
        return {
          ...stored,
          hasInvalidParams: validated.hasInvalidParams || stored.hasInvalidParams,
        };
      }
    }

    return validated;
  } catch {
    // Ignore URL read errors
  }

  return {
    activeView: 'welcome',
    activeVideo: null,
    watchReturnView: 'video',
    hasInvalidParams: false,
  };
}

function hasRawShareQueryParams(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.has('s') || params.has('auth');
  } catch {
    return false;
  }
}

function syncUrlState(
  view: AppView,
  options?: {
    videoId?: string;
    returnView?: 'video' | 'live';
    startSeconds?: number;
    shareToken?: string;
    shareAuth?: string;
    replace?: boolean;
  }
) {
  try {
    const url = new URL(window.location.href);

    url.searchParams.delete('t');
    url.searchParams.delete('s');
    url.searchParams.delete('auth');

    if (view === 'welcome') {
      url.searchParams.delete('page');
      url.searchParams.delete('id');
    } else if (view === 'watch' && options?.shareToken && options?.shareAuth) {
      url.searchParams.delete('page');
      url.searchParams.delete('id');
      url.searchParams.set('s', options.shareToken);
      url.searchParams.set('auth', options.shareAuth);
    } else if (view === 'watch' && options?.videoId) {
      url.searchParams.set('page', options.returnView ?? 'video');
      url.searchParams.set('id', options.videoId);
      if (typeof options.startSeconds === 'number' && options.startSeconds > 0) {
        url.searchParams.set('t', String(Math.floor(options.startSeconds)));
      }
    } else {
      url.searchParams.set('page', view);
      url.searchParams.delete('id');
    }

    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (options?.replace) {
      window.history.replaceState({ view, videoId: options?.videoId }, '', nextUrl);
    } else {
      window.history.pushState({ view, videoId: options?.videoId }, '', nextUrl);
    }
  } catch {
    // Ignore history errors in restricted contexts
  }
}

function isPageReload(): boolean {
  try {
    const entries = window.performance?.getEntriesByType?.('navigation');
    if (entries && entries.length > 0) {
      return (entries[0] as PerformanceNavigationTiming).type === 'reload';
    }
  } catch {
    // Ignore performance API errors
  }
  return false;
}

export default function App() {
  const [initialRoute] = useState(() => loadRouteStateFromUrl(isPageReload()));
  const initialBlockedOffline = Boolean(initialRoute.activeVideo?.isOffline);
  const [activeVideo, setActiveVideo] = useState<VideoItem | null>(
    initialBlockedOffline ? null : initialRoute.activeVideo
  );
  const [activeStartSeconds, setActiveStartSeconds] = useState<number | undefined>(
    initialBlockedOffline ? undefined : initialRoute.startSeconds
  );
  const [watchReturnView, setWatchReturnView] = useState<'video' | 'live'>(
    initialRoute.watchReturnView
  );
  const [activeView, setActiveView] = useState<AppView>(
    initialBlockedOffline ? 'live' : initialRoute.activeView
  );
  const [pendingShareAuth, setPendingShareAuth] = useState<{ s: string; auth: string } | null>(
    () => initialRoute.pendingShareAuth ?? null
  );
  const [isResolvingShare, setIsResolvingShare] = useState<boolean>(() =>
    Boolean(initialRoute.pendingShareAuth)
  );
  const [shareErrorNotice, setShareErrorNotice] = useState<string | null>(() =>
    initialBlockedOffline && initialRoute.activeVideo
      ? `${initialRoute.activeVideo.title} is currently offline.`
      : initialRoute.hasInvalidParams && hasRawShareQueryParams()
        ? 'Share link is invalid or could not be verified.'
        : null
  );
  const [isDark, setIsDark] = useState<boolean>(loadInitialTheme);
  const [liveThumbnails, setLiveThumbnails] = useState<Record<string, string>>(() =>
    getLiveThumbnailsSnapshot()
  );
  const [activeShareThumbnailUrl, setActiveShareThumbnailUrl] = useState<string | undefined>(
    undefined
  );

  useEffect(() => {
    const unsub = subscribeLiveThumbnails(setLiveThumbnails);
    void fetchServerLiveThumbnails();
    return unsub;
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage write errors
    }
  }, [isDark]);

  useEffect(() => {
    if (isResolvingShare) return;
    saveRouteStateToStorage({
      activeView,
      videoId: activeVideo?.id,
      watchReturnView,
    });
  }, [activeView, activeVideo, watchReturnView, isResolvingShare]);

  useEffect(() => {
    if (isResolvingShare) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const requestUrl =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : '/';
    applyClientDocumentMetadata(
      buildPageMetadata({
        page: activeView,
        video: activeView === 'watch' ? activeVideo : null,
        origin,
        requestUrl,
        startSeconds: activeStartSeconds,
        liveThumbnails,
        shareThumbnailUrl: activeView === 'watch' ? activeShareThumbnailUrl : undefined,
      })
    );
  }, [
    activeShareThumbnailUrl,
    activeStartSeconds,
    activeVideo,
    activeView,
    isResolvingShare,
    liveThumbnails,
  ]);

  useEffect(() => {
    if (!pendingShareAuth) {
      if (initialBlockedOffline) {
        syncUrlState('live', { replace: true });
      } else if (initialRoute.activeView !== 'welcome' || initialRoute.hasInvalidParams) {
        syncUrlState(initialRoute.activeView, {
          videoId: initialRoute.activeVideo?.id,
          returnView: initialRoute.watchReturnView,
          startSeconds: initialRoute.startSeconds,
          replace: true,
        });
      }
      return;
    }

    let cancelled = false;
    setIsResolvingShare(true);

    void resolveAuthenticatedShareLink(pendingShareAuth.s, pendingShareAuth.auth).then(
      (result) => {
        if (cancelled) return;

        if (result.ok) {
          if (result.video.isOffline) {
            setActiveVideo(null);
            setActiveStartSeconds(undefined);
            setActiveShareThumbnailUrl(undefined);
            setWatchReturnView('live');
            setActiveView('live');
            setShareErrorNotice(`${result.video.title} is currently offline.`);
            syncUrlState('live', { replace: true });
          } else {
            const returnView: 'video' | 'live' = result.video.isLive ? 'live' : 'video';
            setWatchReturnView(returnView);
            setActiveStartSeconds(result.startSeconds);
            setActiveShareThumbnailUrl(result.thumbnailUrl);
            setActiveVideo(result.video);
            setActiveView('watch');
            setShareErrorNotice(null);
            syncUrlState('watch', {
              shareToken: pendingShareAuth.s,
              shareAuth: pendingShareAuth.auth,
              replace: true,
            });
          }
        } else {
          setActiveVideo(null);
          setActiveStartSeconds(undefined);
          setActiveShareThumbnailUrl(undefined);
          setActiveView('home');
          setShareErrorNotice('Share link is invalid or could not be verified.');
          syncUrlState('home', { replace: true });
        }

        setIsResolvingShare(false);
        setPendingShareAuth(null);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [initialRoute, pendingShareAuth]);

  useEffect(() => {
    if (!shareErrorNotice) return;
    const timer = window.setTimeout(() => {
      setShareErrorNotice(null);
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [shareErrorNotice]);

  const handleExitWatch = useCallback(() => {
    unlockOrientation();
    void exitDocumentFullscreen();
    syncUrlState(watchReturnView, { replace: true });
    setShareErrorNotice(null);
    setActiveVideo(null);
    setActiveStartSeconds(undefined);
    setActiveShareThumbnailUrl(undefined);
    setActiveView(watchReturnView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [watchReturnView]);

  useEffect(() => {
    const handlePopState = () => {
      const next = loadRouteStateFromUrl(false);
      if (next.pendingShareAuth) {
        setPendingShareAuth(next.pendingShareAuth);
        setIsResolvingShare(true);
        return;
      }

      setPendingShareAuth(null);
      setIsResolvingShare(false);

      if (next.hasInvalidParams) {
        if (hasRawShareQueryParams()) {
          setShareErrorNotice('Share link is invalid or could not be verified.');
        }
        syncUrlState(next.activeView, {
          videoId: next.activeVideo?.id,
          returnView: next.watchReturnView,
          startSeconds: next.startSeconds,
          replace: true,
        });
      }
      if (next.activeVideo?.isOffline) {
        unlockOrientation();
        void exitDocumentFullscreen();
        setShareErrorNotice(`${next.activeVideo.title} is currently offline.`);
        syncUrlState('live', { replace: true });
        setActiveVideo(null);
        setActiveStartSeconds(undefined);
        setActiveShareThumbnailUrl(undefined);
        setWatchReturnView('live');
        setActiveView('live');
        return;
      }
      if (next.activeView !== 'watch') {
        unlockOrientation();
        void exitDocumentFullscreen();
      }
      setActiveVideo(next.activeVideo);
      setActiveStartSeconds(next.startSeconds);
      setActiveShareThumbnailUrl(undefined);
      setWatchReturnView(next.watchReturnView);
      setActiveView(next.activeView);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleNavigate = (view: AppView) => {
    setShareErrorNotice(null);
    if (view !== 'watch') {
      syncUrlState(view);
      setActiveVideo(null);
      setActiveStartSeconds(undefined);
      setActiveShareThumbnailUrl(undefined);
    }
    if (view === 'video' || view === 'live') {
      setWatchReturnView(view);
    }
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleSelectVideo = (video: VideoItem, sourceView: 'video' | 'live' = 'video') => {
    if (video.isOffline) {
      return;
    }
    setShareErrorNotice(null);
    if (isMobileDevice()) {
      // Trigger fullscreen synchronously on user gesture for published mobile browsers
      void requestElementFullscreen(document.documentElement).then(() => {
        void lockLandscapeOrientation();
      });
      void lockLandscapeOrientation();
    }

    syncUrlState('watch', { videoId: video.id, returnView: sourceView });
    setWatchReturnView(sourceView);
    setActiveStartSeconds(undefined);
    setActiveShareThumbnailUrl(undefined);
    setActiveVideo(video);
    setActiveView('watch');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  if (isResolvingShare) {
    return (
      <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#111110] text-[#161614] dark:text-[#F3F3EF] flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="w-7 h-7 animate-spin text-[#1D4ED8]" />
        <p className="text-sm font-medium text-[#6B6B66] dark:text-[#A3A39D]">
          Verifying share link...
        </p>
      </div>
    );
  }

  return (
    <>
      {shareErrorNotice && activeView !== 'watch' && (
        <div
          role="alert"
          className="fixed top-4 right-4 z-50 max-w-sm flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#1A1A18] border border-amber-500/40 shadow-lg text-xs sm:text-sm font-medium text-[#161614] dark:text-[#F3F3EF]"
        >
          <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
          <span>{shareErrorNotice}</span>
          <button
            type="button"
            onClick={() => setShareErrorNotice(null)}
            aria-label="Dismiss notice"
            className="ml-1 p-1 rounded-md text-[#6B6B66] hover:text-[#161614] dark:text-[#A3A39D] dark:hover:text-[#F3F3EF] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeView === 'welcome' ? (
        <WelcomePage onNavigate={handleNavigate} />
      ) : activeView === 'watch' && activeVideo ? (
        <WatchView
          video={activeVideo}
          initialStartSeconds={activeStartSeconds}
          onBack={handleExitWatch}
        />
      ) : (
        <NavigationShell
          activeView={activeView === 'watch' ? watchReturnView : activeView}
          onNavigate={handleNavigate}
          isDark={isDark}
          onToggleTheme={() => setIsDark((prev) => !prev)}
        >
          {activeView === 'home' && (
            <HomeView
              slides={INITIAL_HOME_SLIDES}
              videos={INITIAL_VIDEOS}
              liveStreams={INITIAL_LIVE_STREAMS}
              images={INITIAL_IMAGES}
              onNavigate={handleNavigate}
              onSelectVideo={(video) => handleSelectVideo(video, 'video')}
              onSelectStream={(stream) => handleSelectVideo(stream, 'live')}
            />
          )}

          {activeView === 'video' && (
            <VideoView
              videos={INITIAL_VIDEOS}
              onSelectVideo={(video) => handleSelectVideo(video, 'video')}
            />
          )}

          {activeView === 'live' && (
            <LiveView
              streams={INITIAL_LIVE_STREAMS}
              onSelectStream={(stream) => handleSelectVideo(stream, 'live')}
            />
          )}
        </NavigationShell>
      )}
    </>
  );
}
