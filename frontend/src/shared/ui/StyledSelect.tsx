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

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface StyledSelectProps {
  id?: string;
  dataTestId?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  emptyMessage?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  hasError?: boolean;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  buttonClassName?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'text-xs py-1.5 px-2.5 rounded-lg',
  sm: 'text-xs py-2 px-3 rounded-xl',
  md: 'text-sm py-2 px-3 rounded-lg',
};

export const StyledSelect: React.FC<StyledSelectProps> = ({
  id,
  dataTestId,
  ariaLabel,
  value,
  onChange,
  options,
  placeholder = 'اختر...',
  emptyMessage = 'لا توجد خيارات متاحة',
  searchable = false,
  searchPlaceholder = 'ابحث...',
  disabled = false,
  hasError = false,
  size = 'md',
  className = '',
  buttonClassName = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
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
    const menuWidth = Math.max(rect.width, 160);
    const clampedLeft = Math.max(8, Math.min(rect.left, viewportW - menuWidth - 8));

    if (spaceBelow < 180 && spaceAbove > spaceBelow) {
      setCoords({
        bottom: viewportH - rect.top + 4,
        left: clampedLeft,
        width: menuWidth,
        maxHeight: Math.min(240, Math.max(120, spaceAbove)),
      });
    } else {
      setCoords({
        top: rect.bottom + 4,
        left: clampedLeft,
        width: menuWidth,
        maxHeight: Math.min(240, Math.max(120, spaceBelow)),
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      return;
    }
    updateCoords();
    if (searchable) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    };

    const handleScrollOrResize = (event: Event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) {
        return;
      }
      updateCoords();
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [isOpen, searchable, updateCoords]);

  const selectedOption = options.find((opt) => opt.value === value);

  const visibleOptions = useMemo(() => {
    if (!searchable || !searchQuery.trim()) return options;
    const normQuery = normalizeArabicSearch(searchQuery);
    return options.filter((opt) => normalizeArabicSearch(opt.label).includes(normQuery));
  }, [options, searchable, searchQuery]);

  const menu =
    isOpen && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            style={{
              position: 'fixed',
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              maxHeight: searchable ? Math.max(coords.maxHeight, 260) : coords.maxHeight,
              zIndex: 9999,
            }}
            className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-xl text-sm"
          >
            {searchable && (
              <div className="p-2 border-b border-border bg-surface shrink-0">
                <div className="relative">
                  <Icon
                    name="search"
                    size="sm"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setIsOpen(false);
                        triggerRef.current?.focus();
                      }
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full bg-bg text-text text-xs rounded-lg border border-border pr-8 pl-7 py-1.5 outline-none focus:border-primary"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="مسح البحث"
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text cursor-pointer"
                    >
                      <Icon name="close" size="sm" />
                    </button>
                  )}
                </div>
              </div>
            )}
            <ul role="listbox" className="overflow-y-auto py-1 flex-1">
              {visibleOptions.length === 0 ? (
                <li className="px-3 py-2 text-xs text-text-muted text-center">
                  {options.length === 0 ? emptyMessage : 'لا توجد نتائج مطابقة'}
                </li>
              ) : (
                visibleOptions.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <li key={`${opt.value}__${opt.label}`} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        disabled={opt.disabled}
                        onClick={() => {
                          if (opt.disabled) return;
                          onChange(opt.value);
                          setIsOpen(false);
                        }}
                        className={`w-full text-right px-3 py-2 text-xs sm:text-sm flex items-center justify-between gap-2 transition-colors ${
                          opt.disabled
                            ? 'text-text-muted/50 cursor-not-allowed'
                            : isSelected
                            ? 'bg-primary/10 text-primary font-semibold cursor-pointer'
                            : 'text-text hover:bg-bg cursor-pointer'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {isSelected && <Icon name="check" size="sm" className="text-primary shrink-0" />}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body
        )
      : null;

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      <button
        ref={triggerRef}
        id={id}
        data-testid={dataTestId}
        aria-label={ariaLabel}
        type="button"
        role="combobox"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setIsOpen(false);
        }}
        className={`w-full bg-bg border transition-colors outline-none flex items-center justify-between gap-2 text-right ${
          SIZE_CLASSES[size]
        } ${
          hasError
            ? 'border-danger focus:border-danger ring-1 ring-danger'
            : isOpen
            ? 'border-primary ring-2 ring-primary/20'
            : 'border-border focus:border-primary hover:border-primary/50'
        } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'} ${buttonClassName}`}
      >
        <span className={`truncate ${selectedOption ? 'text-text' : 'text-text-muted'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <Icon
          name="chevronDown"
          size="sm"
          className={`text-text-muted shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-primary' : ''
          }`}
        />
      </button>
      {menu}
    </div>
  );
};

export default StyledSelect;
