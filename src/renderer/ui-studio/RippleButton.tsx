import { useState, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { motion } from 'motion/react';

interface Ripple {
  id: number;
  x: number;
  y: number;
  size: number;
}

/**
 * Cult UI + Animate UI + Magic UI inspired button with pointer-origin water ripple
 * and Framer Motion spring tactile press.
 */
export function RippleButton({
  children,
  className = '',
  onClick,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  const [ripples, setRipples] = useState<Ripple[]>([]);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (!disabled) {
      const rect = e.currentTarget.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 2.1;
      const id = Date.now() + Math.random();
      const x = e.clientX - rect.left - size / 2;
      const y = e.clientY - rect.top - size / 2;
      setRipples(prev => [...prev.slice(-3), { id, x, y, size }]);
      window.setTimeout(() => {
        setRipples(prev => prev.filter(r => r.id !== id));
      }, 560);
    }
    onClick?.(e);
  };

  return (
    <motion.button
      whileHover={disabled ? undefined : { y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.94 }}
      transition={{ type: 'spring', stiffness: 520, damping: 28, mass: 0.6 }}
      className={`ui-ripple-btn ${className}`}
      disabled={disabled}
      onClick={handleClick}
      {...(rest as any)}
    >
      {children}
      <span className="ui-ripple-layer" aria-hidden="true">
        {ripples.map(r => (
          <span
            key={r.id}
            className="ui-ripple-wave"
            style={{ left: r.x, top: r.y, width: r.size, height: r.size }}
          />
        ))}
      </span>
    </motion.button>
  );
}
