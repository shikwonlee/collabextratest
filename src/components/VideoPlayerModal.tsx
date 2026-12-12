import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { VideoItem } from '../types/media';
import { MediaImage } from './MediaImage';

interface VideoPlayerModalProps {
  video: VideoItem | null;
  onClose: () => void;
}

function formatSeconds(total: number): string {
  const safe = Math.max(0, Math.floor(total));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VideoPlayerModal({ video, onClose }: VideoPlayerModalProps) {
  const [isPlaying, setIsPlaying] = useState(true);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setElapsed(0);
    setIsPlaying(true);
  }, [video]);

  useEffect(() => {
    if (!video) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === ' ' && !video.videoUrl) {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [video, onClose]);

  useEffect(() => {
    if (!video || video.videoUrl || !isPlaying) {
      return;
    }

    const duration = video.durationSeconds || 18;
    const interval = window.setInterval(() => {
      setElapsed((prev) => {
        const next = prev + 0.1;
        return next >= duration ? 0 : next;
      });
    }, 100);

    return () => window.clearInterval(interval);
  }, [video, isPlaying]);

  if (!video) return null;

  const frames =
    video.sequenceFrames && video.sequenceFrames.length > 0
      ? video.sequenceFrames
      : [video.thumbnailSrc];
  const duration = video.durationSeconds || 18;
  const progressRatio = Math.min(1, Math.max(0, elapsed / duration));
  const frameIndex = Math.min(frames.length - 1, Math.floor(progressRatio * frames.length));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${video.title}`}
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-[#141413] text-white rounded-2xl border border-[#2C2C28] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[#2C2C28]">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-semibold truncate">
              {video.title}
            </h2>
            <p className="text-xs text-[#A3A39B] truncate">
              {video.creator} · {video.category} · {video.resolution}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close video player"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#D4D4CE] hover:bg-[#262623] hover:text-white transition-colors duration-150 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Video Viewport */}
        <div className="relative aspect-video bg-black overflow-hidden">
          {video.videoUrl ? (
            <video
              src={video.videoUrl}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <>
              <div key={frameIndex} className="w-full h-full animate-hero-slide">
                <MediaImage
                  src={frames[frameIndex]}
                  alt={video.title}
                  className="w-full h-full object-cover"
                  eager
                />
              </div>

              <button
                type="button"
                onClick={() => setIsPlaying((prev) => !prev)}
                aria-label={isPlaying ? 'Pause reel' : 'Play reel'}
                className="absolute inset-0 w-full h-full flex items-center justify-center bg-black/0 hover:bg-black/20 transition-colors duration-150 cursor-pointer"
              >
                {!isPlaying && (
                  <span className="w-16 h-16 sm:w-14 sm:h-14 rounded-full bg-white text-[#161614] flex items-center justify-center shadow-xl">
                    <Play className="w-7 h-7 sm:w-6 sm:h-6 fill-current ml-0.5" />
                  </span>
                )}
              </button>
            </>
          )}
        </div>

        {/* Custom Lightweight Controls for Curated Reels */}
        {!video.videoUrl && (
          <div className="px-4 sm:px-5 py-3.5 bg-[#191917] border-t border-[#2C2C28] flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsPlaying((prev) => !prev)}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="min-h-[46px] min-w-[46px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl sm:rounded-lg bg-[#262623] hover:bg-[#32322E] text-white transition-colors duration-150 cursor-pointer shrink-0"
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5 sm:w-4 sm:h-4" />
                ) : (
                  <Play className="w-5 h-5 sm:w-4 sm:h-4 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setElapsed(0);
                  setIsPlaying(true);
                }}
                aria-label="Restart reel"
                className="min-h-[46px] min-w-[46px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl sm:rounded-lg bg-[#262623] hover:bg-[#32322E] text-white transition-colors duration-150 cursor-pointer shrink-0"
              >
                <RotateCcw className="w-5 h-5 sm:w-4 sm:h-4" />
              </button>

              <input
                type="range"
                min={0}
                max={duration}
                step={0.1}
                value={elapsed}
                aria-label="Seek timeline"
                onChange={(e) => setElapsed(parseFloat(e.target.value))}
                className="flex-1 accent-[#1D4ED8] cursor-pointer h-3 sm:h-2"
              />

              <span className="text-xs text-[#D4D4CE] tabular-nums whitespace-nowrap shrink-0">
                {formatSeconds(elapsed)} / {formatSeconds(duration)}
              </span>
            </div>

            <p className="text-xs text-[#A3A39B]">{video.description}</p>
          </div>
        )}

        {video.videoUrl && (
          <div className="px-5 py-3 bg-[#191917] border-t border-[#2C2C28]">
            <p className="text-xs text-[#A3A39B]">{video.description}</p>
          </div>
        )}
      </div>
    </div>
  );
}
