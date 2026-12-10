import React from 'react';

export type BrandLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type BrandLogoVariant = 'color' | 'dark' | 'light' | 'mono';
export type BrandLogoMode = 'full' | 'icon' | 'stacked';

interface BrandLogoProps {
  size?: BrandLogoSize;
  variant?: BrandLogoVariant;
  mode?: BrandLogoMode;
  showTagline?: boolean;
  subtitle?: string;
  className?: string;
}

const SIZE_MAP: Record<BrandLogoSize, { textClass: string; compactClass: string }> = {
  xs: { textClass: 'text-sm', compactClass: 'text-xs' },
  sm: { textClass: 'text-base', compactClass: 'text-xs' },
  md: { textClass: 'text-lg', compactClass: 'text-sm' },
  lg: { textClass: 'text-2xl', compactClass: 'text-base' },
  xl: { textClass: 'text-3xl', compactClass: 'text-lg' },
};

export function BrandLogo({
  size = 'md',
  mode = 'full',
  className = '',
}: BrandLogoProps) {
  const cfg = SIZE_MAP[size];

  if (mode === 'icon') {
    return (
      <span
        className={`inline-flex items-center justify-center font-mono font-semibold tracking-tight text-[var(--cg-ac)] ${cfg.compactClass} ${className}`}
        aria-label="ContractGuardAI"
      >
        CG
      </span>
    );
  }

  return (
    <div
      className={`inline-flex items-center ${mode === 'stacked' ? 'justify-center text-center' : ''} ${className}`}
    >
      <span
        className={`font-display font-semibold tracking-tight leading-none whitespace-nowrap text-[var(--cg-fg)] ${cfg.textClass}`}
      >
        ContractGuard<span className="text-[var(--cg-ac)]">AI</span>
      </span>
    </div>
  );
}
