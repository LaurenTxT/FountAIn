import { useRef, type ReactNode } from 'react';

/**
 * Horizontal scrollbar strip gallery for generated images & previews.
 */
export function ImageCarousel({
  slides,
  className = '',
}: {
  slides: ReactNode[];
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  if (slides.length <= 1) return <div className={className}>{slides}</div>;
  return (
    <div
      ref={scrollerRef}
      className={`ui-embla-wrap ui-image-strip ${className}`}
      style={{
        display: 'flex',
        gap: 12,
        overflowX: 'auto',
        overflowY: 'hidden',
        paddingBottom: 8,
        alignItems: 'flex-start',
        scrollbarWidth: 'thin',
      }}
      onWheel={e => {
        const el = scrollerRef.current;
        if (!el || el.scrollWidth <= el.clientWidth) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          const atStart = el.scrollLeft <= 0 && e.deltaY < 0;
          const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0;
          if (!atStart && !atEnd) {
            e.preventDefault();
            el.scrollLeft += e.deltaY;
          }
        }
      }}
    >
      {slides.map((slide, i) => (
        <div className="ui-embla-slide" key={i} style={{ flex: '0 0 auto' }}>{slide}</div>
      ))}
    </div>
  );
}
