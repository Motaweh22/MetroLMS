import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/core/api/apiClient';
import { Alert } from '@/shared/ui/Alert';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card, CardContent } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { MultiSelectFilter } from '@/shared/ui/MultiSelectFilter';
import { StyledSelect } from '@/shared/ui/StyledSelect';
import { TemporaryBadge } from '@/shared/ui/TemporaryBadge';

interface CatalogOption {
  id: number;
  nameAr?: string;
  name?: string;
  sectorId?: number | null;
  departmentId?: number | null;
}

interface WorkforceRowDTO {
  id: string;
  employeeNumber: string;
  name: string;
  registrationType: string;
  isTemporary: boolean;
  isTemporaryLabel: string;
  hasMissingEssential?: boolean;
  jobTitle: string;
  leadershipTitle: string;
  sectorId: number | null;
  sector: string;
  departmentId: number | null;
  department: string;
  metroLine: string;
  gender: string;
  genderLabel: string;
  dateOfBirth: string;
  age?: number | '';
  appointmentDate: string;
  tenureYears: string;
  expectedRetirementDate: string;
  educationalQualification: string;
  coursesCount: number;
  coursesDetails?: Array<{
    title: string;
    startDate: string;
    endDate: string;
    resultStatus?: 'passed' | 'failed' | 'in_progress';
    resultLabel?: string;
  }>;
  phone: string;
  nationalId: string;
  email: string;
  status: 'active' | 'suspended';
  statusLabel: string;
}

interface WorkforceResponseDTO {
  currentYear: number;
  selectedHireYear?: number;
  selectedRetireYear?: number;
  selectedAgeYear?: number;
  kpis: {
    total: number;
    activeCount: number;
    suspendedCount: number;
    temporaryCount: number;
    hiredThisYearCount: number;
    retiringThisYearCount: number;
    missingRetirementCount: number;
    averageAge?: number | null;
    minAge?: number | null;
    maxAge?: number | null;
  };
  retireYears: number[];
  hireYears?: number[];
  ageYears?: number[];
  leadershipTitles?: string[];
  sectorBreakdown?: Array<{ key: string; label: string; count: number }>;
  departmentBreakdown?: Array<{ key: string; label: string; count: number }>;
  missingCounts?: {
    any: number;
    sector: number;
    department: number;
    metroLine: number;
    jobTitle: number;
    employeeNumber: number;
    educationalQualification: number;
    complete: number;
  };
  rows: WorkforceRowDTO[];
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

interface ColumnDef {
  key: keyof WorkforceRowDTO;
  label: string;
  sortable?: boolean;
  sortKey?: string;
}

const COLUMNS: ColumnDef[] = [
  { key: 'employeeNumber', label: 'الرقم الوظيفي', sortable: true, sortKey: 'employeeNumber' },
  { key: 'name', label: 'الاسم الكامل', sortable: true, sortKey: 'name' },
  { key: 'jobTitle', label: 'المسمى الوظيفي' },
  { key: 'leadershipTitle', label: 'الصفة القيادية', sortable: true, sortKey: 'leadershipTitle' },
  { key: 'sector', label: 'القطاع' },
  { key: 'department', label: 'الإدارة العامة' },
  { key: 'metroLine', label: 'الخط' },
  { key: 'genderLabel', label: 'النوع' },
  { key: 'dateOfBirth', label: 'تاريخ الميلاد', sortable: true, sortKey: 'dateOfBirth' },
  { key: 'age', label: 'العمر', sortable: true, sortKey: 'age' },
  { key: 'appointmentDate', label: 'تاريخ التعيين', sortable: true, sortKey: 'appointmentDate' },
  { key: 'tenureYears', label: 'سنوات الخدمة' },
  { key: 'expectedRetirementDate', label: 'التقاعد المتوقع', sortable: true, sortKey: 'expectedRetirementDate' },
  { key: 'educationalQualification', label: 'المؤهل الدراسي' },
  { key: 'coursesCount', label: 'عدد الدورات', sortable: true, sortKey: 'coursesCount' },
  { key: 'coursesDetails', label: 'الدورات وتواريخها' },
  { key: 'phone', label: 'الهاتف' },
  { key: 'nationalId', label: 'الرقم القومي' },
  { key: 'email', label: 'البريد الإلكتروني' },
  { key: 'statusLabel', label: 'الحالة', sortable: true, sortKey: 'status' },
];

type PresetKey = 'basic' | 'retirement' | 'qualifications' | 'contact' | 'all' | 'custom';

const PRESETS: Record<Exclude<PresetKey, 'custom'>, Array<keyof WorkforceRowDTO>> = {
  basic: ['employeeNumber', 'name', 'jobTitle', 'leadershipTitle', 'sector', 'department', 'metroLine', 'statusLabel'],
  retirement: ['employeeNumber', 'name', 'sector', 'jobTitle', 'dateOfBirth', 'appointmentDate', 'tenureYears', 'expectedRetirementDate', 'statusLabel'],
  qualifications: ['employeeNumber', 'name', 'jobTitle', 'sector', 'educationalQualification', 'coursesCount', 'coursesDetails', 'statusLabel'],
  contact: ['employeeNumber', 'name', 'phone', 'nationalId', 'email', 'sector', 'statusLabel'],
  all: COLUMNS.map((c) => c.key),
};

const ESSENTIAL_TABLE_COLS = new Set<keyof WorkforceRowDTO>([
  'employeeNumber',
  'name',
  'jobTitle',
  'sector',
  'department',
  'metroLine',
  'genderLabel',
  'dateOfBirth',
  'age',
  'appointmentDate',
  'tenureYears',
  'expectedRetirementDate',
  'educationalQualification',
  'phone',
  'nationalId',
  'statusLabel',
]);

const STORAGE_KEY = 'metrolms_workforce_columns_v1';

const AnimatedNumber: React.FC<{
  value: number;
  decimals?: number;
  durationMs?: number;
}> = ({ value, decimals = 0, durationMs = 700 }) => {
  const [displayValue, setDisplayValue] = useState(0);
  const currentRef = useRef(0);

  useEffect(() => {
    const startValue = currentRef.current;
    const targetValue = Number.isFinite(value) ? value : 0;
    if (startValue === targetValue) return;

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = startValue + (targetValue - startValue) * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        currentRef.current = targetValue;
        setDisplayValue(targetValue);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  if (decimals > 0) {
    return <>{displayValue.toFixed(decimals)}</>;
  }
  return <>{Math.round(displayValue).toLocaleString('en-US')}</>;
};

export const WorkforceDirectoryPage: React.FC = () => {
  const navigate = useNavigate();

  const [kpi, setKpi] = useState<'all' | 'hiredThisYear' | 'retiringThisYear'>('all');
  const [hireYear, setHireYear] = useState('');
  const [kpiRetireYear, setKpiRetireYear] = useState('');
  const [kpiAgeYear, setKpiAgeYear] = useState('');
  const [search, setSearch] = useState('');
  const [sectorIds, setSectorIds] = useState<string[]>([]);
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [jobTitleIds, setJobTitleIds] = useState<string[]>([]);
  const [leadershipTitles, setLeadershipTitles] = useState<string[]>([]);
  const [metroLineIds, setMetroLineIds] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [gender, setGender] = useState('all');
  const [retireYear, setRetireYear] = useState('all');
  const [retireFromYear, setRetireFromYear] = useState('all');
  const [retireToYear, setRetireToYear] = useState('all');
  const [trainingFilter, setTrainingFilter] = useState('all');
  const [missingData, setMissingData] = useState<string[]>([]);

  const [sortBy, setSortBy] = useState('id');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [canScrollHorizontally, setCanScrollHorizontally] = useState(false);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableElRef = useRef<HTMLTableElement | null>(null);
  const [colsMenuOpen, setColsMenuOpen] = useState(false);
  const [colsMenuPos, setColsMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 420,
  });
  const colsMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const colsMenuPopoverRef = useRef<HTMLDivElement | null>(null);

  const updatePopoverPosition = useCallback(() => {
    const btn = colsMenuBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popW = Math.min(440, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - popW, window.innerWidth - popW - 12));
    setColsMenuPos({
      top: rect.bottom + 8,
      left,
      width: popW,
    });
  }, []);

  useEffect(() => {
    if (!colsMenuOpen) return;
    updatePopoverPosition();
    const handleOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        colsMenuBtnRef.current?.contains(t) ||
        colsMenuPopoverRef.current?.contains(t)
      ) {
        return;
      }
      setColsMenuOpen(false);
    };
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.removeEventListener('resize', updatePopoverPosition);
      window.removeEventListener('scroll', updatePopoverPosition, true);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [colsMenuOpen, updatePopoverPosition]);

  const [preset, setPreset] = useState<PresetKey>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return 'custom';
    } catch {
      // ignore storage failures
    }
    return 'basic';
  });
  const [visibleCols, setVisibleCols] = useState<Set<keyof WorkforceRowDTO>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return new Set(parsed as Array<keyof WorkforceRowDTO>);
        }
      }
    } catch {
      // ignore storage failures
    }
    return new Set(PRESETS.basic);
  });

  const [sectors, setSectors] = useState<CatalogOption[]>([]);
  const [departments, setDepartments] = useState<CatalogOption[]>([]);
  const [jobTitles, setJobTitles] = useState<CatalogOption[]>([]);
  const [metroLines, setMetroLines] = useState<CatalogOption[]>([]);

  const [data, setData] = useState<WorkforceResponseDTO | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      apiClient<{ sectors?: CatalogOption[] }>('/api/admin/organization/sectors'),
      apiClient<{ departments?: CatalogOption[] }>('/api/admin/organization/departments'),
      apiClient<{ jobTitles?: CatalogOption[] }>('/api/admin/organization/job-titles'),
      apiClient<{ metroLines?: CatalogOption[] }>('/api/admin/organization/metro-lines'),
    ]).then(([secRes, deptRes, jobRes, lineRes]) => {
      if (!active) return;
      if (secRes.status === 'fulfilled') setSectors(secRes.value.sectors || []);
      if (deptRes.status === 'fulfilled') setDepartments(deptRes.value.departments || []);
      if (jobRes.status === 'fulfilled') setJobTitles(jobRes.value.jobTitles || []);
      if (lineRes.status === 'fulfilled') setMetroLines(lineRes.value.metroLines || []);
    });
    return () => {
      active = false;
    };
  }, []);

  const filteredDepartments = useMemo(() => {
    const namedDepts = departments.filter((d) => (d.nameAr || d.name || '').trim() !== 'غير محدد');
    const numericSectors = sectorIds.filter((id) => /^\d+$/.test(id));
    if (numericSectors.length === 0) {
      return namedDepts;
    }
    return namedDepts.filter((d) => numericSectors.includes(String(d.sectorId ?? '')));
  }, [departments, sectorIds]);

  const buildQueryString = useCallback(
    (includePaging = true) => {
      const params = new URLSearchParams();
      if (kpi !== 'all') params.set('kpi', kpi);
      if (hireYear) params.set('hireYear', hireYear);
      if (kpiRetireYear) params.set('kpiRetireYear', kpiRetireYear);
      if (kpiAgeYear) params.set('kpiAgeYear', kpiAgeYear);
      if (search.trim()) params.set('search', search.trim());
      sectorIds.forEach((v) => params.append('sectorId', v));
      departmentIds.forEach((v) => params.append('departmentId', v));
      jobTitleIds.forEach((v) => params.append('jobTitleId', v));
      leadershipTitles.forEach((v) => params.append('leadershipTitle', v));
      metroLineIds.forEach((v) => params.append('metroLineId', v));
      statusFilters.forEach((v) => params.append('statusFilter', v));
      if (gender !== 'all') params.set('gender', gender);
      if (retireYear === '__missing__') {
        params.set('retireYear', '__missing__');
      } else {
        if (retireFromYear !== 'all') params.set('retireFromYear', retireFromYear);
        if (retireToYear !== 'all') params.set('retireToYear', retireToYear);
      }
      if (trainingFilter !== 'all') params.set('trainingFilter', trainingFilter);
      missingData.forEach((v) => params.append('missingData', v));
      params.set('sortBy', sortBy);
      params.set('sortDir', sortDir);
      if (includePaging) {
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
      }
      return params.toString();
    },
    [kpi, hireYear, kpiRetireYear, kpiAgeYear, search, sectorIds, departmentIds, jobTitleIds, leadershipTitles, metroLineIds, statusFilters, gender, retireYear, retireFromYear, retireToYear, trainingFilter, missingData, sortBy, sortDir, page, pageSize]
  );

  const fetchWorkforce = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient<WorkforceResponseDTO>(`/api/admin/workforce-directory?${buildQueryString(true)}`);
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات القوى العاملة من الخادم');
    } finally {
      setIsLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    fetchWorkforce();
  }, [fetchWorkforce]);

  useEffect(() => {
    const wrap = tableScrollRef.current;
    const tbl = tableElRef.current;
    if (!wrap || !tbl) return;
    const checkOverflow = () => {
      setCanScrollHorizontally(tbl.scrollWidth > wrap.clientWidth + 4);
    };
    checkOverflow();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(checkOverflow) : null;
    ro?.observe(wrap);
    ro?.observe(tbl);
    window.addEventListener('resize', checkOverflow);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', checkOverflow);
    };
  }, [data, visibleCols]);

  const scrollTableBy = (delta: number) => {
    tableScrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const activeColumns = useMemo(() => COLUMNS.filter((c) => visibleCols.has(c.key)), [visibleCols]);

  const applyPreset = (p: Exclude<PresetKey, 'custom'>) => {
    setPreset(p);
    const next = new Set(PRESETS[p]);
    setVisibleCols(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // ignore
    }
  };

  const toggleColumn = (key: keyof WorkforceRowDTO) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size <= 1) return prev;
        next.delete(key);
      } else {
        next.add(key);
      }
      setPreset('custom');
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleReset = () => {
    setKpi('all');
    setHireYear('');
    setKpiRetireYear('');
    setKpiAgeYear('');
    setSearch('');
    setSectorIds([]);
    setDepartmentIds([]);
    setJobTitleIds([]);
    setLeadershipTitles([]);
    setMetroLineIds([]);
    setStatusFilters([]);
    setGender('all');
    setRetireYear('all');
    setRetireFromYear('all');
    setRetireToYear('all');
    setTrainingFilter('all');
    setMissingData([]);
    setSortBy('id');
    setSortDir('asc');
    setPage(1);
  };

  const handleSort = (colSortKey?: string) => {
    if (!colSortKey) return;
    if (sortBy === colSortKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(colSortKey);
      setSortDir(colSortKey === 'leadershipTitle' || colSortKey === 'coursesCount' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const handleExportCsv = () => {
    const qs = buildQueryString(false);
    const colsParam = encodeURIComponent(activeColumns.map((c) => c.key).join(','));
    window.open(`/api/admin/workforce-directory/export?${qs}&columns=${colsParam}`, '_blank', 'noopener');
  };

  const activeFiltersCount = useMemo(() => {
    let cnt = 0;
    if (search.trim()) cnt += 1;
    if (sectorIds.length > 0) cnt += 1;
    if (departmentIds.length > 0) cnt += 1;
    if (jobTitleIds.length > 0) cnt += 1;
    if (leadershipTitles.length > 0) cnt += 1;
    if (metroLineIds.length > 0) cnt += 1;
    if (statusFilters.length > 0) cnt += 1;
    if (gender !== 'all') cnt += 1;
    if (retireYear === '__missing__' || retireFromYear !== 'all' || retireToYear !== 'all') cnt += 1;
    if (trainingFilter !== 'all') cnt += 1;
    if (missingData.length > 0) cnt += 1;
    return cnt;
  }, [
    search,
    sectorIds,
    departmentIds,
    jobTitleIds,
    leadershipTitles,
    metroLineIds,
    statusFilters,
    gender,
    retireYear,
    retireFromYear,
    retireToYear,
    trainingFilter,
    missingData,
  ]);

  const currentYear = data?.currentYear ?? new Date().getFullYear();
  const kpis = data?.kpis;
  const rows = data?.rows ?? [];
  const pagination = data?.pagination;

  return (
    <div className="space-y-5" dir="rtl" data-testid="workforce-directory-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-text-heading">
            متابعة وتحليل القوى العاملة والتدريب
          </h1>
          <p className="text-xs sm:text-sm text-text-muted mt-1">
            متابعة شاملة للموظفين، التعيينات، التقاعد المتوقع، السجل التدريبي، وتصدير التقارير المخصصة
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handleReset} data-testid="workforce-reset-btn">
            إعادة ضبط خيارات التصفية
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={handleExportCsv} data-testid="workforce-export-btn">
            <Icon name="download" size="sm" className="ml-1.5" />
            تصدير النتائج المصفّاة (Excel)
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="danger" title="تعذر تحميل البيانات">
          <div className="flex items-center justify-between gap-3">
            <span>{error}</span>
            <Button type="button" size="sm" variant="outline" onClick={fetchWorkforce}>
              إعادة المحاولة
            </Button>
          </div>
        </Alert>
      )}

      {/* 4 Interactive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            setKpi('all');
            setPage(1);
          }}
          data-testid="kpi-card-all"
          className={`text-right rounded-2xl p-4 bg-surface border transition-all ${
            kpi === 'all' ? 'border-2 border-primary shadow-sm' : 'border-border hover:border-primary/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-text-muted">إجمالي الموظفين (حسب خيارات التصفية)</span>
            <Badge variant="primary" size="sm">الكل</Badge>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            <AnimatedNumber value={kpis?.total ?? 0} />
          </div>
          <div className="text-xs text-text-muted mt-1">
            نشط: <AnimatedNumber value={kpis?.activeCount ?? 0} /> • موقوف: <AnimatedNumber value={kpis?.suspendedCount ?? 0} /> • مؤقت: <AnimatedNumber value={kpis?.temporaryCount ?? 0} />
          </div>
        </button>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setKpi('hiredThisYear');
            setPage(1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setKpi('hiredThisYear');
              setPage(1);
            }
          }}
          data-testid="kpi-card-hired"
          className={`text-right rounded-2xl p-4 bg-surface border transition-all cursor-pointer ${
            kpi === 'hiredThisYear' ? 'border-2 border-primary shadow-sm' : 'border-border hover:border-primary/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-text-muted">
              تعيينات عام ({data?.selectedHireYear ?? currentYear})
            </span>
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <select
                aria-label="سنة التعيين"
                value={hireYear || String(data?.selectedHireYear ?? currentYear)}
                onChange={(e) => {
                  setHireYear(e.target.value);
                  setKpi('hiredThisYear');
                  setPage(1);
                }}
                className="px-2 py-0.5 text-xs font-semibold rounded-lg border border-border bg-bg text-primary-dark focus:outline-none focus:border-primary"
              >
                {(data?.hireYears ?? [currentYear]).map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <Badge variant="success" size="sm">تعيين جديد</Badge>
            </div>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            <AnimatedNumber value={kpis?.hiredThisYearCount ?? 0} />
          </div>
          <div className="text-xs text-text-muted mt-1">
            اضغط لعرض المعيّنين في {data?.selectedHireYear ?? currentYear}
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setKpi('retiringThisYear');
            setPage(1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setKpi('retiringThisYear');
              setPage(1);
            }
          }}
          data-testid="kpi-card-retire"
          className={`text-right rounded-2xl p-4 bg-surface border transition-all cursor-pointer ${
            kpi === 'retiringThisYear' ? 'border-2 border-primary shadow-sm' : 'border-border hover:border-primary/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-text-muted">
              المتقاعدون المتوقعون ({data?.selectedRetireYear ?? currentYear})
            </span>
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <select
                aria-label="سنة التقاعد"
                value={kpiRetireYear || String(data?.selectedRetireYear ?? currentYear)}
                onChange={(e) => {
                  setKpiRetireYear(e.target.value);
                  setKpi('retiringThisYear');
                  setPage(1);
                }}
                className="px-2 py-0.5 text-xs font-semibold rounded-lg border border-border bg-bg text-primary-dark focus:outline-none focus:border-primary"
              >
                {(data?.retireYears?.length ? data.retireYears : [currentYear]).map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <Badge variant="warning" size="sm">سن التقاعد</Badge>
            </div>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            <AnimatedNumber value={kpis?.retiringThisYearCount ?? 0} />
          </div>
          <div className="text-xs text-text-muted mt-1">
            بدون تاريخ تقاعد: <AnimatedNumber value={kpis?.missingRetirementCount ?? 0} />
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => handleSort('age')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleSort('age');
            }
          }}
          data-testid="kpi-card-avg-age"
          className={`text-right rounded-2xl p-4 bg-surface border transition-all cursor-pointer ${
            sortBy === 'age' ? 'border-2 border-primary shadow-sm' : 'border-border hover:border-primary/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-text-muted">
              متوسط الأعمار ({data?.selectedAgeYear ?? currentYear})
            </span>
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <select
                aria-label="سنة متوسط الأعمار"
                value={kpiAgeYear || String(data?.selectedAgeYear ?? currentYear)}
                onChange={(e) => setKpiAgeYear(e.target.value)}
                className="px-2 py-0.5 text-xs font-semibold rounded-lg border border-border bg-bg text-primary-dark focus:outline-none focus:border-primary"
              >
                {(data?.ageYears?.length ? data.ageYears : [currentYear]).map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <Badge variant="primary" size="sm">العمر</Badge>
            </div>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            {kpis?.averageAge != null ? (
              <>
                <AnimatedNumber value={kpis.averageAge} decimals={1} /> سنة
              </>
            ) : (
              '—'
            )}
          </div>
          <div className="text-xs text-text-muted mt-1 tabular-nums">
            {kpis?.minAge != null && kpis?.maxAge != null ? (
              <>
                الأصغر: <AnimatedNumber value={kpis.minAge} /> سنة • الأكبر: <AnimatedNumber value={kpis.maxAge} /> سنة
              </>
            ) : (
              'اضغط لترتيب الجدول حسب العمر'
            )}
          </div>
        </div>
      </div>

      {/* Filters + Column Chooser */}
      <Card>
        <CardContent className="p-3 sm:p-4 space-y-3">
          {/* Compact Top Row: Toggle Filters + Column Chooser */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFiltersOpen((prev) => !prev)}
                data-testid="workforce-filters-toggle-btn"
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border transition shadow-sm ${
                  filtersOpen || activeFiltersCount > 0
                    ? 'border-primary/60 bg-primary-light/30 text-primary-dark'
                    : 'border-border bg-bg hover:bg-bg-alt text-text-heading'
                }`}
              >
                <svg className="w-4 h-4 text-primary-dark shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                </svg>
                <span>خيارات التصفية والبحث</span>
                {activeFiltersCount > 0 && (
                  <span className="inline-flex items-center justify-center px-1.5 py-0.2 text-[10px] font-bold rounded-full bg-primary-dark text-white">
                    {activeFiltersCount} نشط
                  </span>
                )}
                <Icon name="chevronDown" size="sm" className={`transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
              </button>

              <div className="relative">
                <button
                  ref={colsMenuBtnRef}
                  type="button"
                  onClick={() => setColsMenuOpen((prev) => !prev)}
                  data-testid="workforce-columns-menu-btn"
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border border-border bg-bg hover:bg-bg-alt text-text-heading transition shadow-sm"
                >
                  <svg className="w-4 h-4 text-primary-dark shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="4" y1="21" x2="4" y2="14" />
                    <line x1="4" y1="10" x2="4" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12" y2="3" />
                    <line x1="20" y1="21" x2="20" y2="16" />
                    <line x1="20" y1="12" x2="20" y2="3" />
                    <line x1="1" y1="14" x2="7" y2="14" />
                    <line x1="9" y1="8" x2="15" y2="8" />
                    <line x1="17" y1="16" x2="23" y2="16" />
                  </svg>
                  <span>
                    شكل العرض والأعمدة:{' '}
                    <strong className="text-primary-dark">
                      {preset === 'basic'
                        ? 'العرض الأساسي'
                        : preset === 'retirement'
                          ? 'التعيين والتقاعد'
                          : preset === 'qualifications'
                            ? 'المؤهلات والتدريب'
                            : preset === 'contact'
                              ? 'بيانات الاتصال والهوية'
                              : preset === 'all'
                                ? 'كل الأعمدة'
                                : 'مخصّص'}
                    </strong>
                    {' '}({activeColumns.length}/{COLUMNS.length})
                  </span>
                  <Icon name="chevronDown" size="sm" className={`transition-transform ${colsMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {colsMenuOpen &&
                  createPortal(
                    <div
                      ref={colsMenuPopoverRef}
                      dir="rtl"
                      data-testid="workforce-columns-popover"
                      style={{
                        position: 'fixed',
                        top: `${colsMenuPos.top}px`,
                        left: `${colsMenuPos.left}px`,
                        width: `${colsMenuPos.width}px`,
                        zIndex: 9999,
                      }}
                      className="bg-bg border border-border rounded-xl shadow-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between border-b border-border pb-2">
                        <span className="text-xs font-bold text-text-heading">اختر قالب العرض أو خصّص الأعمدة</span>
                        <button
                          type="button"
                          onClick={() => setColsMenuOpen(false)}
                          className="text-xs text-text-muted hover:text-text"
                        >
                          إغلاق ✕
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            ['basic', 'العرض الأساسي'],
                            ['retirement', 'التعيين والتقاعد'],
                            ['qualifications', 'المؤهلات والتدريب'],
                            ['contact', 'بيانات الاتصال والهوية'],
                            ['all', 'كل الأعمدة'],
                          ] as Array<[Exclude<PresetKey, 'custom'>, string]>
                        ).map(([pKey, pLabel]) => (
                          <button
                            key={pKey}
                            type="button"
                            onClick={() => applyPreset(pKey)}
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition ${
                              preset === pKey
                                ? 'bg-primary-dark text-white border-primary-dark'
                                : 'bg-bg-alt/60 text-text border-border hover:bg-bg-alt'
                            }`}
                          >
                            {pLabel}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pt-1 border-t border-border/60">
                        {COLUMNS.map((col) => (
                          <label
                            key={col.key}
                            className="inline-flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-bg-alt/60 text-xs cursor-pointer select-none"
                          >
                            <input
                              type="checkbox"
                              checked={visibleCols.has(col.key)}
                              onChange={() => toggleColumn(col.key)}
                              className="rounded border-border text-primary"
                            />
                            <span className="truncate">{col.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>,
                    document.body
                  )}
              </div>
            </div>

            <span className="text-xs text-text-muted">
              الأعمدة الظاهرة: {activeColumns.length} من {COLUMNS.length}
            </span>
          </div>

          {filtersOpen && (
            <div className="pt-3 border-t border-border space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2">
              <label htmlFor="wf-search" className="block text-xs font-semibold text-text-muted mb-1">
                بحث بالاسم أو الرقم الوظيفي أو الهاتف
              </label>
              <input
                id="wf-search"
                data-testid="workforce-search-input"
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="اكتب للبحث..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-border bg-bg text-text focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label htmlFor="wf-sector" className="block text-xs font-semibold text-text-muted mb-1">
                القطاع
              </label>
              <MultiSelectFilter
                id="wf-sector"
                allLabel="كافة القطاعات"
                values={sectorIds}
                onChange={(vals) => {
                  setSectorIds(vals);
                  setDepartmentIds([]);
                  setPage(1);
                }}
                options={[
                  { value: '__external__', label: 'متدرب خارجي' },
                  { value: '__unassigned__', label: 'بدون قطاع' },
                  ...sectors.map((s) => ({ value: String(s.id), label: s.nameAr || s.name || String(s.id) })),
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-dept" className="block text-xs font-semibold text-text-muted mb-1">
                الإدارة العامة
              </label>
              <MultiSelectFilter
                id="wf-dept"
                allLabel="كافة الإدارات"
                searchable
                values={departmentIds}
                onChange={(vals) => {
                  setDepartmentIds(vals);
                  setPage(1);
                }}
                options={[
                  { value: '__unassigned__', label: 'بدون إدارة' },
                  ...filteredDepartments.map((d) => ({ value: String(d.id), label: d.nameAr || d.name || String(d.id) })),
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-job" className="block text-xs font-semibold text-text-muted mb-1">
                المسمى الوظيفي
              </label>
              <MultiSelectFilter
                id="wf-job"
                allLabel="كافة الوظائف"
                searchable
                values={jobTitleIds}
                onChange={(vals) => {
                  setJobTitleIds(vals);
                  setPage(1);
                }}
                options={jobTitles.map((j) => ({ value: String(j.id), label: j.nameAr || j.name || String(j.id) }))}
              />
            </div>

            <div>
              <label htmlFor="wf-leadership" className="block text-xs font-semibold text-text-muted mb-1">
                الصفة القيادية
              </label>
              <MultiSelectFilter
                id="wf-leadership"
                allLabel="الكل"
                values={leadershipTitles}
                onChange={(vals) => {
                  setLeadershipTitles(vals);
                  setPage(1);
                }}
                options={[
                  { value: '__any__', label: 'القيادات فقط (أي صفة)' },
                  { value: '__none__', label: 'بدون صفة قيادية' },
                  ...(data?.leadershipTitles ?? []).map((t) => ({ value: t, label: t })),
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-line" className="block text-xs font-semibold text-text-muted mb-1">
                الخط
              </label>
              <MultiSelectFilter
                id="wf-line"
                allLabel="كافة الخطوط"
                values={metroLineIds}
                onChange={(vals) => {
                  setMetroLineIds(vals);
                  setPage(1);
                }}
                options={metroLines.map((l) => ({ value: String(l.id), label: l.nameAr || l.name || String(l.id) }))}
              />
            </div>

            <div>
              <label htmlFor="wf-status" className="block text-xs font-semibold text-text-muted mb-1">
                نوع التعاقد والحالة
              </label>
              <MultiSelectFilter
                id="wf-status"
                allLabel="الكل"
                values={statusFilters}
                onChange={(vals) => {
                  setStatusFilters(vals);
                  setPage(1);
                }}
                options={[
                  { value: 'active', label: 'نشط' },
                  { value: 'suspended', label: 'موقوف' },
                  { value: 'temporary', label: 'مؤقت' },
                  { value: 'permanent', label: 'دائم' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-gender" className="block text-xs font-semibold text-text-muted mb-1">
                النوع
              </label>
              <StyledSelect
                id="wf-gender"
                size="sm"
                value={gender}
                onChange={(val) => {
                  setGender(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'الكل' },
                  { value: 'male', label: 'ذكر' },
                  { value: 'female', label: 'أنثى' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-retire-from" className="block text-xs font-semibold text-text-muted mb-1">
                التقاعد المتوقع (من سنة / إلى سنة)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <StyledSelect
                  id="wf-retire-from"
                  size="sm"
                  value={retireYear === '__missing__' ? '__missing__' : retireFromYear}
                  onChange={(val) => {
                    if (val === '__missing__') {
                      setRetireYear('__missing__');
                      setRetireFromYear('all');
                      setRetireToYear('all');
                    } else {
                      setRetireYear('all');
                      setRetireFromYear(val);
                    }
                    setPage(1);
                  }}
                  options={[
                    { value: 'all', label: 'من: الكل' },
                    { value: '__missing__', label: 'غير محدد' },
                    ...(data?.retireYears ?? []).map((y) => ({ value: String(y), label: `من ${y}` })),
                  ]}
                />
                <StyledSelect
                  id="wf-retire-to"
                  size="sm"
                  disabled={retireYear === '__missing__'}
                  value={retireToYear}
                  onChange={(val) => {
                    setRetireYear('all');
                    setRetireToYear(val);
                    setPage(1);
                  }}
                  options={[
                    { value: 'all', label: 'إلى: الكل' },
                    ...(data?.retireYears ?? []).map((y) => ({ value: String(y), label: `إلى ${y}` })),
                  ]}
                />
              </div>
            </div>

            <div>
              <label htmlFor="wf-training" className="block text-xs font-semibold text-text-muted mb-1">
                حالة السجل التدريبي
              </label>
              <StyledSelect
                id="wf-training"
                size="sm"
                value={trainingFilter}
                onChange={(val) => {
                  setTrainingFilter(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'كل الدورات' },
                  { value: 'has', label: 'لديه دورات' },
                  { value: 'passed', label: 'ناجح في الدورات' },
                  { value: 'failed', label: 'لديه رسوب' },
                  { value: 'none', label: 'بدون دورات' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-missing" className="block text-xs font-semibold text-text-muted mb-1">
                البيانات الناقصة الضرورية
              </label>
              <MultiSelectFilter
                id="wf-missing"
                allLabel="الكل (بدون تصفية)"
                values={missingData}
                onChange={(vals) => {
                  setMissingData(vals);
                  setPage(1);
                }}
                options={[
                  {
                    value: 'any',
                    label: `أي بيانات ناقصة (${(data?.missingCounts?.any ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'sector',
                    label: `بدون قطاع (${(data?.missingCounts?.sector ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'department',
                    label: `بدون إدارة عامة (${(data?.missingCounts?.department ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'metroLine',
                    label: `بدون خط مترو (${(data?.missingCounts?.metroLine ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'jobTitle',
                    label: `بدون مسمى وظيفي (${(data?.missingCounts?.jobTitle ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'employeeNumber',
                    label: `بدون رقم وظيفي (${(data?.missingCounts?.employeeNumber ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'educationalQualification',
                    label: `بدون مؤهل دراسي (${(data?.missingCounts?.educationalQualification ?? 0).toLocaleString('en-US')})`,
                  },
                  {
                    value: 'complete',
                    label: `مكتمل البيانات الضرورية (${(data?.missingCounts?.complete ?? 0).toLocaleString('en-US')})`,
                  },
                ]}
              />
            </div>
          </div>

              {(data?.sectorBreakdown?.length ?? 0) > 0 && (
                <div className="pt-3 border-t border-border/70 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-text-muted ml-1">توزيع القطاعات:</span>
                  {data!.sectorBreakdown!.map((sec) => {
                    const isActive = sectorIds.includes(sec.key);
                    return (
                      <button
                        key={sec.key}
                        type="button"
                        onClick={() => {
                          setSectorIds((prev) =>
                            prev.includes(sec.key) ? prev.filter((k) => k !== sec.key) : [...prev, sec.key]
                          );
                          setDepartmentIds([]);
                          setPage(1);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border transition ${
                          isActive
                            ? 'bg-primary-dark text-white border-primary-dark font-semibold shadow-sm'
                            : 'bg-bg-alt/60 text-text border-border hover:border-primary/50 hover:bg-primary-light/30'
                        }`}
                      >
                        <span>{sec.label}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[11px] font-bold tabular-nums ${
                            isActive ? 'bg-white/20 text-white' : 'bg-bg text-primary-dark border border-border/60'
                          }`}
                        >
                          {sec.count.toLocaleString('en-US')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(data?.departmentBreakdown?.length ?? 0) > 0 && (
                <div className="pt-2.5 border-t border-border/50 flex flex-wrap items-center gap-1.5 bg-bg-alt/30 rounded-xl p-2.5">
                  <span className="text-xs font-semibold text-primary-dark ml-1">إدارات القطاع المختار:</span>
                  {data!.departmentBreakdown!.map((dept) => {
                    const isActive = departmentIds.includes(dept.key);
                    return (
                      <button
                        key={dept.key}
                        type="button"
                        onClick={() => {
                          setDepartmentIds((prev) =>
                            prev.includes(dept.key) ? prev.filter((k) => k !== dept.key) : [...prev, dept.key]
                          );
                          setPage(1);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border transition ${
                          isActive
                            ? 'bg-primary text-white border-primary font-semibold shadow-sm'
                            : 'bg-bg text-text border-border hover:border-primary/50 hover:bg-primary-light/20'
                        }`}
                      >
                        <span>{dept.label}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[11px] font-bold tabular-nums ${
                            isActive ? 'bg-white/20 text-white' : 'bg-bg-alt text-primary-dark border border-border/60'
                          }`}
                        >
                          {dept.count.toLocaleString('en-US')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Table */}
      <Card className="overflow-hidden relative">
        {isLoading && data && (
          <div className="px-4 py-1.5 bg-primary-light/40 border-b border-primary/20 text-xs font-semibold text-primary-dark flex items-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-primary animate-ping" />
            <span>جاري تحديث بيانات الجدول...</span>
          </div>
        )}
        {isLoading && !data ? (
          <div className="overflow-x-auto animate-pulse">
            <table className="w-full text-right border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-bg-alt text-primary-dark border-b border-border">
                  {activeColumns.map((col) => (
                    <th key={col.key} className="py-3 px-3 font-bold whitespace-nowrap">
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <tr key={idx}>
                    {activeColumns.map((col) => (
                      <td key={col.key} className="py-3 px-3">
                        <div
                          className="h-3.5 rounded bg-bg-alt/90"
                          style={{ width: col.key === 'name' ? '140px' : '72px' }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            {canScrollHorizontally && (
              <div className="flex items-center justify-between px-3 py-1.5 bg-bg-alt/40 border-b border-border/60 text-xs">
                <span className="text-text-muted">الاسم والرقم الوظيفي مثبتان — استخدم الأسهم للتمرير الأفقي السريع:</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => scrollTableBy(320)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-bg hover:bg-bg-alt text-text-heading font-semibold transition shadow-2xs"
                    title="تمرير لليمين"
                  >
                    <span>→</span>
                    <span>يمين</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollTableBy(-320)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-bg hover:bg-bg-alt text-text-heading font-semibold transition shadow-2xs"
                    title="تمرير لليسار"
                  >
                    <span>يسار</span>
                    <span>←</span>
                  </button>
                </div>
              </div>
            )}
            <div ref={tableScrollRef} className="overflow-x-auto metro-scrollbar">
              <table ref={tableElRef} className="w-full text-right border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-bg-alt text-primary-dark border-b border-border">
                    {activeColumns.map((col) => {
                      const stickyClass =
                        col.key === 'employeeNumber'
                          ? 'sticky right-0 z-20 bg-bg-alt w-[86px] min-w-[86px]'
                          : col.key === 'name'
                            ? `sticky ${visibleCols.has('employeeNumber') ? 'right-[86px]' : 'right-0'} z-20 bg-bg-alt shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]`
                            : '';
                      return (
                        <th key={col.key} className={`py-3 px-2.5 font-bold whitespace-nowrap ${stickyClass}`}>
                        {col.sortable && col.sortKey ? (
                          <button
                            type="button"
                            onClick={() => handleSort(col.sortKey)}
                            className="inline-flex items-center gap-1 hover:text-primary transition-colors"
                          >
                            <span>{col.label}</span>
                            <span>
                              {sortBy === col.sortKey ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                            </span>
                          </button>
                        ) : (
                          col.label
                        )}
                      </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={activeColumns.length} className="py-10 text-center text-text-muted">
                        لا توجد نتائج مطابقة لخيارات التصفية الحالية
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => {
                      const isIncompleteRow = activeColumns.some((col) => {
                        if (!ESSENTIAL_TABLE_COLS.has(col.key)) return false;
                        const val = row[col.key];
                        if (val === undefined || val === null || String(val).trim() === '') return true;
                        if (
                          (col.key === 'department' || col.key === 'educationalQualification') &&
                          String(val).trim() === 'غير محدد'
                        ) {
                          return true;
                        }
                        return false;
                      });
                      return (
                        <tr
                          key={row.id}
                          onClick={() => navigate(`/admin/users/${encodeURIComponent(row.id)}`)}
                          className={`cursor-pointer transition-colors ${
                            isIncompleteRow
                              ? 'bg-orange-50/75 hover:bg-orange-100/75'
                              : 'hover:bg-primary-light/40'
                          }`}
                          data-testid={`workforce-row-${row.id}`}
                        >
                        {activeColumns.map((col) => {
                          const rowBg = isIncompleteRow ? 'bg-orange-50' : 'bg-surface';
                          const stickyClass =
                            col.key === 'employeeNumber'
                              ? `sticky right-0 z-10 ${rowBg} w-[86px] min-w-[86px]`
                              : col.key === 'name'
                                ? `sticky ${visibleCols.has('employeeNumber') ? 'right-[86px]' : 'right-0'} z-10 ${rowBg} shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]`
                                : '';
                          return (
                          <td key={col.key} className={`py-2.5 px-2.5 whitespace-nowrap ${stickyClass}`}>
                            {col.key === 'name' ? (
                              <div className="flex items-center gap-1.5 font-bold text-text-heading">
                                <span>{row.name}</span>
                                <TemporaryBadge isTemporary={row.isTemporary} />
                              </div>
                            ) : col.key === 'leadershipTitle' ? (
                              row.leadershipTitle ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                                  {row.leadershipTitle}
                                </span>
                              ) : null
                            ) : col.key === 'metroLine' ? (
                              row.metroLine ? (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${
                                    row.metroLine.includes('الأول')
                                      ? 'bg-sky-50 text-sky-700 border-sky-200/80'
                                      : row.metroLine.includes('الثاني')
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                                        : row.metroLine.includes('الثالث')
                                          ? 'bg-violet-50 text-violet-700 border-violet-200/80'
                                          : 'bg-amber-50 text-amber-700 border-amber-200/80'
                                  }`}
                                >
                                  {row.metroLine}
                                </span>
                              ) : (
                                <span className="text-text-muted/35">—</span>
                              )
                            ) : col.key === 'department' ? (
                              row.department === 'غير محدد' ? (
                                <span className="text-xs text-text-muted/50">غير محدد</span>
                              ) : row.department ? (
                                <span>{row.department}</span>
                              ) : (
                                <span className="text-text-muted/35">—</span>
                              )
                            ) : col.key === 'statusLabel' ? (
                              <Badge variant={row.status === 'active' ? 'success' : 'warning'} size="sm">
                                {row.statusLabel}
                              </Badge>
                            ) : col.key === 'coursesDetails' ? (
                              row.coursesDetails && row.coursesDetails.length > 0 ? (
                                <div className="flex flex-col gap-1 min-w-[220px] max-w-[360px] whitespace-normal">
                                  {row.coursesDetails.map((course, idx) => (
                                    <div key={idx} className="text-xs leading-snug flex flex-wrap items-center gap-1.5">
                                      <span className="font-medium text-text-heading">{course.title}</span>
                                      {course.resultLabel && (
                                        <span
                                          className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold border ${
                                            course.resultStatus === 'failed'
                                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                                              : course.resultStatus === 'passed'
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                : 'bg-sky-50 text-sky-700 border-sky-200'
                                          }`}
                                        >
                                          {course.resultLabel}
                                        </span>
                                      )}
                                      {(course.startDate || course.endDate) && (
                                        <span className="inline-block whitespace-nowrap text-[11px] text-text-muted tabular-nums" dir="ltr">
                                          (
                                          {course.startDate && course.endDate
                                            ? `${course.startDate} → ${course.endDate}`
                                            : course.startDate
                                              ? `بدء: ${course.startDate}`
                                              : `انتهاء: ${course.endDate}`}
                                          )
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-text-muted/35">—</span>
                              )
                            ) : col.key === 'age' ? (
                              row.age !== '' && row.age !== undefined ? (
                                <span className="tabular-nums">{row.age} سنة</span>
                              ) : (
                                <span className="text-text-muted/35">—</span>
                              )
                            ) : col.key === 'employeeNumber' || col.key === 'phone' || col.key === 'nationalId' ? (
                              row[col.key] ? (
                                <span className="font-mono text-xs" dir="ltr">
                                  {row[col.key]}
                                </span>
                              ) : (
                                <span className="text-text-muted/35">—</span>
                              )
                            ) : row[col.key] !== '' && row[col.key] !== undefined ? (
                              <span>{String(row[col.key])}</span>
                            ) : (
                              <span className="text-text-muted/35">—</span>
                            )}
                          </td>
                          );
                        })}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-bg-alt/60 border-t border-border text-xs">
              <div className="text-text-muted">
                إجمالي النتائج: <strong className="text-text-heading">{(pagination?.totalCount ?? 0).toLocaleString('en-US')}</strong> سجل
                {' '}— صفحة <strong>{pagination?.page ?? 1}</strong> من <strong>{pagination?.totalPages ?? 1}</strong>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="wf-page-size" className="text-text-muted">صفوف/صفحة:</label>
                <select
                  id="wf-page-size"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="px-2 py-1 rounded border border-border bg-bg text-xs"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={(pagination?.page ?? 1) <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  السابق
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={(pagination?.page ?? 1) >= (pagination?.totalPages ?? 1) || isLoading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  التالي
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
};

export default WorkforceDirectoryPage;
