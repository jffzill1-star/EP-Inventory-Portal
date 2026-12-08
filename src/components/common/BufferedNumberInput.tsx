import React, { useState, useEffect } from 'react';

interface BufferedNumberInputProps {
  value: number;
  min: number;
  max: number;
  onCommit: (nextValue: number) => void;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
}

/**
 * Mobile- and desktop-friendly integer input that holds a local string draft while focused.
 * Prevents immediate clamping/snapping mid-keystroke so users can freely backspace, clear,
 * and type multi-digit numbers before committing on Blur or Enter.
 */
export const BufferedNumberInput: React.FC<BufferedNumberInputProps> = ({
  value,
  min,
  max,
  onCommit,
  className = '',
  ariaLabel,
  placeholder,
  disabled = false,
}) => {
  const [draft, setDraft] = useState<string>(String(Math.round(value)));
  const [isFocused, setIsFocused] = useState(false);

  // Sync draft from external updates (drag-resize, undo/redo, switching selected item) when unfocused
  useEffect(() => {
    if (!isFocused) {
      setDraft(String(Math.round(value)));
    }
  }, [value, isFocused]);

  const commitDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      // Empty submission cleanly restores the last valid value without mutating state
      setDraft(String(Math.round(value)));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) {
      setDraft(String(Math.round(value)));
      return;
    }
    const safeMin = Math.min(min, max);
    const safeMax = Math.max(min, max);
    const clamped = Math.max(safeMin, Math.min(safeMax, parsed));
    setDraft(String(clamped));
    if (clamped !== Math.round(value)) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      disabled={disabled}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      onFocus={() => {
        setIsFocused(true);
        setDraft(String(Math.round(value)));
      }}
      onChange={(e) => {
        // Keep only digits so users can freely clear to "" or type any multi-digit integer
        const digitsOnly = e.target.value.replace(/[^0-9]/g, '');
        setDraft(digitsOnly);
      }}
      onBlur={() => {
        setIsFocused(false);
        commitDraft(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft(draft);
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(String(Math.round(value)));
          setIsFocused(false);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
};
