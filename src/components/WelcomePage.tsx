import { AppView } from '../types/media';
import { LiveFooter } from './LiveFooter';

interface WelcomePageProps {
  onNavigate: (view: AppView) => void;
}

export function WelcomePage({ onNavigate }: WelcomePageProps) {
  return (
    <div className="min-h-screen bg-[#F7F7F5] dark:bg-[#111110] text-[#161614] dark:text-[#F3F3EF] flex flex-col">
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 lg:px-10 py-8 sm:py-12">
        <div className="w-full max-w-[min(92vw,44rem)] text-center">
          <h1 className="font-display text-[clamp(2rem,4vw,3.75rem)] font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF] leading-[1.1] text-balance">
            Welcome to CollabEXTRA!
          </h1>

          <p className="mt-3 sm:mt-4 text-[clamp(0.95rem,1.25vw,1.25rem)] text-[#52524D] dark:text-[#A3A39B] leading-relaxed text-balance">
            Your one-stop destination for PBB EXTRA VODs and LIVE streams, all in one place.
          </p>

          <div className="mt-6 sm:mt-8">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="inline-flex items-center justify-center px-7 sm:px-9 py-2.5 sm:py-3 min-h-[44px] rounded-lg bg-[#161614] dark:bg-[#F3F3EF] text-white dark:text-[#161614] text-sm font-semibold hover:bg-[#2C2C28] dark:hover:bg-[#E2E2DC] active:scale-[0.98] transition-[background-color,transform] duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              Enter
            </button>
          </div>
        </div>
      </main>

      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12">
        <LiveFooter />
      </div>
    </div>
  );
}
