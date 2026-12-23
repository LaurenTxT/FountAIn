import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

/**
 * React Bits + Aceternity UI inspired cursor-tracking SpotlightCard with subtle 3D tilt.
 * Updates CSS variables --spot-x / --spot-y / --tilt-x / --tilt-y directly on the DOM node
 * so pointer movement runs at 60fps with zero React re-renders.
 */
export function SpotlightCard({
  children,
  className = '',
  style,
  accentColor,
  tilt = true,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  accentColor?: string;
  tilt?: boolean;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const handleMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    el.style.setProperty('--spot-x', `${x}px`);
    el.style.setProperty('--spot-y', `${y}px`);
    el.style.setProperty('--spot-opacity', '1');
    if (tilt && rect.width > 0 && rect.height > 0) {
      const rx = ((y / rect.height) - 0.5) * -5;
      const ry = ((x / rect.width) - 0.5) * 5;
      el.style.setProperty('--tilt-x', `${rx.toFixed(2)}deg`);
      el.style.setProperty('--tilt-y', `${ry.toFixed(2)}deg`);
    }
  };

  const handleLeave = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--spot-opacity', '0');
    el.style.setProperty('--tilt-x', '0deg');
    el.style.setProperty('--tilt-y', '0deg');
  };

  return (
    <div
      ref={ref}
      className={`ui-spotlight-card ${tilt ? 'has-tilt' : ''} ${className}`}
      style={{
        ...style,
        ...(accentColor ? ({ '--spot-color': accentColor } as CSSProperties) : {}),
      }}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      onClick={onClick}
    >
      <div className="ui-spotlight-glow" aria-hidden="true" />
      {children}
    </div>
  );
}
