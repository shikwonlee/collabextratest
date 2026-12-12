import { useState } from 'react';
import { ImageOff } from 'lucide-react';

interface MediaImageProps {
  src: string;
  alt: string;
  className?: string;
  eager?: boolean;
}

export function MediaImage({ src, alt, className = '', eager = false }: MediaImageProps) {
  const [hasError, setHasError] = useState(false);

  if (hasError || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-[#ECECE7] dark:bg-[#242421] text-[#64645E] dark:text-[#A3A39B] p-6 text-center ${className}`}
      >
        <ImageOff className="w-6 h-6 mb-2 text-[#8C8C84]" strokeWidth={1.5} />
        <span className="text-xs font-medium text-[#52524D] dark:text-[#D4D4CE] max-w-[20ch] truncate">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setHasError(true)}
      className={className}
    />
  );
}
