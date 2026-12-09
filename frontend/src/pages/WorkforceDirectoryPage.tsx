import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/core/api/apiClient';
import { Alert } from '@/shared/ui/Alert';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card, CardContent } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { SectionSkeleton } from '@/shared/ui/Loading';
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
  appointmentDate: string;
  tenureYears: string;
  expectedRetirementDate: string;
  educationalQualification: string;
  coursesCount: number;
  phone: string;
  nationalId: string;
  email: string;
  status: 'active' | 'suspended';
  statusLabel: string;
}

interface WorkforceResponseDTO {
  currentYear: number;
  kpis: {
    total: number;
    activeCount: number;
    suspendedCount: number;
    temporaryCount: number;
    hiredThisYearCount: number;
    retiringThisYearCount: number;
    missingRetirementCount: number;
  };
  retireYears: number[];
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
  { key: 'leadershipTitle', label: 'الصفة القيادية' },
  { key: 'sector', label: 'القطاع' },
  { key: 'department', label: 'الإدارة العامة' },
  { key: 'metroLine', label: 'الخط' },
  { key: 'genderLabel', label: 'النوع' },
  { key: 'dateOfBirth', label: 'تاريخ الميلاد', sortable: true, sortKey: 'dateOfBirth' },
  { key: 'appointmentDate', label: 'تاريخ التعيين', sortable: true, sortKey: 'appointmentDate' },
  { key: 'tenureYears', label: 'سنوات الخدمة' },
  { key: 'expectedRetirementDate', label: 'التقاعد المتوقع', sortable: true, sortKey: 'expectedRetirementDate' },
  { key: 'educationalQualification', label: 'المؤهل الدراسي' },
  { key: 'coursesCount', label: 'عدد الدورات' },
  { key: 'phone', label: 'الهاتف' },
  { key: 'nationalId', label: 'الرقم القومي' },
  { key: 'email', label: 'البريد الإلكتروني' },
  { key: 'statusLabel', label: 'الحالة', sortable: true, sortKey: 'status' },
];

type PresetKey = 'basic' | 'retirement' | 'qualifications' | 'contact' | 'all' | 'custom';

const PRESETS: Record<Exclude<PresetKey, 'custom'>, Array<keyof WorkforceRowDTO>> = {
  basic: ['employeeNumber', 'name', 'jobTitle', 'leadershipTitle', 'sector', 'department', 'metroLine', 'statusLabel'],
  retirement: ['employeeNumber', 'name', 'sector', 'jobTitle', 'dateOfBirth', 'appointmentDate', 'tenureYears', 'expectedRetirementDate', 'statusLabel'],
  qualifications: ['employeeNumber', 'name', 'jobTitle', 'sector', 'educationalQualification', 'coursesCount', 'statusLabel'],
  contact: ['employeeNumber', 'name', 'phone', 'nationalId', 'email', 'sector', 'statusLabel'],
  all: COLUMNS.map((c) => c.key),
};

const STORAGE_KEY = 'metrolms_workforce_columns_v1';

export const WorkforceDirectoryPage: React.FC = () => {
  const navigate = useNavigate();

  const [kpi, setKpi] = useState<'all' | 'hiredThisYear' | 'retiringThisYear'>('all');
  const [search, setSearch] = useState('');
  const [sectorId, setSectorId] = useState('all');
  const [departmentId, setDepartmentId] = useState('all');
  const [jobTitleId, setJobTitleId] = useState('all');
  const [metroLineId, setMetroLineId] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [gender, setGender] = useState('all');
  const [retireYear, setRetireYear] = useState('all');
  const [retireFromYear, setRetireFromYear] = useState('all');
  const [retireToYear, setRetireToYear] = useState('all');
  const [trainingFilter, setTrainingFilter] = useState('all');

  const [sortBy, setSortBy] = useState('id');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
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
    if (sectorId === 'all' || sectorId === '__external__' || sectorId === '__unassigned__') {
      return departments;
    }
    return departments.filter((d) => String(d.sectorId ?? '') === sectorId);
  }, [departments, sectorId]);

  const buildQueryString = useCallback(
    (includePaging = true) => {
      const params = new URLSearchParams();
      if (kpi !== 'all') params.set('kpi', kpi);
      if (search.trim()) params.set('search', search.trim());
      if (sectorId !== 'all') params.set('sectorId', sectorId);
      if (departmentId !== 'all') params.set('departmentId', departmentId);
      if (jobTitleId !== 'all') params.set('jobTitleId', jobTitleId);
      if (metroLineId !== 'all') params.set('metroLineId', metroLineId);
      if (statusFilter !== 'all') params.set('statusFilter', statusFilter);
      if (gender !== 'all') params.set('gender', gender);
      if (retireYear === '__missing__') {
        params.set('retireYear', '__missing__');
      } else {
        if (retireFromYear !== 'all') params.set('retireFromYear', retireFromYear);
        if (retireToYear !== 'all') params.set('retireToYear', retireToYear);
      }
      if (trainingFilter !== 'all') params.set('trainingFilter', trainingFilter);
      params.set('sortBy', sortBy);
      params.set('sortDir', sortDir);
      if (includePaging) {
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
      }
      return params.toString();
    },
    [kpi, search, sectorId, departmentId, jobTitleId, metroLineId, statusFilter, gender, retireYear, retireFromYear, retireToYear, trainingFilter, sortBy, sortDir, page, pageSize]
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
    setSearch('');
    setSectorId('all');
    setDepartmentId('all');
    setJobTitleId('all');
    setMetroLineId('all');
    setStatusFilter('all');
    setGender('all');
    setRetireYear('all');
    setRetireFromYear('all');
    setRetireToYear('all');
    setTrainingFilter('all');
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
      setSortDir('asc');
    }
    setPage(1);
  };

  const handleExportCsv = () => {
    const qs = buildQueryString(false);
    const colsParam = encodeURIComponent(activeColumns.map((c) => c.key).join(','));
    window.open(`/api/admin/workforce-directory/export?${qs}&columns=${colsParam}`, '_blank', 'noopener');
  };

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
            إعادة ضبط الفلاتر
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={handleExportCsv} data-testid="workforce-export-btn">
            <Icon name="download" size="sm" className="ml-1.5" />
            تصدير المفلتر (CSV)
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

      {/* 3 Interactive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
            <span className="text-xs font-bold text-text-muted">إجمالي الموظفين (حسب الفلاتر)</span>
            <Badge variant="primary" size="sm">الكل</Badge>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            {(kpis?.total ?? 0).toLocaleString('en-US')}
          </div>
          <div className="text-xs text-text-muted mt-1">
            نشط: {(kpis?.activeCount ?? 0).toLocaleString('en-US')} • موقوف: {(kpis?.suspendedCount ?? 0).toLocaleString('en-US')} • مؤقت: {(kpis?.temporaryCount ?? 0).toLocaleString('en-US')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setKpi('hiredThisYear');
            setPage(1);
          }}
          data-testid="kpi-card-hired"
          className={`text-right rounded-2xl p-4 bg-surface border transition-all ${
            kpi === 'hiredThisYear' ? 'border-2 border-primary shadow-sm' : 'border-border hover:border-primary/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-text-muted">تعيينات هذا العام ({currentYear})</span>
            <Badge variant="success" size="sm">تعيين جديد</Badge>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            {(kpis?.hiredThisYearCount ?? 0).toLocaleString('en-US')}
          </div>
          <div className="text-xs text-text-muted mt-1">اضغط لعرض المعيّنين في {currentYear}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setKpi('retiringThisYear');
            setPage(1);
          }}
          data-testid="kpi-card-retire"
          className={`text-right rounded-2xl p-4 bg-surface border transition-all ${
            kpi === 'retiringThisYear' ? 'border-2 border-primary shadow-sm' : 'border-border hover:border-primary/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-text-muted">المتقاعدون المتوقعون ({currentYear})</span>
            <Badge variant="warning" size="sm">سن التقاعد</Badge>
          </div>
          <div className="text-2xl font-extrabold text-primary-dark mt-2 tabular-nums">
            {(kpis?.retiringThisYearCount ?? 0).toLocaleString('en-US')}
          </div>
          <div className="text-xs text-text-muted mt-1">
            بدون تاريخ تقاعد: {(kpis?.missingRetirementCount ?? 0).toLocaleString('en-US')}
          </div>
        </button>
      </div>

      {/* Filters + Column Chooser */}
      <Card>
        <CardContent className="p-4 sm:p-5 space-y-4">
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
              <StyledSelect
                id="wf-sector"
                size="sm"
                value={sectorId}
                onChange={(val) => {
                  setSectorId(val);
                  setDepartmentId('all');
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'كافة القطاعات' },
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
              <StyledSelect
                id="wf-dept"
                size="sm"
                searchable
                value={departmentId}
                onChange={(val) => {
                  setDepartmentId(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'كافة الإدارات' },
                  { value: '__unassigned__', label: 'بدون إدارة' },
                  ...filteredDepartments.map((d) => ({ value: String(d.id), label: d.nameAr || d.name || String(d.id) })),
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-job" className="block text-xs font-semibold text-text-muted mb-1">
                المسمى الوظيفي
              </label>
              <StyledSelect
                id="wf-job"
                size="sm"
                searchable
                value={jobTitleId}
                onChange={(val) => {
                  setJobTitleId(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'كافة الوظائف' },
                  ...jobTitles.map((j) => ({ value: String(j.id), label: j.nameAr || j.name || String(j.id) })),
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-line" className="block text-xs font-semibold text-text-muted mb-1">
                الخط
              </label>
              <StyledSelect
                id="wf-line"
                size="sm"
                value={metroLineId}
                onChange={(val) => {
                  setMetroLineId(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'كافة الخطوط' },
                  ...metroLines.map((l) => ({ value: String(l.id), label: l.nameAr || l.name || String(l.id) })),
                ]}
              />
            </div>

            <div>
              <label htmlFor="wf-status" className="block text-xs font-semibold text-text-muted mb-1">
                نوع التعاقد والحالة
              </label>
              <StyledSelect
                id="wf-status"
                size="sm"
                value={statusFilter}
                onChange={(val) => {
                  setStatusFilter(val);
                  setPage(1);
                }}
                options={[
                  { value: 'all', label: 'الكل' },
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
                  { value: 'none', label: 'بدون دورات' },
                ]}
              />
            </div>
          </div>

          {/* Floating Column & View Mode Chooser */}
          <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <button
                  ref={colsMenuBtnRef}
                  type="button"
                  onClick={() => setColsMenuOpen((prev) => !prev)}
                  data-testid="workforce-columns-menu-btn"
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border border-border bg-bg hover:bg-bg-alt text-text-heading transition shadow-sm"
                >
                  <Icon name="sliders" size="sm" className="text-primary-dark" />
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
                  <Icon name="chevron-down" size="sm" className={`transition-transform ${colsMenuOpen ? 'rotate-180' : ''}`} />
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
        </CardContent>
      </Card>

      {/* Table */}
      <Card className="overflow-hidden">
        {isLoading && !data ? (
          <div className="p-6">
            <SectionSkeleton />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-bg-alt text-primary-dark border-b border-border">
                    {activeColumns.map((col) => (
                      <th key={col.key} className="py-3 px-3 font-bold whitespace-nowrap">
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
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={activeColumns.length} className="py-10 text-center text-text-muted">
                        لا توجد نتائج مطابقة للفلاتر الحالية
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => navigate(`/admin/users/${encodeURIComponent(row.id)}`)}
                        className="hover:bg-primary-light/40 cursor-pointer transition-colors"
                        data-testid={`workforce-row-${row.id}`}
                      >
                        {activeColumns.map((col) => (
                          <td key={col.key} className="py-2.5 px-3 whitespace-nowrap">
                            {col.key === 'name' ? (
                              <div className="flex items-center gap-1.5 font-bold text-text-heading">
                                <span>{row.name}</span>
                                <TemporaryBadge isTemporary={row.isTemporary} />
                              </div>
                            ) : col.key === 'statusLabel' ? (
                              <Badge variant={row.status === 'active' ? 'success' : 'warning'} size="sm">
                                {row.statusLabel}
                              </Badge>
                            ) : col.key === 'employeeNumber' || col.key === 'phone' || col.key === 'nationalId' ? (
                              <span className="font-mono text-xs" dir="ltr">
                                {row[col.key] || '—'}
                              </span>
                            ) : (
                              <span>{row[col.key] !== '' && row[col.key] !== undefined ? String(row[col.key]) : '—'}</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))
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
