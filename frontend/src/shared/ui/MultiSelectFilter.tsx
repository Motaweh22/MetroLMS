import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/shared/ui/Icon';

function normalizeArabicSearch(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

export interface MultiSelectOption {
  value: string;
  label: string;
}

export interface MultiSelectFilterProps {
  id?: string;
  values: string[];
  onChange: (values: string[]) => void;
  options: MultiSelectOption[];
  allLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export const MultiSelectFilter: React.FC<MultiSelectFilterProps> = ({
  id,
  values,
  onChange,
  options,
  allLabel = 'الكل',
  searchable = false,
  searchPlaceholder = 'ابحث...',
  disabled = false,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const updateCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const menuWidth = Math.max(rect.width, 220);
    const clampedLeft = Math.max(8, Math.min(rect.left, viewportW - menuWidth - 8));

    if (spaceBelow < 200 && spaceAbove > spaceBelow) {
      setCoords({
        bottom: viewportH - rect.top + 4,
        left: clampedLeft,
        width: menuWidth,
        maxHeight: Math.min(280, Math.max(120, spaceAbove)),
      });
    } else {
      setCoords({
        top: rect.bottom + 4,
        left: clampedLeft,
        width: menuWidth,
        maxHeight: Math.min(280, Math.max(120, spaceBelow)),
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      return;
    }
    updateCoords();
    window.addEventListener('scroll', updateCoords, true);
    window.addEventListener('resize', updateCoords);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    if (searchable) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    }
    return () => {
      window.removeEventListener('scroll', updateCoords, true);
      window.removeEventListener('resize', updateCoords);
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [isOpen, searchable, updateCoords]);

  const filteredOptions = useMemo(() => {
    if (!searchable || !searchQuery.trim()) return options;
    const q = normalizeArabicSearch(searchQuery);
    return options.filter((o) => normalizeArabicSearch(o.label).includes(q));
  }, [options, searchable, searchQuery]);

  const selectedSet = useMemo(() => new Set(values), [values]);

  const toggleValue = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(values.filter((v) => v !== val));
    } else {
      onChange([...values, val]);
    }
  };

  const displayLabel = useMemo(() => {
    if (values.length === 0) return allLabel;
    if (values.length === 1) {
      return options.find((o) => o.value === values[0])?.label ?? values[0];
    }
    const first = options.find((o) => o.value === values[0])?.label ?? values[0];
    return `${first} (+${values.length - 1})`;
  }, [allLabel, options, values]);

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 text-xs py-2 px-3 rounded-xl border bg-bg text-right transition ${
          isOpen
            ? 'border-primary ring-2 ring-primary/15'
            : values.length > 0
              ? 'border-primary/60 bg-primary-light/20'
              : 'border-border hover:border-primary/40'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span className={`truncate ${values.length > 0 ? 'font-semibold text-primary-dark' : 'text-text'}`}>
          {displayLabel}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {values.length > 1 && (
            <span className="inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-primary-dark text-white">
              {values.length}
            </span>
          )}
          <Icon
            name="chevronDown"
            size="sm"
            className={`text-text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {isOpen &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            style={{
              position: 'fixed',
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            className="bg-bg border border-border rounded-xl shadow-xl overflow-hidden flex flex-col"
          >
            {searchable && (
              <div className="p-2 border-b border-border/70 bg-bg-alt/40">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-bg text-text focus:outline-none focus:border-primary"
                />
              </div>
            )}

            <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/60 bg-bg-alt/30 text-[11px]">
              <button
                type="button"
                onClick={() => onChange([])}
                className={`font-semibold transition ${
                  values.length === 0 ? 'text-primary-dark' : 'text-text-muted hover:text-primary-dark'
                }`}
              >
                {allLabel}
              </button>
              {values.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-red-600 hover:underline font-semibold"
                >
                  مسح ({values.length})
                </button>
              )}
            </div>

            <div className="overflow-y-auto p-1" style={{ maxHeight: coords.maxHeight }}>
              {filteredOptions.length === 0 ? (
                <div className="py-4 text-center text-xs text-text-muted">لا توجد خيارات مطابقة</div>
              ) : (
                filteredOptions.map((opt) => {
                  const checked = selectedSet.has(opt.value);
                  return (
                    <label
                      key={opt.value}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer select-none transition ${
                        checked ? 'bg-primary-light/50 text-primary-dark font-semibold' : 'text-text hover:bg-bg-alt/60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleValue(opt.value)}
                        className="rounded border-border text-primary focus:ring-primary/20"
                      />
                      <span className="truncate">{opt.label}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default MultiSelectFilter;
