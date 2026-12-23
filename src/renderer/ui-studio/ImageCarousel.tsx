import useEmblaCarousel from 'embla-carousel-react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * Embla Carousel powered smooth swipeable gallery for generated images & previews.
 */
export function ImageCarousel({
  slides,
  className = '',
}: {
  slides: ReactNode[];
  className?: string;
}) {
  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: false, align: 'start', dragFree: true });
  if (slides.length <= 1) return <div className={className}>{slides}</div>;
  return (
    <div className={`ui-embla-wrap ${className}`}>
      <div className="ui-embla-viewport" ref={emblaRef}>
        <div className="ui-embla-container">
          {slides.map((slide, i) => (
            <div className="ui-embla-slide" key={i}>{slide}</div>
          ))}
        </div>
      </div>
      <div className="ui-embla-nav">
        <button type="button" className="icon-button" aria-label="上一张" onClick={() => emblaApi?.scrollPrev()}>
          <ChevronLeft size={14} />
        </button>
        <button type="button" className="icon-button" aria-label="下一张" onClick={() => emblaApi?.scrollNext()}>
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
