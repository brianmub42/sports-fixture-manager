import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';

export default function FeedMediaCarousel({
  images = [],
  alt = 'FanZone moment',
  onImageClick
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [touchStart, setTouchStart] = useState(null);

  if (!images || images.length === 0) {
    return (
      <div className="h-48 w-full bg-slate-900 flex items-center justify-center text-slate-500 text-xs">
        No media available
      </div>
    );
  }

  if (images.length === 1) {
    return (
      <div className="relative bg-black flex items-center justify-center max-h-[380px] overflow-hidden">
        <img
          src={images[0]}
          alt={alt}
          className="w-full h-auto max-h-[380px] object-cover cursor-pointer hover:opacity-95 transition-opacity"
          onClick={() => onImageClick && onImageClick(images[0], 0)}
          onError={(e) => {
            e.target.src = 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&q=80';
          }}
        />
      </div>
    );
  }

  const handlePrev = (e) => {
    e.stopPropagation();
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1));
  };

  const handleNext = (e) => {
    e.stopPropagation();
    setCurrentIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0));
  };

  const handleTouchStart = (e) => {
    setTouchStart(e.targetTouches[0].clientX);
  };

  const handleTouchEnd = (e) => {
    if (!touchStart) return;
    const touchEnd = e.changedTouches[0].clientX;
    const diff = touchStart - touchEnd;
    if (diff > 50) {
      // Swiped left -> next
      handleNext(e);
    } else if (diff < -50) {
      // Swiped right -> prev
      handlePrev(e);
    }
    setTouchStart(null);
  };

  return (
    <div
      className="relative bg-black flex items-center justify-center max-h-[380px] overflow-hidden group select-none"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Current Image */}
      <img
        key={images[currentIndex]}
        src={images[currentIndex]}
        alt={`${alt} (${currentIndex + 1} of ${images.length})`}
        className="w-full h-auto max-h-[380px] object-cover cursor-pointer transition-opacity duration-200"
        onClick={() => onImageClick && onImageClick(images[currentIndex], currentIndex)}
        onError={(e) => {
          e.target.src = 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&q=80';
        }}
      />

      {/* Multi-Photo Counter Badge */}
      <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md text-white text-[10px] font-bold tracking-wider flex items-center gap-1.5 shadow-md border border-white/10 pointer-events-none">
        <ImageIcon className="w-3 h-3 text-blue-400" />
        <span>{currentIndex + 1} / {images.length}</span>
      </div>

      {/* Left Navigation Arrow */}
      <button
        type="button"
        onClick={handlePrev}
        className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-md text-white flex items-center justify-center opacity-80 group-hover:opacity-100 transition-all cursor-pointer shadow-lg active:scale-90"
        aria-label="Previous photo"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      {/* Right Navigation Arrow */}
      <button
        type="button"
        onClick={handleNext}
        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-md text-white flex items-center justify-center opacity-80 group-hover:opacity-100 transition-all cursor-pointer shadow-lg active:scale-90"
        aria-label="Next photo"
      >
        <ChevronRight className="w-4 h-4" />
      </button>

      {/* Bottom Indicator Dots */}
      <div className="absolute bottom-2 inset-x-0 flex items-center justify-center gap-1.5 pointer-events-none">
        {images.map((_, idx) => (
          <span
            key={idx}
            className={`transition-all rounded-full ${
              idx === currentIndex
                ? 'w-4 h-1.5 bg-blue-500 shadow-sm'
                : 'w-1.5 h-1.5 bg-white/60'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
