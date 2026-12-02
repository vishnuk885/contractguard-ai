import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

export const TRANSITION_FAST = {
  duration: 0.18,
  ease: EASE_OUT_EXPO,
};

export const TRANSITION_PAGE = {
  duration: 0.24,
  ease: EASE_OUT_EXPO,
};

export function PageTransition({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : TRANSITION_PAGE}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function InteractiveCard({
  children,
  className = '',
  onClick,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
  delay?: number;
}) {
  const reduced = useReducedMotion();
  const baseClass = `rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-xs transition-all ${
    onClick ? 'cursor-pointer hover:border-[#246BFD]/50 dark:hover:border-[#19D5E8]/50 hover:shadow-md' : ''
  } ${className}`;

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.24, delay, ease: EASE_OUT_EXPO }}
      whileHover={reduced || !onClick ? undefined : { y: -2 }}
      whileTap={reduced || !onClick ? undefined : { scale: 0.995 }}
      onClick={onClick}
      className={baseClass}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
}) {
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (reduced || !Number.isFinite(value)) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const duration = 450;
    const from = 0;
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - elapsed, 3);
      setDisplay(from + (value - from) * eased);
      if (elapsed < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setDisplay(value);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);

  const formatted =
    decimals > 0
      ? display.toFixed(decimals)
      : Math.round(display).toLocaleString();

  return (
    <span className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
