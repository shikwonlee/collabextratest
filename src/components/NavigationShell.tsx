import { ReactNode, useState } from 'react';
import { AppView } from '../types/media';
import { LiveFooter } from './LiveFooter';

interface NavigationShellProps {
  activeView: Exclude<AppView, 'welcome' | 'watch'>;
  onNavigate: (view: AppView) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  children: ReactNode;
}

const LIGHT_LOGO_URL = '/assets/img/logo-light.png';
const DARK_LOGO_URL = '/assets/img/logo-dark.png';
const COLLAPSED_LIGHT_LOGO_URL = '/assets/img/logo-collapsed-light.png';
const COLLAPSED_DARK_LOGO_URL = '/assets/img/logo-collapsed-dark.png';

function BrandMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-7 h-7 shrink-0" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" className="fill-[#161614] dark:fill-[#F3F3EF]" />
      <path d="M9.5 7.75L16.5 12L9.5 16.25V7.75Z" className="fill-white dark:fill-[#161614]" />
    </svg>
  );
}

function CollapsedBrandLogoImage({ isDark }: { isDark: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const targetSrc = isDark ? COLLAPSED_DARK_LOGO_URL : COLLAPSED_LIGHT_LOGO_URL;

  if (failedSrc === targetSrc) {
    return <BrandMark />;
  }

  return (
    <img
      src={targetSrc}
      alt="CollabEXTRA"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(targetSrc)}
      className="w-11 h-11 object-contain shrink-0 rounded-lg"
    />
  );
}

function BrandLogoImage({ isDark }: { isDark: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const targetSrc = isDark ? DARK_LOGO_URL : LIGHT_LOGO_URL;

  if (failedSrc === targetSrc) {
    return (
      <span className="font-display text-base font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF] whitespace-nowrap">
        CollabEXTRA
      </span>
    );
  }

  return (
    <img
      src={targetSrc}
      alt="CollabEXTRA"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(targetSrc)}
      className="h-10 w-auto max-w-[175px] object-contain"
    />
  );
}

function SunSolidIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2.25a.75.75 0 0 1 .75.75v2.25a.75.75 0 0 1-1.5 0V3a.75.75 0 0 1 .75-.75ZM7.5 12a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0ZM18.894 6.166a.75.75 0 0 0-1.06-1.06l-1.591 1.59a.75.75 0 1 0 1.06 1.061l1.591-1.59ZM21.75 12a.75.75 0 0 1-.75.75h-2.25a.75.75 0 0 1 0-1.5H21a.75.75 0 0 1 .75.75ZM17.834 18.894a.75.75 0 0 0 1.06-1.06l-1.59-1.591a.75.75 0 1 0-1.061 1.06l1.59 1.591ZM12 18a.75.75 0 0 1 .75.75V21a.75.75 0 0 1-1.5 0v-2.25A.75.75 0 0 1 12 18ZM7.758 17.303a.75.75 0 0 0-1.061-1.06l-1.591 1.59a.75.75 0 0 0 1.06 1.061l1.591-1.59ZM6 12a.75.75 0 0 1-.75.75H3a.75.75 0 0 1 0-1.5h2.25A.75.75 0 0 1 6 12ZM6.697 7.757a.75.75 0 0 0 1.06-1.06l-1.59-1.591a.75.75 0 0 0-1.061 1.06l1.59 1.591Z" />
    </svg>
  );
}

function MoonSolidIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M9.528 1.718a.75.75 0 0 1 .162.819A8.97 8.97 0 0 0 9 6a9 9 0 0 0 9 9 8.97 8.97 0 0 0 3.463-.69.75.75 0 0 1 .981.98 10.503 10.503 0 0 1-9.694 6.46c-5.799 0-10.5-4.7-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 0 1 .818.162Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function HomeSolidIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M11.47 3.841a.75.75 0 0 1 1.06 0l8.69 8.69a.75.75 0 1 0 1.06-1.061l-8.689-8.69a2.25 2.25 0 0 0-3.182 0l-8.69 8.69a.75.75 0 1 0 1.061 1.06l8.69-8.689Z" />
      <path d="m12 5.432 8.159 8.159c.03.03.06.058.091.086v6.198c0 1.035-.84 1.875-1.875 1.875H15a.75.75 0 0 1-.75-.75v-4.5a.75.75 0 0 0-.75-.75h-3a.75.75 0 0 0-.75.75V21a.75.75 0 0 1-.75.75H5.625a1.875 1.875 0 0 1-1.875-1.875v-6.198a2.29 2.29 0 0 0 .091-.086L12 5.432Z" />
    </svg>
  );
}

function VideoSolidIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M4.5 4.5a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h8.25a3 3 0 0 0 3-3v-9a3 3 0 0 0-3-3H4.5ZM19.94 18.75l-2.69-2.69V7.94l2.69-2.69c.944-.945 2.56-.276 2.56 1.06v11.38c0 1.336-1.616 2.005-2.56 1.06Z" />
    </svg>
  );
}

function LiveSolidIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M5.636 4.575a.75.75 0 0 1 0 1.06 9 9 0 0 0 0 12.729.75.75 0 0 1-1.06 1.06c-4.101-4.1-4.101-10.748 0-14.849a.75.75 0 0 1 1.06 0Zm12.728 0a.75.75 0 0 1 1.06 0c4.101 4.1 4.101 10.75 0 14.85a.75.75 0 1 1-1.06-1.061 9 9 0 0 0 0-12.728.75.75 0 0 1 0-1.06ZM8.818 7.757a.75.75 0 0 1 0 1.061 4.5 4.5 0 0 0 0 6.364.75.75 0 0 1-1.06 1.06 6 6 0 0 1 0-8.485.75.75 0 0 1 1.06 0Zm6.364 0a.75.75 0 0 1 1.06 0 6 6 0 0 1 0 8.485.75.75 0 0 1-1.06-1.06 4.5 4.5 0 0 0 0-6.364.75.75 0 0 1 0-1.06Zm-1.414 4.243a1.768 1.768 0 1 1-3.536 0 1.768 1.768 0 0 1 3.536 0Z" />
    </svg>
  );
}

const NAV_ITEMS: Array<{
  id: Exclude<AppView, 'welcome' | 'watch'>;
  label: string;
  Icon: typeof HomeSolidIcon;
}> = [
  { id: 'home', label: 'Home', Icon: HomeSolidIcon },
  { id: 'video', label: 'Video', Icon: VideoSolidIcon },
  { id: 'live', label: 'Live', Icon: LiveSolidIcon },
];

export function NavigationShell({
  activeView,
  onNavigate,
  isDark,
  onToggleTheme,
  children,
}: NavigationShellProps) {
  const [isHovered, setIsHovered] = useState(false);

  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#111110] text-[#161614] dark:text-[#F3F3EF]">
      {/* Hover-Expandable Standalone Desktop Sidebar (detached with 4 rounded corners) */}
      <aside
        aria-label="Desktop sidebar navigation"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`hidden md:flex md:flex-col md:fixed md:top-4 md:bottom-4 md:left-4 bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-2xl z-40 overflow-hidden transition-[width] duration-150 ease-out ${
          isHovered
            ? 'md:w-56 shadow-[0_8px_24px_rgba(0,0,0,0.08)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.35)]'
            : 'md:w-[72px] shadow-[0_2px_10px_rgba(0,0,0,0.04)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)]'
        }`}
      >
        {/* Brand Row */}
        <div
          className={`h-[72px] flex items-center border-b border-[#E4E4DF] dark:border-[#2C2C28] shrink-0 ${
            isHovered ? 'px-3' : 'px-2'
          }`}
        >
          <button
            type="button"
            onClick={() => onNavigate('home')}
            aria-label="CollabEXTRA Home"
            className={`w-full flex items-center min-h-[52px] rounded-xl hover:bg-[#F7F7F5] dark:hover:bg-[#242421] transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
              isHovered ? 'justify-start px-2' : 'justify-center px-0'
            }`}
          >
            {isHovered ? (
              <BrandLogoImage isDark={isDark} />
            ) : (
              <CollapsedBrandLogoImage isDark={isDark} />
            )}
          </button>
        </div>

        {/* Navigation Buttons: Home, Video, Live */}
        <nav className="flex-1 px-3 py-5 flex flex-col gap-1.5" aria-label="Main sections">
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            const isActive = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={label}
                className={`w-full flex items-center gap-3.5 px-3.5 min-h-[44px] rounded-xl text-sm font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
                  isActive
                    ? 'bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614]'
                    : 'text-[#52524D] dark:text-[#A3A39B] hover:bg-[#F1F1EE] dark:hover:bg-[#242421] hover:text-[#161614] dark:hover:text-[#F3F3EF]'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span
                  className={`transition-opacity duration-150 ${
                    isHovered ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Theme Toggle */}
        <div className="p-3 border-t border-[#E4E4DF] dark:border-[#2C2C28] flex flex-col gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="w-full flex items-center gap-3.5 px-3.5 min-h-[44px] rounded-xl text-xs font-medium text-[#52524D] dark:text-[#A3A39B] hover:bg-[#F1F1EE] dark:hover:bg-[#242421] hover:text-[#161614] dark:hover:text-[#F3F3EF] transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            {isDark ? (
              <SunSolidIcon className="w-5 h-5 shrink-0" />
            ) : (
              <MoonSolidIcon className="w-5 h-5 shrink-0" />
            )}
            <span
              className={`transition-opacity duration-150 ${
                isHovered ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {isDark ? 'Light Mode' : 'Dark Mode'}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Top Header (56px): Logo on left, Unboxed Theme Toggle on right */}
      <header className="md:hidden sticky top-0 z-30 h-14 bg-white dark:bg-[#1A1A18] border-b border-[#E4E4DF] dark:border-[#2C2C28] px-4 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          aria-label="CollabEXTRA Home"
          className="flex items-center min-h-[44px] shrink-0 cursor-pointer"
        >
          <BrandLogoImage isDark={isDark} />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-1.5 bg-transparent border-0 text-[#161614] dark:text-[#F3F3EF] text-xs font-medium hover:opacity-75 active:scale-95 transition-[opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          {isDark ? (
            <>
              <SunSolidIcon className="w-5 h-5" />
              <span>Light</span>
            </>
          ) : (
            <>
              <MoonSolidIcon className="w-5 h-5" />
              <span>Dark</span>
            </>
          )}
        </button>
      </header>

      {/* Fixed Left Offset on Desktop so Sidebar Hover Never Causes Layout Reflow / Lag */}
      <div className="md:pl-[88px] lg:pl-[96px] pb-[calc(6.25rem+env(safe-area-inset-bottom,0px))] md:pb-6 min-h-[calc(100dvh-3.5rem)] md:min-h-screen flex flex-col">
        <main className="flex-1 w-full px-3.5 sm:px-6 lg:px-8 xl:px-12 py-4 sm:py-6 lg:py-8">
          {children}
        </main>
        <div className="w-full px-3.5 sm:px-6 lg:px-8 xl:px-12">
          <LiveFooter onNavigate={onNavigate} isDark={isDark} />
        </div>
      </div>

      {/* Docked Mobile Bottom Navigation Bar with curved top corners */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 dark:bg-[#1A1A18]/95 backdrop-blur-md border-t border-x border-[#E4E4DF] dark:border-[#2C2C28] rounded-t-2xl shadow-[0_-6px_24px_rgba(0,0,0,0.07)] dark:shadow-[0_-6px_24px_rgba(0,0,0,0.45)] px-3 pt-1.5 pb-[calc(8px+env(safe-area-inset-bottom,0px))]"
      >
        <div
          aria-hidden="true"
          className="w-9 h-1 rounded-full bg-[#E4E4DF] dark:bg-[#2C2C28] mx-auto mb-1.5"
        />
        <div className="grid grid-cols-3 h-[50px] items-center gap-1.5">
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            const isActive = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center min-h-[44px] h-full rounded-xl transition-[background-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1D4ED8] ${
                  isActive
                    ? 'bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614] shadow-sm'
                    : 'text-[#64645E] dark:text-[#A3A39B] hover:bg-[#F1F1EE] dark:hover:bg-[#242421] hover:text-[#161614] dark:hover:text-[#F3F3EF]'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                <span className="mt-1 text-[11px] font-semibold tracking-tight leading-none whitespace-nowrap">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
