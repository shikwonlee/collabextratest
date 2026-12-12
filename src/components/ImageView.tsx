import { useState } from 'react';
import { ImageCategory, ImageItem } from '../types/media';
import { MediaImage } from './MediaImage';

interface ImageViewProps {
  images: ImageItem[];
  onSelectImage: (image: ImageItem) => void;
}

const CATEGORIES: ImageCategory[] = ['All', 'Architecture', 'Still Life', 'Landscape'];

export function ImageView({ images, onSelectImage }: ImageViewProps) {
  const [activeCategory, setActiveCategory] = useState<ImageCategory>('All');

  const filteredImages =
    activeCategory === 'All'
      ? images
      : images.filter((image) => image.category === activeCategory);

  return (
    <div className="space-y-7">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E4E4DF] dark:border-[#2C2C28] pb-6">
        <div>
          <p className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] mb-1.5">
            Photography
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#161614] dark:text-[#F3F3EF] text-balance">
            Image Archive
          </h1>
        </div>
      </section>

      {/* Segmented Filter Control */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div
          role="tablist"
          aria-label="Filter images by category"
          className="inline-flex items-center gap-1 p-1 bg-[#ECECE7] dark:bg-[#242421] rounded-lg overflow-x-auto max-w-full"
        >
          {CATEGORIES.map((category) => {
            const isSelected = activeCategory === category;
            return (
              <button
                key={category}
                role="tab"
                type="button"
                aria-selected={isSelected}
                onClick={() => setActiveCategory(category)}
                className={`px-3.5 py-2 min-h-[36px] text-xs font-medium rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-white dark:bg-[#161614] text-[#161614] dark:text-[#F3F3EF] shadow-xs'
                    : 'text-[#52524D] dark:text-[#A3A39B] hover:text-[#161614] dark:hover:text-[#F3F3EF]'
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>

        <span className="text-xs text-[#64645E] dark:text-[#A3A39B] tabular-nums">
          {filteredImages.length} {filteredImages.length === 1 ? 'image' : 'images'}
        </span>
      </div>

      {/* Image Grid */}
      {filteredImages.length === 0 ? (
        <div className="bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-[#161614] dark:text-[#F3F3EF]">
            No images in this category yet.
          </p>
          <p className="mt-1 text-xs text-[#64645E] dark:text-[#A3A39B]">
            Try selecting another category filter above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredImages.map((image) => (
            <button
              key={image.id}
              type="button"
              onClick={() => onSelectImage(image)}
              className="group text-left bg-white dark:bg-[#1A1A18] border border-[#E4E4DF] dark:border-[#2C2C28] rounded-xl overflow-hidden hover:border-[#C5C5BD] dark:hover:border-[#42423C] transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              <div className="aspect-[4/3] overflow-hidden bg-[#ECECE7] dark:bg-[#242421]">
                <MediaImage
                  src={image.src}
                  alt={image.title}
                  className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
                />
              </div>

              <div className="p-4">
                <h2 className="text-sm font-semibold text-[#161614] dark:text-[#F3F3EF] truncate">
                  {image.title}
                </h2>
                <div className="mt-1 text-xs text-[#64645E] dark:text-[#A3A39B] truncate">
                  <span>{image.photographer}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{image.category}</span>
                </div>
                <div className="mt-2 pt-2 border-t border-[#F1F1EE] dark:border-[#2C2C28] text-[11px] text-[#7A7A72] dark:text-[#8C8C84] tabular-nums truncate">
                  {image.cameraSpec}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
