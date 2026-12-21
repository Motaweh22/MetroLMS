import React from 'react';
import { Icon } from '@/shared/ui/Icon';
import { StyledSelect } from './StyledSelect';
import {
  POSTGRADUATE_DEGREE_LABELS_AR,
  type PostgraduateDegreeItem,
  type PostgraduateDegreeType,
} from '@/core/user-management/types';

export interface PrimaryQualificationValue {
  degreeType: string;
  specialization: string;
  institution: string;
  year: string;
}

export const EMPTY_PRIMARY_QUALIFICATION: PrimaryQualificationValue = {
  degreeType: '',
  specialization: '',
  institution: '',
  year: '',
};

export const PRIMARY_QUALIFICATION_TYPES: string[] = [
  'بكالوريوس',
  'ليسانس',
  'دبلوم فوق متوسط / معهد فني',
  'دبلوم فني / متوسط',
  'ثانوية عامة / أزهرية',
  'أخرى',
];

export function formatPrimaryQualification(val: PrimaryQualificationValue): string {
  const deg = val.degreeType.trim();
  const spec = val.specialization.trim();
  const inst = val.institution.trim();
  const yr = val.year.trim();
  if (!deg && !spec && !inst && !yr) return '';
  const main = [deg, spec].filter(Boolean).join(' ');
  const parts = [main];
  if (inst) parts.push(`— ${inst}`);
  if (yr) parts.push(`(${yr})`);
  return parts.join(' ').trim();
}

const LEGACY_DEGREE_PREFIX_MAP: Array<{ prefix: string; degreeType: string }> = [
  { prefix: 'دبلوم فوق متوسط / معهد فني', degreeType: 'دبلوم فوق متوسط / معهد فني' },
  { prefix: 'دبلوم فوق متوسط', degreeType: 'دبلوم فوق متوسط / معهد فني' },
  { prefix: 'معهد فني', degreeType: 'دبلوم فوق متوسط / معهد فني' },
  { prefix: 'فوق متوسط', degreeType: 'دبلوم فوق متوسط / معهد فني' },
  { prefix: 'دبلوم فني / متوسط', degreeType: 'دبلوم فني / متوسط' },
  { prefix: 'دبلوم فني', degreeType: 'دبلوم فني / متوسط' },
  { prefix: 'دبلوم متوسط', degreeType: 'دبلوم فني / متوسط' },
  { prefix: 'ثانوية عامة / أزهرية', degreeType: 'ثانوية عامة / أزهرية' },
  { prefix: 'ثانوية عامة', degreeType: 'ثانوية عامة / أزهرية' },
  { prefix: 'ثانوية أزهرية', degreeType: 'ثانوية عامة / أزهرية' },
  { prefix: 'بكالوريوس', degreeType: 'بكالوريوس' },
  { prefix: 'ليسانس', degreeType: 'ليسانس' },
  { prefix: 'دبلوم', degreeType: 'دبلوم فني / متوسط' },
  { prefix: 'أخرى', degreeType: 'أخرى' },
];

export function parsePrimaryQualification(raw: string | undefined | null): PrimaryQualificationValue {
  const clean = (raw || '').trim();
  if (!clean) return { ...EMPTY_PRIMARY_QUALIFICATION };

  // Match structured format: "<deg> <spec> — <inst> (<year>)"
  let remaining = clean;
  let year = '';
  const yearMatch = remaining.match(/\s*\((\d{4})\)\s*$/);
  if (yearMatch) {
    year = yearMatch[1];
    remaining = remaining.slice(0, yearMatch.index).trim();
  }

  let institution = '';
  const dashIdx = remaining.lastIndexOf('—');
  if (dashIdx !== -1) {
    institution = remaining.slice(dashIdx + 1).trim();
    remaining = remaining.slice(0, dashIdx).trim();
  }

  let degreeType = '';
  let specialization = remaining;
  for (const { prefix, degreeType: mappedType } of LEGACY_DEGREE_PREFIX_MAP) {
    if (
      remaining === prefix ||
      remaining.startsWith(`${prefix} `) ||
      remaining.startsWith(`${prefix}-`) ||
      remaining.startsWith(`${prefix}–`) ||
      remaining.startsWith(`${prefix}:`)
    ) {
      degreeType = mappedType;
      specialization = remaining
        .slice(prefix.length)
        .replace(/^[\s\-–—:]+/, '')
        .trim();
      break;
    }
  }

  // Fallback for legacy/imported values such as "إعدادية", "ابتدائية", "غير محدد"
  if (!degreeType && remaining) {
    degreeType = 'أخرى';
    specialization = remaining;
  }

  return { degreeType, specialization, institution, year };
}

export function validatePrimaryQualification(
  val: PrimaryQualificationValue,
  options?: { allowPartialLegacy?: boolean }
): string | null {
  const allowPartialLegacy = Boolean(options?.allowPartialLegacy);
  if (allowPartialLegacy) {
    if (!val.degreeType.trim() && !val.specialization.trim()) {
      return 'يرجى اختيار نوع المؤهل الدراسي أو إدخال التخصص';
    }
    if (val.year.trim() && !/^\d{4}$/.test(val.year.trim())) {
      return 'يرجى إدخال سنة التخرج بشكل صحيح (4 أرقام) أو تركها فارغة';
    }
    return null;
  }
  if (!val.degreeType.trim()) return 'يرجى اختيار نوع المؤهل الدراسي';
  if (!val.specialization.trim()) return 'يرجى إدخال التخصص / مجال الدراسة';
  if (!val.institution.trim()) return 'يرجى إدخال الجامعة / المعهد / الجهة';
  if (!/^\d{4}$/.test(val.year.trim())) return 'يرجى إدخال سنة التخرج (4 أرقام)';
  return null;
}

export function validatePostgraduateDegrees(degrees: PostgraduateDegreeItem[]): string | null {
  for (let i = 0; i < degrees.length; i++) {
    const d = degrees[i];
    const label = POSTGRADUATE_DEGREE_LABELS_AR[d.degreeType] || 'المؤهل';
    if (!d.title.trim()) return `يرجى إدخال التخصص في ${label} رقم ${i + 1}`;
    if (!(d.institution || '').trim()) return `يرجى إدخال الجامعة / الجهة في ${label} رقم ${i + 1}`;
    if (!/^\d{4}$/.test((d.year || '').trim())) return `يرجى إدخال السنة (4 أرقام) في ${label} رقم ${i + 1}`;
  }
  return null;
}

const INPUT_BASE =
  'w-full bg-bg text-text text-sm rounded-lg border py-2 px-3 transition-colors outline-none';

function fieldClass(hasError?: boolean, extra = ''): string {
  return `${INPUT_BASE} ${
    hasError ? 'border-danger focus:border-danger ring-1 ring-danger' : 'border-border focus:border-primary'
  } ${extra}`.trim();
}

export interface PrimaryQualificationFieldsProps {
  value: PrimaryQualificationValue;
  onChange: (next: PrimaryQualificationValue) => void;
  disabled?: boolean;
  error?: string;
  testIdPrefix?: string;
  optionalDetails?: boolean;
}

export const PrimaryQualificationFields: React.FC<PrimaryQualificationFieldsProps> = ({
  value,
  onChange,
  disabled = false,
  error,
  testIdPrefix = 'primary-qual',
  optionalDetails = false,
}) => {
  const showFieldErr = Boolean(error);
  return (
    <div className="space-y-2">
      <div className="text-xs font-semibold text-text">
        المؤهل الدراسي الأساسي <span className="text-danger" aria-hidden="true">*</span>
      </div>
      <div className="p-3 rounded-xl border border-border bg-bg/50 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-3 flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-text-muted">
            نوع المؤهل <span className="text-danger">*</span>
          </label>
          <StyledSelect
            size="sm"
            dataTestId={`${testIdPrefix}-degree-select`}
            disabled={disabled}
            hasError={showFieldErr && !value.degreeType.trim()}
            value={value.degreeType}
            placeholder="اختر نوع المؤهل"
            onChange={(val) => onChange({ ...value, degreeType: val })}
            options={PRIMARY_QUALIFICATION_TYPES.map((t) => ({ value: t, label: t }))}
          />
        </div>

        <div className="sm:col-span-4 flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-text-muted">
            التخصص / مجال الدراسة{' '}
            {optionalDetails ? (
              <span className="font-normal">(اختياري)</span>
            ) : (
              <span className="text-danger">*</span>
            )}
          </label>
          <input
            type="text"
            required={!optionalDetails}
            disabled={disabled}
            data-testid={`${testIdPrefix}-specialization-input`}
            value={value.specialization}
            onChange={(e) => onChange({ ...value, specialization: e.target.value })}
            placeholder="مثال: هندسة القوى الكهربائية"
            className={fieldClass(showFieldErr && !optionalDetails && !value.specialization.trim())}
          />
        </div>

        <div className="sm:col-span-3 flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-text-muted">
            الجامعة / الجهة{' '}
            {optionalDetails ? (
              <span className="font-normal">(اختياري)</span>
            ) : (
              <span className="text-danger">*</span>
            )}
          </label>
          <input
            type="text"
            required={!optionalDetails}
            disabled={disabled}
            data-testid={`${testIdPrefix}-institution-input`}
            value={value.institution}
            onChange={(e) => onChange({ ...value, institution: e.target.value })}
            placeholder="مثال: جامعة القاهرة"
            className={fieldClass(showFieldErr && !optionalDetails && !value.institution.trim())}
          />
        </div>

        <div className="sm:col-span-2 flex flex-col gap-1">
          <label className="text-[11px] font-semibold text-text-muted">
            السنة{' '}
            {optionalDetails ? (
              <span className="font-normal">(اختياري)</span>
            ) : (
              <span className="text-danger">*</span>
            )}
          </label>
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            dir="ltr"
            required={!optionalDetails}
            disabled={disabled}
            data-testid={`${testIdPrefix}-year-input`}
            value={value.year}
            onChange={(e) =>
              onChange({ ...value, year: e.target.value.replace(/\D/g, '').slice(0, 4) })
            }
            placeholder="2020"
            className={fieldClass(
              showFieldErr &&
                ((!optionalDetails && !/^\d{4}$/.test(value.year.trim())) ||
                  (optionalDetails && Boolean(value.year.trim()) && !/^\d{4}$/.test(value.year.trim()))),
              'text-center'
            )}
          />
        </div>
      </div>
      {error && <span className="text-[11px] text-danger block">{error}</span>}
    </div>
  );
};

export interface PostgraduateDegreesEditorProps {
  value: PostgraduateDegreeItem[];
  onChange: (next: PostgraduateDegreeItem[]) => void;
  disabled?: boolean;
  error?: string;
  testIdPrefix?: string;
}

export const PostgraduateDegreesEditor: React.FC<PostgraduateDegreesEditorProps> = ({
  value,
  onChange,
  disabled = false,
  error,
  testIdPrefix = 'postgrad',
}) => {
  const showFieldErr = Boolean(error);

  const handleAdd = (degreeType: PostgraduateDegreeType) => {
    onChange([...value, { degreeType, title: '', institution: '', year: '' }]);
  };

  const handleUpdate = (idx: number, patch: Partial<PostgraduateDegreeItem>) => {
    const next = value.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    onChange(next);
  };

  const handleRemove = (idx: number) => {
    onChange(value.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-3 pt-3 border-t border-border/70" data-testid={`${testIdPrefix}-editor`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold text-text block">
            الدراسات العليا (ماجستير / دكتوراه){' '}
            <span className="text-text-muted font-normal">(اختياري — يمكن إضافة أكثر من مؤهل)</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleAdd('masters')}
            data-testid={`${testIdPrefix}-add-masters-btn`}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 transition-colors inline-flex items-center gap-1 cursor-pointer font-semibold disabled:opacity-50"
          >
            <Icon name="plus" size="sm" />
            <span>إضافة ماجستير</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleAdd('phd')}
            data-testid={`${testIdPrefix}-add-phd-btn`}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 transition-colors inline-flex items-center gap-1 cursor-pointer font-semibold disabled:opacity-50"
          >
            <Icon name="plus" size="sm" />
            <span>إضافة دكتوراه</span>
          </button>
        </div>
      </div>

      {value.length > 0 && (
        <div className="space-y-2.5">
          {value.map((deg, idx) => (
            <div
              key={idx}
              data-testid={`${testIdPrefix}-row-${idx}`}
              className="p-3 rounded-xl border border-border bg-bg/50 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
            >
              <div className="sm:col-span-3 flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-text-muted">
                  الدرجة العلمية <span className="text-danger">*</span>
                </label>
                <StyledSelect
                  size="sm"
                  disabled={disabled}
                  value={deg.degreeType}
                  onChange={(val) =>
                    handleUpdate(idx, { degreeType: val as PostgraduateDegreeType })
                  }
                  options={[
                    { value: 'masters', label: POSTGRADUATE_DEGREE_LABELS_AR.masters },
                    { value: 'phd', label: POSTGRADUATE_DEGREE_LABELS_AR.phd },
                  ]}
                />
              </div>

              <div className="sm:col-span-4 flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-text-muted">
                  التخصص / مجال الدراسة <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  required
                  disabled={disabled}
                  value={deg.title}
                  onChange={(e) => handleUpdate(idx, { title: e.target.value })}
                  placeholder={
                    deg.degreeType === 'phd'
                      ? 'مثال: هندسة القوى الكهربائية'
                      : 'مثال: إدارة الأعمال (MBA)'
                  }
                  data-testid={`${testIdPrefix}-title-${idx}`}
                  className={fieldClass(showFieldErr && !deg.title.trim())}
                />
              </div>

              <div className="sm:col-span-3 flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-text-muted">
                  الجامعة / الجهة <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  required
                  disabled={disabled}
                  value={deg.institution || ''}
                  onChange={(e) => handleUpdate(idx, { institution: e.target.value })}
                  placeholder="مثال: جامعة القاهرة"
                  data-testid={`${testIdPrefix}-institution-${idx}`}
                  className={fieldClass(showFieldErr && !(deg.institution || '').trim())}
                />
              </div>

              <div className="sm:col-span-2 flex items-end gap-1.5">
                <div className="flex-1 flex flex-col gap-1">
                  <label className="text-[11px] font-semibold text-text-muted">
                    السنة <span className="text-danger">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    dir="ltr"
                    required
                    disabled={disabled}
                    value={deg.year || ''}
                    onChange={(e) =>
                      handleUpdate(idx, { year: e.target.value.replace(/\D/g, '').slice(0, 4) })
                    }
                    placeholder="2024"
                    data-testid={`${testIdPrefix}-year-${idx}`}
                    className={fieldClass(
                      showFieldErr && !/^\d{4}$/.test((deg.year || '').trim()),
                      'text-center'
                    )}
                  />
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleRemove(idx)}
                  aria-label="حذف المؤهل"
                  data-testid={`${testIdPrefix}-remove-${idx}`}
                  className="p-2 rounded-lg text-danger hover:bg-danger-light transition-colors cursor-pointer shrink-0"
                >
                  <Icon name="trash" size="sm" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {error && <span className="text-[11px] text-danger block">{error}</span>}
    </div>
  );
};

export default PostgraduateDegreesEditor;
