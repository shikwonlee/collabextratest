import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import { ImageItem } from '../types/media';
import { MediaImage } from './MediaImage';

interface ImageLightboxModalProps {
  images: ImageItem[];
  activeImage: ImageItem | null;
  onSelectImage: (image: ImageItem) => void;
  onClose: () => void;
}

export function ImageLightboxModal({
  images,
  activeImage,
  onSelectImage,
  onClose,
}: ImageLightboxModalProps) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setZoomed(false);
  }, [activeImage]);

  useEffect(() => {
    if (!activeImage) return;

    const currentIndex = images.findIndex((img) => img.id === activeImage.id);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        const nextIndex = (currentIndex + 1) % images.length;
        onSelectImage(images[nextIndex]);
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        const prevIndex = (currentIndex - 1 + images.length) % images.length;
        onSelectImage(images[prevIndex]);
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeImage, images, onSelectImage, onClose]);

  if (!activeImage) return null;

  const currentIndex = images.findIndex((img) => img.id === activeImage.id);
  const goPrev = () => {
    if (images.length <= 1) return;
    onSelectImage(images[(currentIndex - 1 + images.length) % images.length]);
  };
  const goNext = () => {
    if (images.length <= 1) return;
    onSelectImage(images[(currentIndex + 1) % images.length]);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${activeImage.title}`}
      className="fixed inset-0 z-50 bg-black/90 flex flex-col justify-between p-4 sm:p-6"
      onClick={onClose}
    >
      {/* Top Bar */}
      <div
        className="flex items-center justify-between gap-4 text-white max-w-6xl w-full mx-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <h2 className="font-display text-base sm:text-lg font-semibold truncate">
            {activeImage.title}
          </h2>
          <p className="text-xs text-[#A3A39B] truncate">
            {activeImage.photographer} · {activeImage.cameraSpec}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setZoomed((prev) => !prev)}
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
            className="min-h-[44px] min-w-[44px] px-3 flex items-center justify-center gap-1.5 rounded-lg bg-[#262623] hover:bg-[#343430] text-xs font-medium text-white transition-colors duration-150 cursor-pointer"
          >
            {zoomed ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
            <span className="hidden sm:inline">{zoomed ? '100%' : 'Zoom'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close lightbox"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#262623] hover:bg-[#343430] text-white transition-colors duration-150 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Photo Stage */}
      <div
        className="flex-1 flex items-center justify-center relative my-4 max-w-6xl w-full mx-auto overflow-hidden rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {images.length > 1 && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous image"
            className="absolute left-2 sm:left-4 z-10 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/15 transition-colors duration-150 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          onClick={() => setZoomed((prev) => !prev)}
          className="max-h-[72vh] w-full flex items-center justify-center overflow-hidden cursor-pointer"
        >
          <MediaImage
            src={activeImage.src}
            alt={activeImage.title}
            eager
            className={`max-h-[72vh] w-auto max-w-full object-contain rounded-lg transition-transform duration-200 ease-out will-change-transform ${
              zoomed ? 'scale-150' : 'scale-100'
            }`}
          />
        </div>

        {images.length > 1 && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next image"
            className="absolute right-2 sm:right-4 z-10 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/15 transition-colors duration-150 cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Caption Bar */}
      <div
        className="max-w-6xl w-full mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#D4D4CE] border-t border-white/10 pt-3"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="max-w-2xl">{activeImage.description}</p>
        <span className="tabular-nums text-[#A3A39B] shrink-0">
          {currentIndex + 1} / {images.length} · {activeImage.capturedAt}
        </span>
      </div>
    </div>
  );
}
