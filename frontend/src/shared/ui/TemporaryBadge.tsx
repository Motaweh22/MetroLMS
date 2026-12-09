import React from 'react';

interface TemporaryBadgeProps {
  isTemporary?: boolean | null;
  className?: string;
}

/**
 * Reusable badge indicating a temporary-contract internal employee ('مؤقت').
 * Renders nothing when `isTemporary` is false/undefined.
 */
export const TemporaryBadge: React.FC<TemporaryBadgeProps> = ({ isTemporary, className = '' }) => {
  if (!isTemporary) return null;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700/50 whitespace-nowrap ${className}`}
      title="موظف بعقد مؤقت"
    >
      مؤقت
    </span>
  );
};

export default TemporaryBadge;
