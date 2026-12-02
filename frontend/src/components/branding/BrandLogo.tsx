import React, { useId } from 'react';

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

const SIZE_MAP: Record<
  BrandLogoSize,
  { iconPx: number; textClass: string; tagClass: string; gapClass: string }
> = {
  xs: { iconPx: 26, textClass: 'text-sm', tagClass: 'text-[10px]', gapClass: 'gap-2' },
  sm: { iconPx: 32, textClass: 'text-base', tagClass: 'text-[11px]', gapClass: 'gap-2.5' },
  md: { iconPx: 38, textClass: 'text-lg', tagClass: 'text-[11px]', gapClass: 'gap-2.5' },
  lg: { iconPx: 46, textClass: 'text-2xl', tagClass: 'text-xs', gapClass: 'gap-3' },
  xl: { iconPx: 56, textClass: 'text-3xl', tagClass: 'text-sm', gapClass: 'gap-3.5' },
};

export function BrandLogo({
  size = 'md',
  variant = 'color',
  mode = 'full',
  showTagline = false,
  subtitle,
  className = '',
}: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const shieldGradId = `cg-shield-${uid}`;
  const facetGradId = `cg-facet-${uid}`;
  const cfg = SIZE_MAP[size];

  const wordColorClass =
    variant === 'dark'
      ? 'text-white'
      : variant === 'mono'
        ? 'text-current'
        : 'text-[#0B1230] dark:text-white';

  const aiAccentClass =
    variant === 'dark'
      ? 'bg-gradient-to-r from-[#19D5E8] to-[#13C7A5] bg-clip-text text-transparent'
      : variant === 'mono'
        ? 'opacity-80'
        : 'bg-gradient-to-r from-[#246BFD] via-[#19D5E8] to-[#13C7A5] bg-clip-text text-transparent';

  const subColorClass =
    variant === 'dark'
      ? 'text-[#A7B8DC]'
      : 'text-[#5A6786] dark:text-[#96A7CC]';

  const iconSvg = (
    <svg
      width={cfg.iconPx}
      height={cfg.iconPx}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0 drop-shadow-sm"
    >
      <defs>
        <linearGradient id={shieldGradId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          {variant === 'mono' ? (
            <>
              <stop offset="0%" stopColor="currentColor" />
              <stop offset="100%" stopColor="currentColor" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#246BFD" />
              <stop offset="55%" stopColor="#19D5E8" />
              <stop offset="100%" stopColor="#13C7A5" />
            </>
          )}
        </linearGradient>
        <linearGradient id={facetGradId} x1="10" y1="8" x2="40" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7957FF" stopOpacity={variant === 'mono' ? '0' : '0.42'} />
          <stop offset="100%" stopColor="#246BFD" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Outer Shield */}
      <path
        d="M32 4.5L10.5 13.4C9.5 13.8 8.8 14.8 8.8 15.9V31.5C8.8 45.2 18.6 56.2 32 59.5C45.4 56.2 55.2 45.2 55.2 31.5V15.9C55.2 14.8 54.5 13.8 53.5 13.4L32 4.5Z"
        fill={`url(#${shieldGradId})`}
      />
      {/* Violet AI Facet */}
      <path
        d="M32 4.5L10.5 13.4C9.5 13.8 8.8 14.8 8.8 15.9V31.5C8.8 45.2 18.6 56.2 32 59.5V4.5Z"
        fill={`url(#${facetGradId})`}
      />
      {/* Contract Document Sheet */}
      <path
        d="M22.5 18.5C21.4 18.5 20.5 19.4 20.5 20.5V41.5C20.5 42.6 21.4 43.5 22.5 43.5H39.5C40.6 43.5 41.5 42.6 41.5 41.5V25.2L34.8 18.5H22.5Z"
        fill="#FFFFFF"
        fillOpacity="0.97"
      />
      <path
        d="M34.8 18.5V23.7C34.8 24.5 35.5 25.2 36.3 25.2H41.5L34.8 18.5Z"
        fill="#DCE8FF"
      />
      <rect x="24.5" y="25.5" width="8.5" height="2.4" rx="1.2" fill="#246BFD" fillOpacity="0.4" />
      <rect x="24.5" y="30" width="12.5" height="2.4" rx="1.2" fill="#246BFD" fillOpacity="0.25" />
      {/* Verification Check Badge */}
      <circle cx="42" cy="42" r="10.5" fill="#0B1230" stroke="#FFFFFF" strokeWidth="2.2" />
      <path
        d="M37.4 42.1L40.4 45.1L46.8 38.7"
        stroke="#13C7A5"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  if (mode === 'icon') {
    return (
      <span className={`inline-flex items-center justify-center ${className}`} aria-label="ContractGuardAI">
        {iconSvg}
      </span>
    );
  }

  if (mode === 'stacked') {
    return (
      <div className={`flex flex-col items-center text-center ${cfg.gapClass} ${className}`}>
        {iconSvg}
        <div>
          <div className={`font-display font-extrabold tracking-tight leading-none ${cfg.textClass} ${wordColorClass}`}>
            ContractGuard<span className={aiAccentClass}>AI</span>
          </div>
          {(showTagline || subtitle) && (
            <p className={`mt-1.5 font-medium ${cfg.tagClass} ${subColorClass}`}>
              {subtitle || 'Understand Contracts. Detect Risks. Make Confident Decisions.'}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center ${cfg.gapClass} ${className}`}>
      {iconSvg}
      <div className="min-w-0">
        <div
          className={`font-display font-extrabold tracking-tight leading-none whitespace-nowrap ${cfg.textClass} ${wordColorClass}`}
        >
          ContractGuard<span className={aiAccentClass}>AI</span>
        </div>
        {(showTagline || subtitle) && (
          <div className={`mt-0.5 truncate ${cfg.tagClass} ${subColorClass}`}>
            {subtitle || 'Understand Contracts. Detect Risks. Make Confident Decisions.'}
          </div>
        )}
      </div>
    </div>
  );
}
