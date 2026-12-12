import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppView } from '../types/media';

interface LiveFooterProps {
  onNavigate?: (view: AppView) => void;
  isDark?: boolean;
}

const LIGHT_LOGO_URL = '/assets/img/logo-light.png';
const DARK_LOGO_URL = '/assets/img/logo-dark.png';

function formatManilaTimestamp(date: Date): {
  shortDateText: string;
  fullDateText: string;
  timeText: string;
} {
  try {
    const shortDateText = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
    }).format(date);

    const fullDateText = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);

    const timeText = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(date);

    return { shortDateText, fullDateText, timeText };
  } catch {
    return {
      shortDateText: date.toLocaleDateString(),
      fullDateText: date.toDateString(),
      timeText: date.toLocaleTimeString(),
    };
  }
}

export function LiveFooter({ onNavigate, isDark = false }: LiveFooterProps) {
  const [now, setNow] = useState<Date>(() => new Date());
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  const { shortDateText, fullDateText, timeText } = formatManilaTimestamp(now);
  const currentYear = now.getFullYear();
  const logoSrc = isDark ? DARK_LOGO_URL : LIGHT_LOGO_URL;

  const logoElement =
    failedSrc === logoSrc ? (
      <span className="font-display text-sm font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF] whitespace-nowrap">
        CollabEXTRA
      </span>
    ) : (
      <img
        src={logoSrc}
        alt="CollabEXTRA"
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(logoSrc)}
        className="h-6 sm:h-7 w-auto max-w-[132px] object-contain"
      />
    );

  return (
    <footer className="w-full border-t border-[#E4E4DF] dark:border-[#2C2C28] py-4 sm:py-5">
      {/* Mobile Layout: Logo + Clock on top row, copyright cleanly below with zero extra divider line */}
      <div className="md:hidden text-xs text-[#64645E] dark:text-[#A3A39B]">
        <div className="flex items-center justify-between gap-3">
          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate('home')}
              aria-label="CollabEXTRA Home"
              className="inline-flex items-center min-h-[32px] shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              {logoElement}
            </button>
          ) : (
            <div className="inline-flex items-center shrink-0">{logoElement}</div>
          )}

          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#52524D] dark:text-[#A3A39B] tabular-nums whitespace-nowrap shrink-0">
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <time dateTime={now.toISOString()}>
              {shortDateText} · {timeText} PHT
            </time>
          </div>
        </div>

        <p className="mt-1.5 text-[11px] text-[#64645E] dark:text-[#A3A39B]">
          &copy; {currentYear} Independent fan project
        </p>
      </div>

      {/* Desktop Layout: Single balanced row without divider clutter */}
      <div className="hidden md:flex items-center justify-between gap-6 text-xs text-[#64645E] dark:text-[#A3A39B]">
        <div className="flex items-center gap-3 min-w-0">
          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate('home')}
              aria-label="CollabEXTRA Home"
              className="inline-flex items-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              {logoElement}
            </button>
          ) : (
            <div className="inline-flex items-center shrink-0">{logoElement}</div>
          )}

          <span aria-hidden="true">·</span>

          <p className="whitespace-nowrap">&copy; {currentYear} Independent fan project</p>
        </div>

        <div className="inline-flex items-center gap-1.5 font-medium text-[#52524D] dark:text-[#A3A39B] tabular-nums whitespace-nowrap shrink-0">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <time dateTime={now.toISOString()}>
            {fullDateText} · {timeText} PHT
          </time>
        </div>
      </div>
    </footer>
  );
}
