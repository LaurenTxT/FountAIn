import type { ReactNode } from 'react';
import { motion } from 'motion/react';

export interface AnimatedTabItem<T extends string> {
  id: T;
  label: ReactNode;
  icon?: ReactNode;
  title?: string;
  disabled?: boolean;
}

/**
 * Motion Primitives + Cult UI + shadcn/ui inspired segmented tab bar
 * with a real Framer Motion layoutId spring-gliding indicator pill.
 */
export function AnimatedTabs<T extends string>({
  items,
  value,
  onChange,
  layoutId,
  className = '',
  ariaLabel,
  role = 'tablist',
}: {
  items: AnimatedTabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  layoutId: string;
  className?: string;
  ariaLabel?: string;
  role?: 'tablist' | 'radiogroup';
}) {
  return (
    <div className={`segmented ui-animated-tabs ${className}`} role={role} aria-label={ariaLabel}>
      {items.map(item => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role={role === 'radiogroup' ? 'radio' : 'tab'}
            aria-selected={role === 'tablist' ? active : undefined}
            aria-checked={role === 'radiogroup' ? active : undefined}
            className={`ui-animated-tab ${active ? 'selected' : ''}`}
            disabled={item.disabled}
            title={item.title}
            onClick={() => onChange(item.id)}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="ui-animated-tab-pill"
                transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.7 }}
                aria-hidden="true"
              />
            )}
            <span className="ui-animated-tab-content">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
