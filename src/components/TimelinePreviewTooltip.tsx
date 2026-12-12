import { useEffect, useState } from 'react';
import {
  formatStorylineTime,
  StoryboardCue,
  StoryboardSheetDimensions,
} from '../utils/storyline';

export interface TimelinePreviewTooltipProps {
  visible: boolean;
  timeSeconds: number;
  centerX: number;
  containerWidth: number;
  cue?: StoryboardCue | null;
  sheetDims?: StoryboardSheetDimensions | null;
  imageUrl?: string | null;
  fallbackImageUrl?: string | null;
  subtitle?: string | null;
  isLiveEdge?: boolean;
  bottomOffsetPx?: number;
  zIndex?: number;
}

export function TimelinePreviewTooltip({
  visible,
  timeSeconds,
  centerX,
  containerWidth,
  cue,
  sheetDims,
  imageUrl,
  fallbackImageUrl,
  subtitle,
  isLiveEdge = false,
  bottomOffsetPx,
  zIndex = 99999,
}: TimelinePreviewTooltipProps) {
  const isCompact = containerWidth > 0 && containerWidth < 640;
  const cardWidth = isCompact ? 148 : 176;
  const halfCard = cardWidth / 2;
  const margin = 8;

  const clampedLeft =
    containerWidth > cardWidth + margin * 2
      ? Math.min(containerWidth - halfCard - margin, Math.max(halfCard + margin, centerX))
      : Math.max(halfCard + margin, centerX);

  const primarySrc = imageUrl || fallbackImageUrl || '';
  const [activeSrc, setActiveSrc] = useState(primarySrc);
  const [imgFailed, setImgFailed] = useState(!primarySrc);

  useEffect(() => {
    setActiveSrc(primarySrc);
    setImgFailed(!primarySrc);
  }, [primarySrc]);

  if (!visible) {
    return null;
  }

  const hasSprite = Boolean(cue && sheetDims && sheetDims.width > 0 && sheetDims.height > 0);
  const formattedTime = formatStorylineTime(timeSeconds);

  let spriteStyle:
    | {
        backgroundImage: string;
        backgroundSize: string;
        backgroundPosition: string;
      }
    | undefined;

  if (hasSprite && cue && sheetDims) {
    const denomX = Math.max(1, sheetDims.width - cue.w);
    const denomY = Math.max(1, sheetDims.height - cue.h);
    const posX = sheetDims.width > cue.w ? (cue.x / denomX) * 100 : 0;
    const posY = sheetDims.height > cue.h ? (cue.y / denomY) * 100 : 0;
    const sizeX = (sheetDims.width / cue.w) * 100;
    const sizeY = (sheetDims.height / cue.h) * 100;
    spriteStyle = {
      backgroundImage: `url("${cue.spriteUrl}")`,
      backgroundSize: `${sizeX}% ${sizeY}%`,
      backgroundPosition: `${posX}% ${posY}%`,
    };
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none transition-[transform,opacity] duration-100 ease-out"
      style={{
        position: 'absolute',
        left: `${clampedLeft}px`,
        ...(bottomOffsetPx !== undefined ? { bottom: `${bottomOffsetPx}px` } : {}),
        transform: 'translateX(-50%)',
        width: `${cardWidth}px`,
        zIndex,
      }}
    >
      <div className="rounded-lg overflow-hidden bg-[#121210] border-2 border-white/90 shadow-[0_10px_28px_rgba(0,0,0,0.8)]">
        <div className="relative aspect-video w-full bg-[#191916] overflow-hidden">
          {spriteStyle ? (
            <div className="w-full h-full bg-no-repeat" style={spriteStyle} />
          ) : !imgFailed && activeSrc ? (
            <img
              src={activeSrc}
              alt=""
              draggable={false}
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => {
                if (fallbackImageUrl && activeSrc !== fallbackImageUrl) {
                  setActiveSrc(fallbackImageUrl);
                } else {
                  setImgFailed(true);
                }
              }}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#272722] via-[#1C1C18] to-[#121210] flex items-center justify-center">
              <span className="text-xs font-semibold tabular-nums text-white/75">
                {formattedTime}
              </span>
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

          {isLiveEdge && (
            <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-600/95 text-[9px] font-bold tracking-wider uppercase text-white shadow">
              <span className="w-1 h-1 rounded-full bg-white" />
              LIVE
            </span>
          )}
        </div>

        <div className="px-2 py-1 bg-[#121210] flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-semibold tabular-nums text-white leading-tight">
          <span>{formattedTime}</span>
          {subtitle && (
            <>
              <span className="text-white/35" aria-hidden="true">
                ·
              </span>
              <span className="text-white/75 font-medium truncate">{subtitle}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
