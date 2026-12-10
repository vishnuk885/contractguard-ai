import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlignLeft, Upload } from 'lucide-react';
import { formatNumber } from '../i18n/formatters.ts';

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

function UploadDropIcon() {
  return (
    <div className="mx-auto w-12 h-12 rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] flex items-center justify-center">
      <Upload className="w-5 h-5 text-[var(--cg-ac)]" />
    </div>
  );
}

export function ContractInput({
  mode,
  onModeChange,
  accept = '.pdf,.docx,.doc,.txt',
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
  const { t, i18n } = useTranslation();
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
          <h2 className="text-xl font-display font-bold text-[var(--cg-fg)]">
            {activeMode === 'file' ? t('upload.fileUploadTab') : t('upload.pasteTextTab')}
          </h2>
          <p className="mt-1 text-xs text-[var(--cg-mu)]">
            {activeMode === 'file'
              ? `${t('upload.supportedFormats')} (${maxFileSizeMb} MB)`
              : t('upload.pasteTextPlaceholder')}
          </p>
        </div>

        <div
          role="tablist"
          aria-label={t('upload.title')}
          className="inline-flex items-center gap-1 p-1 rounded-[var(--cg-radius)] bg-[var(--cg-bg)] border border-[var(--cg-bd)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'file'}
            disabled={disabled}
            onClick={() => setActiveMode('file')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cg-ac)] ${
              activeMode === 'file'
                ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] border border-[var(--cg-bd)] font-semibold'
                : 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t('upload.fileUploadTab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'text'}
            disabled={disabled}
            onClick={() => setActiveMode('text')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cg-ac)] ${
              activeMode === 'text'
                ? 'bg-[var(--cg-bg2)] text-[var(--cg-ac)] border border-[var(--cg-bd)] font-semibold'
                : 'text-[var(--cg-mu)] hover:text-[var(--cg-fg)]'
            }`}
          >
            <AlignLeft className="w-3.5 h-3.5" />
            <span>{t('upload.pasteTextTab')}</span>
          </button>
        </div>
      </div>

      {activeMode === 'file' ? (
        <div className="space-y-4">
          <div
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label={t('upload.dropzoneTitle')}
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
            className={`cursor-pointer border-2 border-dashed rounded-[var(--cg-radius)] p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cg-ac)] ${
              dragActive
                ? 'border-[var(--cg-ac)] bg-[var(--cg-mdb)]/40'
                : 'border-[var(--cg-bd)] bg-[var(--cg-bg)] hover:border-[var(--cg-ac)]'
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
            <UploadDropIcon />
            <div className="mt-3">
              <p className="text-sm font-semibold text-[var(--cg-fg)]">
                {t('upload.dropzoneTitle')}
              </p>
              <p className="mt-1 text-xs text-[var(--cg-mu)]">
                {t('upload.dropzoneSubtitle')}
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
              className="block text-xs font-medium text-[var(--cg-mu)] mb-1.5"
            >
              {t('upload.pasteTitleLabel')} ({t('common.optional')})
            </label>
            <input
              id="contract-input-title"
              type="text"
              value={currentTitle}
              disabled={disabled}
              onChange={(e) => setCurrentTitle(e.target.value)}
              placeholder={t('upload.pasteTitlePlaceholder')}
              maxLength={120}
              className="w-full px-3 py-2 text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cg-ac)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="contract-input-text"
                className="block text-xs font-medium text-[var(--cg-mu)]"
              >
                {t('upload.pasteTextLabel')}
              </label>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-[var(--cg-mu)] tabular-nums">
                  {t('upload.wordCount', { count: formatNumber(textStats.words, i18n.language) as any })} ·{' '}
                  {t('upload.charCount', { count: formatNumber(textStats.chars, i18n.language) as any })}
                </span>
                {(currentTitle || currentText) && onClearText && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onClearText}
                    className="text-xs text-[var(--cg-mu)] hover:text-[var(--cg-fg)] whitespace-nowrap shrink-0"
                  >
                    {t('common.reset')}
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
              placeholder={t('upload.pasteTextPlaceholder')}
              className="w-full px-3.5 py-3 text-sm font-mono leading-relaxed rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-doc)] text-[var(--cg-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cg-ac)] resize-y min-h-[220px]"
            />
            {textStats.chars > 0 && textStats.chars < minTextLength && (
              <p className="mt-1.5 text-xs text-[var(--cg-md)]">
                {t('errors.DOCUMENT_TEXT_TOO_SHORT')} ({textStats.chars}/{minTextLength})
              </p>
            )}
          </div>
        </div>
      )}

      {footerSlot}
    </div>
  );
}
