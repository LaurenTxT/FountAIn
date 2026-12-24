import type { ReactNode } from 'react';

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
  if (slides.length <= 1) return <div className={className}>{slides}</div>;
  return (
    <div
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
    >
      {slides.map((slide, i) => (
        <div className="ui-embla-slide" key={i} style={{ flex: '0 0 auto' }}>{slide}</div>
      ))}
    </div>
  );
}
