import React, { useMemo, useRef, useState } from 'react';
import { AlignLeft, Upload } from 'lucide-react';

export type ContractInputMode = 'file' | 'text';

export interface ContractInputTextPayload {
  title?: string;
  text: string;
}

export interface ContractInputProps {
  mode?: ContractInputMode;
  onModeChange?: (mode: ContractInputMode) => void;
  accept?: string;
  maxFileSizeMb?: number;
  onFilesSelected?: (files: FileList | null) => void;
  textTitle?: string;
  onTextTitleChange?: (value: string) => void;
  textValue?: string;
  onTextValueChange?: (value: string) => void;
  minTextLength?: number;
  disabled?: boolean;
  fileSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
  onClearText?: () => void;
}

function UploadIllustration() {
  return (
    <svg
      width="88"
      height="72"
      viewBox="0 0 88 72"
      fill="none"
      aria-hidden="true"
      className="mx-auto"
    >
      <defs>
        <linearGradient id="cg-contract-up-grad" x1="16" y1="8" x2="72" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#246BFD" />
          <stop offset="60%" stopColor="#19D5E8" />
          <stop offset="100%" stopColor="#13C7A5" />
        </linearGradient>
      </defs>
      <rect
        x="14"
        y="14"
        width="38"
        height="48"
        rx="6"
        fill="#246BFD"
        fillOpacity="0.09"
        stroke="#246BFD"
        strokeOpacity="0.3"
        strokeWidth="1.5"
      />
      <rect
        x="26"
        y="8"
        width="42"
        height="52"
        rx="7"
        fill="url(#cg-contract-up-grad)"
        fillOpacity="0.14"
        stroke="#246BFD"
        strokeWidth="1.75"
      />
      <path
        d="M35 23H57M35 30H53M35 37H48"
        stroke="#246BFD"
        strokeWidth="2"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />
      <circle cx="63" cy="50" r="14" fill="url(#cg-contract-up-grad)" />
      <path
        d="M63 55V44M63 44L58.5 48.5M63 44L67.5 48.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ContractInput({
  mode,
  onModeChange,
  accept = '.pdf,.docx,.txt',
  maxFileSizeMb = 20,
  onFilesSelected,
  textTitle,
  onTextTitleChange,
  textValue,
  onTextValueChange,
  minTextLength = 20,
  disabled = false,
  fileSlot,
  footerSlot,
  onClearText,
}: ContractInputProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [internalMode, setInternalMode] = useState<ContractInputMode>('file');
  const [internalTitle, setInternalTitle] = useState('');
  const [internalText, setInternalText] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const activeMode = mode ?? internalMode;
  const currentTitle = textTitle ?? internalTitle;
  const currentText = textValue ?? internalText;

  const setActiveMode = (next: ContractInputMode) => {
    if (mode === undefined) setInternalMode(next);
    onModeChange?.(next);
  };

  const setCurrentTitle = (next: string) => {
    if (textTitle === undefined) setInternalTitle(next);
    onTextTitleChange?.(next);
  };

  const setCurrentText = (next: string) => {
    if (textValue === undefined) setInternalText(next);
    onTextValueChange?.(next);
  };

  const textStats = useMemo(() => {
    const trimmed = currentText.trim();
    return {
      chars: trimmed.length,
      words: trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0,
    };
  }, [currentText]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            {activeMode === 'file' ? 'Upload Contract' : 'Paste Contract Text'}
          </h2>
          <p className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC]">
            {activeMode === 'file'
              ? `PDF, DOCX, or TXT · Max ${maxFileSizeMb} MB`
              : `Paste or type contract text directly · Minimum ${minTextLength} characters`}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Contract input mode"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F5F7FC] dark:bg-[#070B1E] border border-[#E2E8F4] dark:border-[#1E2A4A]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'file'}
            disabled={disabled}
            onClick={() => setActiveMode('file')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#246BFD] dark:focus-visible:ring-[#19D5E8] ${
              activeMode === 'file'
                ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                : 'text-[#5A6786] dark:text-[#96A7CC] hover:text-[#0B1230] dark:hover:text-[#F1F5FD]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>File Upload</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'text'}
            disabled={disabled}
            onClick={() => setActiveMode('text')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#246BFD] dark:focus-visible:ring-[#19D5E8] ${
              activeMode === 'text'
                ? 'bg-white dark:bg-[#0F1738] text-[#246BFD] dark:text-[#19D5E8] shadow-xs font-semibold'
                : 'text-[#5A6786] dark:text-[#96A7CC] hover:text-[#0B1230] dark:hover:text-[#F1F5FD]'
            }`}
          >
            <AlignLeft className="w-3.5 h-3.5" />
            <span>Paste Text</span>
          </button>
        </div>
      </div>

      {activeMode === 'file' ? (
        <div className="space-y-4">
          <div
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label="Select or drop contract file"
            onDragOver={(e) => {
              if (disabled) return;
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (disabled) return;
              onFilesSelected?.(e.dataTransfer.files);
            }}
            onClick={() => {
              if (!disabled) fileInputRef.current?.click();
            }}
            onKeyDown={(e) => {
              if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`cursor-pointer border-2 border-dashed rounded-xl p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#246BFD] dark:focus-visible:ring-[#19D5E8] ${
              dragActive
                ? 'border-[#246BFD] bg-[#246BFD]/8 dark:border-[#19D5E8] dark:bg-[#19D5E8]/10'
                : 'border-[#D0DAEE] dark:border-[#1E2A4A] bg-[#F5F7FC]/60 dark:bg-[#070B1E]/50 hover:border-[#246BFD] dark:hover:border-[#19D5E8]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={accept}
              disabled={disabled}
              className="hidden"
              onChange={(e) => {
                onFilesSelected?.(e.target.files);
                e.target.value = '';
              }}
            />
            <UploadIllustration />
            <div className="mt-3">
              <p className="text-sm font-semibold text-[#0B1230] dark:text-[#F1F5FD]">
                Drop contract files here or click to browse
              </p>
              <p className="mt-1 text-xs text-[#5A6786] dark:text-[#96A7CC]">
                Supports PDF, DOCX, and plain-text agreements
              </p>
            </div>
          </div>

          {fileSlot}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label
              htmlFor="contract-input-title"
              className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC] mb-1.5"
            >
              Document Title (Optional)
            </label>
            <input
              id="contract-input-title"
              type="text"
              value={currentTitle}
              disabled={disabled}
              onChange={(e) => setCurrentTitle(e.target.value)}
              placeholder="e.g., Vendor MSA Draft"
              maxLength={120}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#246BFD] dark:focus-visible:ring-[#19D5E8]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="contract-input-text"
                className="block text-xs font-medium text-[#5A6786] dark:text-[#96A7CC]"
              >
                Contract Text
              </label>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                  {textStats.words.toLocaleString()} words · {textStats.chars.toLocaleString()} chars
                </span>
                {(currentTitle || currentText) && onClearText && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onClearText}
                    className="text-xs text-[#5A6786] hover:text-[#0B1230] dark:text-[#96A7CC] dark:hover:text-white whitespace-nowrap shrink-0"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <textarea
              id="contract-input-text"
              rows={10}
              value={currentText}
              disabled={disabled}
              onChange={(e) => setCurrentText(e.target.value)}
              placeholder={`Paste or type full contract text here (minimum ${minTextLength} characters)...`}
              className="w-full px-3.5 py-3 text-sm font-mono leading-relaxed rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-[#F5F7FC] dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#246BFD] dark:focus-visible:ring-[#19D5E8] resize-y min-h-[220px]"
            />
            {textStats.chars > 0 && textStats.chars < minTextLength && (
              <p className="mt-1.5 text-xs text-[#C4820A] dark:text-[#FBBF24]">
                Enter at least {minTextLength - textStats.chars} more character{minTextLength - textStats.chars === 1 ? '' : 's'} to run analysis.
              </p>
            )}
          </div>
        </div>
      )}

      {footerSlot}
    </div>
  );
}
