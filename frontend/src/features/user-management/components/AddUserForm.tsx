import React, { useState, useMemo, useEffect } from 'react';
import { apiClient } from '@/core/api/apiClient';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { canActorManageTargetAccount } from '@/core/permissions/policy';
import { Button } from '@/shared/ui/Button';
import { Alert } from '@/shared/ui/Alert';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { useToast } from '@/shared/ui/Toast';
import {
  USER_ROLE_LABELS_AR,
  USER_STATUS_LABELS_AR,
  formatMaritalStatusByGender,
  detectGenderFromNationalId,
  detectDateOfBirthFromNationalId,
  calculateExpectedRetirementDate,
  formatRemainingRetirementAr,
  type CreateUserRequestDTO,
  type ManagedUserDTO,
  type PostgraduateDegreeItem,
  type UserGender,
  type UserRole,
  type UserStatus,
} from '@/core/user-management/types';
import { userManagementApi } from '../services/userManagementApi';
import { StyledSelect } from './StyledSelect';
import {
  EMPTY_PRIMARY_QUALIFICATION,
  PostgraduateDegreesEditor,
  PrimaryQualificationFields,
  formatPrimaryQualification,
  validatePostgraduateDegrees,
  validatePrimaryQualification,
  type PrimaryQualificationValue,
} from './PostgraduateDegreesEditor';
import { PasswordStrengthPanel } from './PasswordStrengthPanel';
import {
  getEgyptMobileLiveError,
  sanitizeDigitsOnly,
  sanitizeEgyptMobile11,
} from '@/core/utils/numericInput';
import {
  copyTextToClipboard,
  evaluatePasswordStrength,
  generateStrongPassword,
} from '@/core/utils/passwordPolicy';

interface CatalogItem {
  id: number | string;
  name?: string;
  nameAr?: string;
  label?: string;
  code?: string;
  sectorId?: number | null;
  isOfficialSector?: boolean;
  isActive?: boolean;
  departmentId?: number | null;
}

const EXTERNAL_SECTOR_VALUE = '__external_training__';

interface FormState {
  name: string;
  nameEn: string;
  email: string;
  phone: string;
  gender: UserGender | '';
  nationalId: string;
  dateOfBirth: string;
  address: string;
  primaryQualification: PrimaryQualificationValue;
  postgraduateDegrees: PostgraduateDegreeItem[];
  maritalStatusId: string;
  militaryServiceStatusId: string;
  appointmentDate: string;
  serviceEndDate: string;
  metroLineId: string;
  employeeNumber: string;
  sectorKey: string;
  jobTitle: string;
  leadershipTitle: string;
  department: string;
  isTemporary: boolean;
  role: UserRole | '';
  status: UserStatus | '';
  password: string;
  confirmPassword: string;
}

interface FormErrors {
  name?: string;
  nameEn?: string;
  email?: string;
  phone?: string;
  gender?: string;
  maritalStatusId?: string;
  nationalId?: string;
  dateOfBirth?: string;
  address?: string;
  educationalQualification?: string;
  postgraduateDegrees?: string;
  appointmentDate?: string;
  serviceEndDate?: string;
  metroLineId?: string;
  militaryServiceStatusId?: string;
  jobTitle?: string;
  department?: string;
  role?: string;
  status?: string;
  password?: string;
  confirmPassword?: string;
}

const INITIAL_FORM_STATE: FormState = {
  name: '',
  nameEn: '',
  email: '',
  phone: '',
  gender: '',
  nationalId: '',
  dateOfBirth: '',
  address: '',
  primaryQualification: { ...EMPTY_PRIMARY_QUALIFICATION },
  postgraduateDegrees: [],
  maritalStatusId: '',
  militaryServiceStatusId: '',
  appointmentDate: '',
  serviceEndDate: '',
  metroLineId: '',
  employeeNumber: '',
  sectorKey: '',
  jobTitle: '',
  leadershipTitle: '',
  department: '',
  isTemporary: false,
  role: '',
  status: '',
  password: '',
  confirmPassword: '',
};

const INPUT_BASE =
  'w-full bg-bg text-text text-sm rounded-lg border py-2 px-3 transition-colors outline-none';

function inputClass(hasError?: string, extra = ''): string {
  return `${INPUT_BASE} ${
    hasError ? 'border-danger focus:border-danger ring-1 ring-danger' : 'border-border focus:border-primary'
  } ${extra}`.trim();
}

interface SectionWrapperProps {
  variant: 'page' | 'modal';
  title: string;
  description: string;
  iconName: string;
  children: React.ReactNode;
}

const SectionWrapper: React.FC<SectionWrapperProps> = ({
  variant,
  title,
  description,
  iconName,
  children,
}) => {
  if (variant === 'modal') {
    return (
      <div className="space-y-3 pt-2 border-t border-border first:border-t-0 first:pt-0">
        <h3 className="text-sm font-bold text-text-heading">{title}</h3>
        {children}
      </div>
    );
  }
  return (
    <Card className="p-5 sm:p-6 space-y-5">
      <div className="flex items-start gap-3 pb-3 border-b border-border">
        <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
          <Icon name={iconName} size="md" />
        </span>
        <div>
          <h2 className="text-base font-bold text-text-heading">{title}</h2>
          <p className="text-xs text-text-muted mt-0.5">{description}</p>
        </div>
      </div>
      {children}
    </Card>
  );
};

export interface AddUserFormProps {
  /** Active only when embedded inside a modal; true by default on standalone page */
  isActive?: boolean;
  /** Layout variant: 'page' uses sectioned cards + sticky bottom bar; 'modal' uses compact layout */
  variant?: 'page' | 'modal';
  onCancel: () => void;
  onUserCreated: (newUser: ManagedUserDTO) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  onSubmittingChange?: (isSubmitting: boolean) => void;
}

export const AddUserForm: React.FC<AddUserFormProps> = ({
  isActive = true,
  variant = 'page',
  onCancel,
  onUserCreated,
  onDirtyChange,
  onSubmittingChange,
}) => {
  const toast = useToast();
  const { user: currentUser } = useAuth();
  const [formData, setFormData] = useState<FormState>(() => ({ ...INITIAL_FORM_STATE }));
  const [errors, setErrors] = useState<FormErrors>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(true);
  const [maritalStatuses, setMaritalStatuses] = useState<CatalogItem[]>([]);
  const [militaryStatuses, setMilitaryStatuses] = useState<CatalogItem[]>([]);
  const [metroLines, setMetroLines] = useState<CatalogItem[]>([]);
  const [sectorRecords, setSectorRecords] = useState<CatalogItem[]>([]);
  const [departmentRecords, setDepartmentRecords] = useState<CatalogItem[]>([]);
  const [jobTitleRecords, setJobTitleRecords] = useState<CatalogItem[]>([]);
  const [leadershipTitleOptions, setLeadershipTitleOptions] = useState<string[]>([]);
  const [retirementAge, setRetirementAge] = useState<number>(60);
  const [catalogLoadError, setCatalogLoadError] = useState<string | null>(null);
  const [hasEdited, setHasEdited] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);

  const isExternalTraining = formData.sectorKey === EXTERNAL_SECTOR_VALUE;

  const departmentsForSelectedSector = useMemo(() => {
    if (isExternalTraining || !formData.sectorKey) return [];
    return departmentRecords.filter((d) => String(d.sectorId ?? '') === formData.sectorKey);
  }, [departmentRecords, formData.sectorKey, isExternalTraining]);

  const departmentOptions = useMemo(() => {
    return departmentsForSelectedSector.map((d) => d.nameAr || d.name || '').filter(Boolean);
  }, [departmentsForSelectedSector]);

  const jobTitleOptionsForSelectedDept = useMemo(() => {
    if (isExternalTraining || jobTitleRecords.length === 0) return [];
    const matchedDept = departmentsForSelectedSector.find(
      (d) => (d.nameAr || d.name || '') === formData.department
    );
    if (!matchedDept) {
      return [];
    }
    return jobTitleRecords
      .filter((j) => j.departmentId == null || String(j.departmentId) === String(matchedDept.id))
      .map((j) => j.nameAr || j.name || '')
      .filter(Boolean);
  }, [jobTitleRecords, departmentsForSelectedSector, formData.department, isExternalTraining]);

  const availableRoleOptions = useMemo<UserRole[]>(() => {
    const candidateRoles: UserRole[] = ['super_admin', 'admin', 'assistant_admin', 'lecturer', 'user'];
    const actorRole = currentUser?.role || 'admin';
    return candidateRoles.filter((role) =>
      canActorManageTargetAccount(actorRole, role, 'create').allowed
    );
  }, [currentUser]);

  useEffect(() => {
    if (!isActive) return;
    let active = true;
    setCatalogLoadError(null);
    Promise.allSettled([
      apiClient<{ maritalStatuses?: CatalogItem[] }>('/api/admin/organization/marital-statuses'),
      apiClient<{ militaryStatuses?: CatalogItem[] }>('/api/admin/organization/military-statuses'),
      apiClient<{ metroLines?: CatalogItem[] }>('/api/admin/organization/metro-lines?activeOnly=true'),
      apiClient<{ sectors?: CatalogItem[] }>('/api/admin/organization/sectors?activeOnly=true'),
      apiClient<{ departments?: CatalogItem[] }>('/api/admin/organization/departments?activeOnly=true'),
      apiClient<{ jobTitles?: CatalogItem[] }>('/api/admin/organization/job-titles?activeOnly=true'),
      apiClient<{ leadershipTitles?: CatalogItem[] }>('/api/admin/organization/leadership-titles?activeOnly=true'),
      apiClient<{ retirementAge?: number }>('/api/admin/organization/retirement-settings'),
    ]).then(([maritalRes, militaryRes, lineRes, sectorRes, deptRes, jobRes, leadershipRes, retirementRes]) => {
      if (!active) return;
      if (retirementRes.status === 'fulfilled' && typeof retirementRes.value.retirementAge === 'number') {
        setRetirementAge(retirementRes.value.retirementAge);
      }
      if (sectorRes.status === 'rejected' || deptRes.status === 'rejected' || jobRes.status === 'rejected') {
        setCatalogLoadError('تعذر تحميل بيانات الهيكل التنظيمي من قاعدة البيانات. يرجى المحاولة لاحقاً.');
      }
      const mList = maritalRes.status === 'fulfilled' ? maritalRes.value.maritalStatuses || [] : [];
      const milList = militaryRes.status === 'fulfilled' ? militaryRes.value.militaryStatuses || [] : [];
      const lList = lineRes.status === 'fulfilled' ? lineRes.value.metroLines || [] : [];
      const sRecords = sectorRes.status === 'fulfilled' ? sectorRes.value.sectors || [] : [];
      const dRecords = deptRes.status === 'fulfilled' ? deptRes.value.departments || [] : [];
      const jRecords = jobRes.status === 'fulfilled' ? jobRes.value.jobTitles || [] : [];
      const ltRecords =
        leadershipRes.status === 'fulfilled' ? leadershipRes.value.leadershipTitles || [] : [];
      const ltNames = ltRecords.map((lt) => lt.nameAr || lt.name || '').filter(Boolean);
      setLeadershipTitleOptions(ltNames);
      setMaritalStatuses(mList);
      setMilitaryStatuses(milList);
      setMetroLines(lList);
      setSectorRecords(sRecords);
      setDepartmentRecords(dRecords);
      setJobTitleRecords(jRecords);
    });
    return () => {
      active = false;
    };
  }, [isActive]);

  useEffect(() => {
    onDirtyChange?.(hasEdited);
  }, [hasEdited, onDirtyChange]);

  useEffect(() => {
    onSubmittingChange?.(isSubmitting);
  }, [isSubmitting, onSubmittingChange]);

  const updateField = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setHasEdited(true);
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (field in errors) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleGenderChange = (nextGender: UserGender) => {
    setHasEdited(true);
    setErrors((prev) => ({ ...prev, gender: undefined, militaryServiceStatusId: undefined }));
    setFormData((prev) => {
      let nextMilitaryId = prev.militaryServiceStatusId;
      if (militaryStatuses.length > 0) {
        const naItem = militaryStatuses.find((m) => m.code === 'not_applicable');
        if (nextGender === 'female' && naItem) {
          nextMilitaryId = String(naItem.id);
        } else if (nextGender === 'male' && naItem && String(naItem.id) === prev.militaryServiceStatusId) {
          nextMilitaryId = '';
        }
      }
      return { ...prev, gender: nextGender, militaryServiceStatusId: nextMilitaryId };
    });
  };

  const expectedRetirementDate = useMemo(
    () => calculateExpectedRetirementDate(formData.nationalId, formData.dateOfBirth, retirementAge),
    [formData.nationalId, formData.dateOfBirth, retirementAge]
  );

  const remainingRetirement = useMemo(
    () => formatRemainingRetirementAr(expectedRetirementDate),
    [expectedRetirementDate]
  );

  const visibleMilitaryStatuses = useMemo(() => {
    if (formData.gender === 'female') {
      const na = militaryStatuses.filter((m) => m.code === 'not_applicable');
      return na.length > 0 ? na : militaryStatuses;
    }
    if (formData.gender === 'male') {
      const maleOnly = militaryStatuses.filter((m) => m.code !== 'not_applicable');
      return maleOnly.length > 0 ? maleOnly : militaryStatuses;
    }
    return militaryStatuses;
  }, [militaryStatuses, formData.gender]);

  const validate = (): boolean => {
    const errs: FormErrors = {};

    if (!formData.name.trim()) {
      errs.name = 'يرجى إدخال الاسم الكامل للمستخدم';
    }

    if (formData.nameEn.trim() && !/^[A-Za-z0-9\s.'-]+$/.test(formData.nameEn.trim())) {
      errs.nameEn = 'يرجى كتابة الاسم بالإنجليزية باستخدام حروف إنجليزية فقط';
    }

    if (formData.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      errs.email = 'صيغة البريد الإلكتروني غير صحيحة';
    }

    const phoneErr = getEgyptMobileLiveError(formData.phone, true);
    if (phoneErr) {
      errs.phone = phoneErr;
    }

    if (!/^[0-9]{14}$/.test(formData.nationalId.trim())) {
      errs.nationalId = 'الرقم القومي يجب أن يتكون من 14 رقماً';
    }

    if (!formData.dateOfBirth) {
      errs.dateOfBirth = 'يرجى تحديد تاريخ الميلاد';
    }

    if (!formData.gender) {
      errs.gender = 'يرجى اختيار النوع';
    }

    if (!formData.maritalStatusId) {
      errs.maritalStatusId = 'يرجى اختيار الحالة الاجتماعية';
    }

    if (!formData.address.trim()) {
      errs.address = 'يرجى إدخال العنوان';
    }

    const primaryQualErr = validatePrimaryQualification(formData.primaryQualification);
    if (primaryQualErr) {
      errs.educationalQualification = primaryQualErr;
    }

    const postgradErr = validatePostgraduateDegrees(formData.postgraduateDegrees);
    if (postgradErr) {
      errs.postgraduateDegrees = postgradErr;
    }

    if (!isExternalTraining && !formData.metroLineId) {
      errs.metroLineId = 'يرجى اختيار خط المترو';
    }

    if (!formData.militaryServiceStatusId) {
      errs.militaryServiceStatusId = 'يرجى اختيار الموقف من التجنيد';
    }

    if (!formData.appointmentDate) {
      errs.appointmentDate = 'يرجى تحديد تاريخ التعيين';
    }

    if (!formData.role) {
      errs.role = 'يرجى اختيار الدور الوظيفي';
    }

    if (!formData.status) {
      errs.status = 'يرجى اختيار حالة الحساب';
    }

    if (
      formData.serviceEndDate &&
      formData.appointmentDate &&
      formData.serviceEndDate < formData.appointmentDate
    ) {
      errs.serviceEndDate = 'تاريخ انتهاء الخدمة لا يمكن أن يسبق تاريخ التعيين';
    }

    if (!isExternalTraining && formData.department.trim() && !formData.jobTitle.trim() && jobTitleOptionsForSelectedDept.length > 0) {
      errs.jobTitle = 'يرجى تحديد المسمى الوظيفي';
    }

    if (!formData.password) {
      errs.password = 'يرجى إدخال كلمة المرور أو استخدام زر التوليد التلقائي';
    } else {
      const pwStrength = evaluatePasswordStrength(formData.password, {
        phone: formData.phone,
        name: formData.name,
      });
      if (!pwStrength.isValidForSave && pwStrength.errorMessage) {
        errs.password = pwStrength.errorMessage;
      }
      if (formData.password !== formData.confirmPassword) {
        errs.confirmPassword = 'كلمة المرور وتأكيدها غير متطابقتين';
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setGeneralError(null);

    if (!validate()) {
      toast.error('يرجى مراجعة الحقول الإلزامية المميزة باللون الأحمر قبل الحفظ.');
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const matchedDeptObj = !isExternalTraining
        ? departmentsForSelectedSector.find((d) => (d.nameAr || d.name || '') === formData.department.trim())
        : undefined;
      const matchedJobObj = !isExternalTraining
        ? jobTitleRecords.find(
            (j) =>
              (j.nameAr || j.name || '') === formData.jobTitle.trim() &&
              (j.departmentId == null || (matchedDeptObj && String(j.departmentId) === String(matchedDeptObj.id)))
          )
        : undefined;

      const payload: CreateUserRequestDTO = {
        name: formData.name.trim(),
        nameEn: formData.nameEn.trim() || undefined,
        username: formData.phone.trim(),
        email: formData.email.trim() ? formData.email.trim().toLowerCase() : undefined,
        phone: formData.phone.trim(),
        gender: formData.gender as UserGender,
        nationalId: formData.nationalId.trim(),
        dateOfBirth: formData.dateOfBirth,
        address: formData.address.trim(),
        educationalQualification: formatPrimaryQualification(formData.primaryQualification),
        postgraduateDegrees: formData.postgraduateDegrees
          .filter((d) => d.title.trim())
          .map((d) => ({
            degreeType: d.degreeType,
            title: d.title.trim(),
            institution: d.institution?.trim() || '',
            year: d.year?.trim() || '',
          })),
        maritalStatusId: formData.maritalStatusId || undefined,
        militaryServiceStatusId: formData.militaryServiceStatusId || undefined,
        appointmentDate: formData.appointmentDate,
        serviceEndDate: formData.serviceEndDate || null,
        registrationType: isExternalTraining ? 'external_training' : 'internal_employee',
        isTemporary: isExternalTraining ? false : formData.isTemporary,
        sectorId: !isExternalTraining && formData.sectorKey ? Number(formData.sectorKey) : null,
        departmentId: matchedDeptObj ? Number(matchedDeptObj.id) : null,
        jobTitleId: matchedJobObj ? Number(matchedJobObj.id) : null,
        metroLineId: isExternalTraining ? null : formData.metroLineId || undefined,
        employeeNumber: formData.employeeNumber.trim() || undefined,
        jobTitle: isExternalTraining ? '' : formData.jobTitle.trim(),
        leadershipTitle: isExternalTraining ? undefined : formData.leadershipTitle.trim() || undefined,
        department: isExternalTraining ? '' : formData.department.trim(),
        role: formData.role as UserRole,
        status: formData.status as UserStatus,
        password: formData.password || undefined,
      };

      const newUser = await userManagementApi.createUser(payload);
      setHasEdited(false);

      if ((newUser as unknown as { approvalRequired?: boolean; message?: string }).approvalRequired) {
        toast.info(
          (newUser as unknown as { message?: string }).message ||
            `تم إرسال طلب إنشاء المستخدم "${payload.name}" للاعتماد؛ بانتظار موافقة مدير النظام.`
        );
      } else {
        toast.success(`تمت إضافة المستخدم "${newUser.name}" بنجاح إلى دليل النظام.`);
      }
      onUserCreated(newUser);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'تعذر إضافة المستخدم. يرجى المحاولة مرة أخرى.';
      setGeneralError(msg);
      toast.error(msg);
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 text-right" noValidate>
      {generalError && (
        <Alert variant="danger" title="تعذر إضافة المستخدم" data-testid="add-user-form-error">
          {generalError}
        </Alert>
      )}

      {/* 1. Personal Information */}
      <SectionWrapper
        variant={variant}
        title="البيانات الشخصية"
        description="الهوية الأساسية وبيانات التواصل للموظف"
        iconName="user"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-name" className="text-xs font-semibold text-text">
              الاسم الكامل <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <input
              id="add-user-name"
              data-testid="add-user-name-input"
              type="text"
              required
              disabled={isSubmitting}
              placeholder="مثال: م. طارق محمد عبد الرحمن"
              value={formData.name}
              onChange={(e) => updateField('name', e.target.value)}
              className={inputClass(errors.name)}
            />
            {errors.name && <span className="text-[11px] text-danger">{errors.name}</span>}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-name-en" className="text-xs font-semibold text-text">
              الاسم بالإنجليزية <span className="text-text-muted font-normal">(اختياري)</span>
            </label>
            <input
              id="add-user-name-en"
              data-testid="add-user-name-en-input"
              type="text"
              disabled={isSubmitting}
              dir="ltr"
              maxLength={255}
              placeholder="e.g. Tarek Mohamed Abdelrahman"
              value={formData.nameEn}
              onChange={(e) => updateField('nameEn', e.target.value)}
              className={inputClass(errors.nameEn, 'text-left')}
            />
            {errors.nameEn && <span className="text-[11px] text-danger">{errors.nameEn}</span>}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="add-user-national-id" className="text-xs font-semibold text-text">
                الرقم القومي (14 رقماً) <span className="text-danger" aria-hidden="true">*</span>
              </label>
              <span
                className={`text-[11px] font-medium tabular-nums ${
                  formData.nationalId.length === 14 ? 'text-success-dark' : 'text-text-muted'
                }`}
                dir="ltr"
              >
                {formData.nationalId.length} / 14
              </span>
            </div>
            <input
              id="add-user-national-id"
              data-testid="add-user-national-id-input"
              type="text"
              inputMode="numeric"
              maxLength={14}
              required
              disabled={isSubmitting}
              dir="ltr"
              placeholder="29501010100001"
              value={formData.nationalId}
              onChange={(e) => {
                const val = sanitizeDigitsOnly(e.target.value, 14);
                updateField('nationalId', val);
                const detectedGender = detectGenderFromNationalId(val);
                if (detectedGender) {
                  handleGenderChange(detectedGender);
                }
                const detectedDob = detectDateOfBirthFromNationalId(val);
                if (detectedDob) {
                  updateField('dateOfBirth', detectedDob);
                }
              }}
              className={inputClass(errors.nationalId, 'text-left')}
            />
            {formData.nationalId.length === 14 &&
              detectDateOfBirthFromNationalId(formData.nationalId) &&
              !errors.nationalId && (
                <span
                  className="text-[11px] text-success-dark font-medium flex items-center gap-1"
                  data-testid="national-id-auto-derived-hint"
                >
                  <Icon name="checkCircle" size="sm" />
                  تم استنتاج تاريخ الميلاد والنوع تلقائياً من الرقم القومي
                </span>
              )}
            {errors.nationalId && (
              <span className="text-[11px] text-danger">{errors.nationalId}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-phone" className="text-xs font-semibold text-text">
              رقم الهاتف (11 رقماً) <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <input
              id="add-user-phone"
              data-testid="add-user-phone-input"
              type="tel"
              inputMode="numeric"
              maxLength={11}
              required
              disabled={isSubmitting}
              dir="ltr"
              placeholder="01012345678"
              value={formData.phone}
              onChange={(e) => {
                const nextPhone = sanitizeEgyptMobile11(e.target.value);
                setHasEdited(true);
                setFormData((prev) => ({ ...prev, phone: nextPhone }));
                setErrors((prev) => ({
                  ...prev,
                  phone: getEgyptMobileLiveError(nextPhone, phoneTouched),
                }));
              }}
              onBlur={() => {
                setPhoneTouched(true);
                setErrors((prev) => ({
                  ...prev,
                  phone: getEgyptMobileLiveError(formData.phone, true),
                }));
              }}
              className={inputClass(errors.phone, 'text-left')}
            />
            {errors.phone && (
              <span className="text-[11px] text-danger" data-testid="add-user-phone-error">
                {errors.phone}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-email" className="text-xs font-semibold text-text">
              البريد الإلكتروني الوظيفي <span className="text-text-muted text-[11px]">(اختياري)</span>
            </label>
            <input
              id="add-user-email"
              data-testid="add-user-email-input"
              type="email"
              disabled={isSubmitting}
              dir="ltr"
              placeholder="e.g. tarek@cairo-metro.com"
              value={formData.email}
              onChange={(e) => updateField('email', e.target.value)}
              className={inputClass(errors.email, 'text-left')}
            />
            {errors.email && <span className="text-[11px] text-danger">{errors.email}</span>}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-dob" className="text-xs font-semibold text-text">
              تاريخ الميلاد <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <input
              id="add-user-dob"
              data-testid="add-user-dob-input"
              type="date"
              required
              disabled={isSubmitting}
              value={formData.dateOfBirth}
              onChange={(e) => updateField('dateOfBirth', e.target.value)}
              className={inputClass(errors.dateOfBirth)}
            />
            {errors.dateOfBirth && (
              <span className="text-[11px] text-danger">{errors.dateOfBirth}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-gender" className="text-xs font-semibold text-text">
              النوع <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <StyledSelect
              id="add-user-gender"
              dataTestId="add-user-gender-input"
              disabled={isSubmitting}
              hasError={Boolean(errors.gender)}
              value={formData.gender}
              placeholder="اختر النوع"
              onChange={(val) => handleGenderChange(val as UserGender)}
              options={[
                { value: 'male', label: 'ذكر' },
                { value: 'female', label: 'أنثى' },
              ]}
            />
            {errors.gender && <span className="text-[11px] text-danger">{errors.gender}</span>}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-marital" className="text-xs font-semibold text-text">
              الحالة الاجتماعية <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <StyledSelect
              id="add-user-marital"
              dataTestId="add-user-marital-input"
              disabled={isSubmitting}
              hasError={Boolean(errors.maritalStatusId)}
              value={formData.maritalStatusId}
              onChange={(val) => updateField('maritalStatusId', val)}
              placeholder="اختر الحالة الاجتماعية"
              emptyMessage="لا توجد حالات اجتماعية مسجلة"
              options={maritalStatuses.map((item) => ({
                value: String(item.id),
                label: formatMaritalStatusByGender(
                  item.code,
                  formData.gender || 'male',
                  item.nameAr || item.name || item.label || item.code || String(item.id)
                ),
              }))}
            />
            {errors.maritalStatusId && (
              <span className="text-[11px] text-danger">{errors.maritalStatusId}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5 md:col-span-2">
            <label htmlFor="add-user-address" className="text-xs font-semibold text-text">
              العنوان <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <input
              id="add-user-address"
              data-testid="add-user-address-input"
              type="text"
              required
              disabled={isSubmitting}
              placeholder="مثال: القاهرة - مدينة نصر - شارع عباس العقاد"
              value={formData.address}
              onChange={(e) => updateField('address', e.target.value)}
              className={inputClass(errors.address)}
            />
            {errors.address && <span className="text-[11px] text-danger">{errors.address}</span>}
          </div>
        </div>
      </SectionWrapper>

      {/* 2. Employment Information */}
      <SectionWrapper
        variant={variant}
        title="البيانات الوظيفية"
        description="الموقع التنظيمي وخط المترو وتواريخ الخدمة"
        iconName="calendar"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-employee-number" className="text-xs font-semibold text-text">
              الرقم الوظيفي <span className="text-text-muted font-normal">(اختياري)</span>
            </label>
            <input
              id="add-user-employee-number"
              data-testid="add-user-employee-number-input"
              type="text"
              dir="ltr"
              maxLength={50}
              disabled={isSubmitting}
              placeholder="مثال: EMP-1042"
              value={formData.employeeNumber}
              onChange={(e) => updateField('employeeNumber', e.target.value)}
              className={inputClass(undefined, 'text-left')}
            />
          </div>

      {catalogLoadError && (
        <Alert variant="warning" title="تعذر تحميل بيانات الهيكل التنظيمي">
          {catalogLoadError}
        </Alert>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="add-user-sector" className="text-xs font-semibold text-text">
          القطاع / نوع التسجيل
        </label>
        <StyledSelect
          id="add-user-sector"
          dataTestId="add-user-sector-input"
          disabled={isSubmitting}
          value={formData.sectorKey}
          searchable
          searchPlaceholder="ابحث عن القطاع..."
          placeholder="اختر القطاع أو متدرب خارجي"
          emptyMessage="لا توجد قطاعات مسجلة"
          onChange={(nextSectorKey) => {
            setHasEdited(true);
            if (nextSectorKey === EXTERNAL_SECTOR_VALUE) {
              setFormData((prev) => ({
                ...prev,
                sectorKey: EXTERNAL_SECTOR_VALUE,
                department: '',
                jobTitle: '',
                leadershipTitle: '',
                metroLineId: '',
              }));
              return;
            }
            setFormData((prev) => ({
              ...prev,
              sectorKey: nextSectorKey,
              department: '',
              jobTitle: '',
            }));
          }}
          options={[
            ...sectorRecords.map((sec) => ({
              value: String(sec.id),
              label:
                sec.isOfficialSector === false
                  ? `${sec.nameAr || sec.name} (مجموعة تنظيمية)`
                  : sec.nameAr || sec.name || String(sec.id),
            })),
            { value: EXTERNAL_SECTOR_VALUE, label: 'متدرب خارجي (تسجيل خارج الهيكل)' },
          ]}
        />
      </div>

      {isExternalTraining ? (
        <div className="md:col-span-2 p-3 rounded-lg bg-info/10 border border-info/30 text-xs text-text-heading" data-testid="add-user-external-notice">
          <strong>متدرب خارجي:</strong> تم ضبط حالة التسجيل تلقائياً كمتدرب خارجي؛ لا يتبع أي قطاع أو إدارة أو مسمى وظيفي داخلي ولا يُطلب اختيار خط مترو.
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-dept" className="text-xs font-semibold text-text">
              الإدارة
            </label>
            <StyledSelect
              id="add-user-dept"
              dataTestId="add-user-dept-input"
              disabled={isSubmitting || !formData.sectorKey}
              hasError={Boolean(errors.department)}
              value={formData.department}
              searchable
              searchPlaceholder="ابحث عن الإدارة..."
              placeholder={formData.sectorKey ? 'اختر الإدارة' : 'يرجى اختيار قطاع أولاً'}
              emptyMessage="لا توجد إدارات تابعة لهذا القطاع"
              onChange={(nextDept) => {
                updateField('department', nextDept);
                updateField('jobTitle', '');
              }}
              options={departmentOptions.map((dept) => ({ value: dept, label: dept }))}
            />
            {errors.department && (
              <span className="text-[11px] text-danger">{errors.department}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-job" className="text-xs font-semibold text-text">
              المسمى الوظيفي{' '}
              {formData.department.trim() ? (
                <span className="text-danger" aria-hidden="true">*</span>
              ) : (
                <span className="text-text-muted font-normal">(غير متاح بدون إدارة)</span>
              )}
            </label>
            <StyledSelect
              id="add-user-job"
              dataTestId="add-user-job-input"
              disabled={isSubmitting || !formData.department.trim()}
              hasError={Boolean(errors.jobTitle)}
              value={formData.jobTitle}
              searchable
              searchPlaceholder="ابحث عن المسمى الوظيفي..."
              placeholder={
                formData.department.trim()
                  ? 'اختر المسمى الوظيفي'
                  : 'يرجى اختيار إدارة أولاً'
              }
              emptyMessage="لا توجد مسميات وظيفية مسجلة لهذه الإدارة"
              onChange={(val) => updateField('jobTitle', val)}
              options={jobTitleOptionsForSelectedDept.map((title) => ({
                value: title,
                label: title,
              }))}
            />
            {errors.jobTitle && <span className="text-[11px] text-danger">{errors.jobTitle}</span>}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-leadership" className="text-xs font-semibold text-text">
              الصفة القيادية / الإشرافية <span className="text-[11px] text-text-muted font-normal">(اختياري)</span>
            </label>
            <StyledSelect
              id="add-user-leadership"
              dataTestId="add-user-leadership-input"
              disabled={isSubmitting}
              value={formData.leadershipTitle}
              onChange={(val) => updateField('leadershipTitle', val)}
              placeholder="بدون"
              emptyMessage="لا توجد مسميات قيادية"
              options={[
                { value: '', label: 'بدون' },
                ...leadershipTitleOptions.map((title) => ({ value: title, label: title })),
              ]}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-metro-line" className="text-xs font-semibold text-text">
              خط المترو <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <StyledSelect
              id="add-user-metro-line"
              dataTestId="add-user-metro-line-input"
              disabled={isSubmitting}
              hasError={Boolean(errors.metroLineId)}
              value={formData.metroLineId}
              onChange={(val) => updateField('metroLineId', val)}
              placeholder="اختر خط المترو"
              emptyMessage="لا توجد خطوط مترو مسجلة"
              options={metroLines.map((item) => ({
                value: String(item.id),
                label: item.nameAr || item.name || item.label || item.code || String(item.id),
              }))}
            />
            {errors.metroLineId && (
              <span className="text-[11px] text-danger">{errors.metroLineId}</span>
            )}
          </div>
        </>
      )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-military" className="text-xs font-semibold text-text">
              الموقف من التجنيد <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <StyledSelect
              id="add-user-military"
              dataTestId="add-user-military-input"
              disabled={isSubmitting || formData.gender === 'female'}
              hasError={Boolean(errors.militaryServiceStatusId)}
              value={formData.militaryServiceStatusId}
              onChange={(val) => updateField('militaryServiceStatusId', val)}
              placeholder="اختر الموقف من التجنيد"
              emptyMessage="لا توجد حالات تجنيد مسجلة"
              options={visibleMilitaryStatuses.map((item) => ({
                value: String(item.id),
                label: item.nameAr || item.name || item.label || item.code || String(item.id),
              }))}
            />
            {errors.militaryServiceStatusId && (
              <span className="text-[11px] text-danger">{errors.militaryServiceStatusId}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-appointment" className="text-xs font-semibold text-text">
              تاريخ التعيين <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <input
              id="add-user-appointment"
              data-testid="add-user-appointment-input"
              type="date"
              required
              disabled={isSubmitting}
              value={formData.appointmentDate}
              onChange={(e) => updateField('appointmentDate', e.target.value)}
              className={inputClass(errors.appointmentDate)}
            />
            {errors.appointmentDate && (
              <span className="text-[11px] text-danger">{errors.appointmentDate}</span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-service-end" className="text-xs font-semibold text-text">
              تاريخ انتهاء الخدمة <span className="text-text-muted text-[11px]">(اختياري)</span>
            </label>
            <input
              id="add-user-service-end"
              data-testid="add-user-service-end-input"
              type="date"
              disabled={isSubmitting}
              value={formData.serviceEndDate}
              onChange={(e) => updateField('serviceEndDate', e.target.value)}
              className={inputClass(errors.serviceEndDate)}
            />
            {errors.serviceEndDate && (
              <span className="text-[11px] text-danger">{errors.serviceEndDate}</span>
            )}
          </div>

          {!isExternalTraining && (
            <div className="md:col-span-2 flex items-center gap-2.5 pt-1">
              <input
                id="add-user-is-temporary"
                data-testid="add-user-is-temporary-checkbox"
                type="checkbox"
                disabled={isSubmitting}
                checked={formData.isTemporary}
                onChange={(e) => updateField('isTemporary', e.target.checked)}
                className="w-4 h-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
              />
              <label htmlFor="add-user-is-temporary" className="text-xs font-semibold text-text cursor-pointer select-none">
                موظف بعقد مؤقت <span className="text-text-muted font-normal">(يُميَّز بشارة «مؤقت» في المنصة)</span>
              </label>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-expected-retirement" className="text-xs font-semibold text-text">
              تاريخ التقاعد المحتمل{' '}
              <span className="text-text-muted text-[11px] font-normal">
                (تلقائي على سن {retirementAge} سنة)
              </span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="add-user-expected-retirement"
                data-testid="add-user-expected-retirement-input"
                type="text"
                disabled
                tabIndex={-1}
                dir={expectedRetirementDate ? 'ltr' : 'rtl'}
                value={expectedRetirementDate || ''}
                placeholder="يُحسب تلقائياً من الرقم القومي"
                className={`${INPUT_BASE} border-border bg-bg-alt/60 text-text-muted pointer-events-none select-none cursor-not-allowed flex-1 ${
                  expectedRetirementDate ? 'text-left font-mono' : 'text-right'
                }`}
              />
              {remainingRetirement && (
                <span
                  data-testid="add-user-remaining-retirement-badge"
                  className={`shrink-0 px-2.5 py-2 rounded-lg text-xs font-bold border whitespace-nowrap ${
                    remainingRetirement.isReached
                      ? 'bg-danger-light text-danger border-danger/20'
                      : 'bg-primary/10 text-primary border-primary/20'
                  }`}
                >
                  {remainingRetirement.label}
                </span>
              )}
            </div>
          </div>
        </div>
      </SectionWrapper>

      {/* 3. Education Information */}
      <SectionWrapper
        variant={variant}
        title="المؤهلات العلمية"
        description="المؤهل الدراسي المسجل بملف الموظف"
        iconName="award"
      >
        <div className="grid grid-cols-1 gap-4">
          <PrimaryQualificationFields
            value={formData.primaryQualification}
            onChange={(next) => {
              updateField('primaryQualification', next);
              if (errors.educationalQualification) {
                setErrors((prev) => ({ ...prev, educationalQualification: undefined }));
              }
            }}
            disabled={isSubmitting}
            error={errors.educationalQualification}
            testIdPrefix="add-user-qual"
          />

          <PostgraduateDegreesEditor
            value={formData.postgraduateDegrees}
            onChange={(next) => {
              updateField('postgraduateDegrees', next);
              if (errors.postgraduateDegrees) {
                setErrors((prev) => ({ ...prev, postgraduateDegrees: undefined }));
              }
            }}
            disabled={isSubmitting}
            error={errors.postgraduateDegrees}
            testIdPrefix="add-user-postgrad"
          />
        </div>
      </SectionWrapper>

      {/* 4. Account & Permissions */}
      <SectionWrapper
        variant={variant}
        title="الحساب والصلاحيات"
        description="الدور الوظيفي في المنصة وحالة التفعيل وبيانات الدخول"
        iconName="shield"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-role" className="text-xs font-semibold text-text">
              الدور الوظيفي <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <StyledSelect
              id="add-user-role"
              dataTestId="add-user-role-input"
              disabled={isSubmitting}
              hasError={Boolean(errors.role)}
              value={formData.role}
              placeholder="اختر الدور الوظيفي"
              onChange={(val) => updateField('role', val as UserRole)}
              options={availableRoleOptions.map((role) => ({
                value: role,
                label: `${USER_ROLE_LABELS_AR[role]} (${
                  role === 'user'
                    ? 'متدرب'
                    : role === 'lecturer'
                    ? 'محاضر'
                    : role === 'assistant_admin'
                    ? 'مساعد مدير'
                    : role === 'admin'
                    ? 'مدير النظام'
                    : 'المسؤول الأعلى'
                })`,
              }))}
            />
            {errors.role && <span className="text-[11px] text-danger">{errors.role}</span>}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="add-user-status" className="text-xs font-semibold text-text">
              حالة الحساب الأولية <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <StyledSelect
              id="add-user-status"
              dataTestId="add-user-status-input"
              disabled={isSubmitting}
              hasError={Boolean(errors.status)}
              value={formData.status}
              placeholder="اختر حالة الحساب"
              onChange={(val) => updateField('status', val as UserStatus)}
              options={[
                { value: 'active', label: `${USER_STATUS_LABELS_AR.active} (متاح للدخول والترشيح)` },
                { value: 'suspended', label: `${USER_STATUS_LABELS_AR.suspended} (معطل)` },
              ]}
            />
            {errors.status && <span className="text-[11px] text-danger">{errors.status}</span>}
          </div>

          <div className="md:col-span-2 pt-3 border-t border-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-text">
                  كلمة المرور المبدئية <span className="text-danger" aria-hidden="true">*</span>
                </div>
                <p className="text-[11px] text-text-muted mt-0.5">
                  تُدار كلمات المرور من قِبل مدير النظام فقط؛ يمكنك تعديل الكلمة أو توليد كلمة مرور قوية ونسخها للمستخدم.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    const generated = generateStrongPassword(12);
                    setHasEdited(true);
                    setShowPassword(true);
                    setFormData((prev) => ({
                      ...prev,
                      password: generated,
                      confirmPassword: generated,
                    }));
                    setErrors((prev) => ({
                      ...prev,
                      password: undefined,
                      confirmPassword: undefined,
                    }));
                  }}
                  data-testid="add-user-generate-password-btn"
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 transition-colors inline-flex items-center gap-1.5 cursor-pointer font-medium"
                >
                  <Icon name="refresh" size="sm" />
                  <span>توليد كلمة مرور</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting || !formData.password}
                  onClick={async () => {
                    const ok = await copyTextToClipboard(formData.password);
                    if (ok) {
                      toast.success('تم نسخ كلمة المرور المبدئية بنجاح.');
                    } else {
                      toast.error('تعذر النسخ التلقائي؛ يمكنك تحديد كلمة المرور ونسخها يدوياً.');
                    }
                  }}
                  data-testid="add-user-copy-password-btn"
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-surface text-text hover:bg-bg transition-colors inline-flex items-center gap-1.5 cursor-pointer font-medium disabled:opacity-50"
                >
                  <Icon name="copy" size="sm" />
                  <span>نسخ</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowPassword((prev) => !prev)}
                  data-testid="add-user-toggle-password-btn"
                  className="text-xs px-2 py-1.5 rounded-lg text-primary hover:bg-primary/5 transition-colors inline-flex items-center gap-1 cursor-pointer"
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size="sm" />
                  <span>{showPassword ? 'إخفاء' : 'إظهار'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="add-user-password" className="text-xs font-semibold text-text">
                  كلمة المرور <span className="text-danger" aria-hidden="true">*</span>
                </label>
                <input
                  id="add-user-password"
                  data-testid="add-user-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  disabled={isSubmitting}
                  dir={formData.password ? 'ltr' : 'rtl'}
                  placeholder="8 أحرف على الأقل (حرف كبير وصغير ورقم)"
                  value={formData.password}
                  onChange={(e) => {
                    const nextPw = e.target.value;
                    setHasEdited(true);
                    setFormData((prev) => ({ ...prev, password: nextPw }));
                    setErrors((prev) => ({
                      ...prev,
                      password: undefined,
                      confirmPassword:
                        formData.confirmPassword && nextPw !== formData.confirmPassword
                          ? 'كلمة المرور وتأكيدها غير متطابقتين'
                          : undefined,
                    }));
                  }}
                  className={inputClass(
                    errors.password,
                    formData.password ? 'text-left font-mono' : 'text-right'
                  )}
                />
                {errors.password && (
                  <span className="text-[11px] text-danger" data-testid="add-user-password-error">
                    {errors.password}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="add-user-confirm-password" className="text-xs font-semibold text-text">
                  تأكيد كلمة المرور <span className="text-danger" aria-hidden="true">*</span>
                </label>
                <input
                  id="add-user-confirm-password"
                  data-testid="add-user-confirm-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  disabled={isSubmitting}
                  dir={formData.confirmPassword ? 'ltr' : 'rtl'}
                  placeholder="أعد إدخال كلمة المرور"
                  value={formData.confirmPassword}
                  onChange={(e) => {
                    const nextConfirm = e.target.value;
                    setHasEdited(true);
                    setFormData((prev) => ({ ...prev, confirmPassword: nextConfirm }));
                    setErrors((prev) => ({
                      ...prev,
                      confirmPassword:
                        nextConfirm && nextConfirm !== formData.password
                          ? 'كلمة المرور وتأكيدها غير متطابقتين'
                          : undefined,
                    }));
                  }}
                  className={inputClass(
                    errors.confirmPassword,
                    formData.confirmPassword ? 'text-left font-mono' : 'text-right'
                  )}
                />
                {errors.confirmPassword && (
                  <span className="text-[11px] text-danger" data-testid="add-user-confirm-password-error">
                    {errors.confirmPassword}
                  </span>
                )}
              </div>
            </div>

            <PasswordStrengthPanel
              password={formData.password}
              phone={formData.phone}
              name={formData.name}
              testIdPrefix="add-user-password-strength"
            />
          </div>
        </div>
      </SectionWrapper>

      {/* Sticky Action Bar (Page) or Standard Footer (Modal) */}
      {variant === 'page' ? (
        <div
          data-testid="add-user-sticky-bar"
          className="sticky bottom-0 z-20 bg-surface/95 backdrop-blur-sm border border-border rounded-xl shadow-sm px-4 sm:px-6 py-3.5 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <p className="text-xs text-text-muted">
            {hasEdited ? 'توجد تغييرات غير محفوظة' : 'الحقول المميزة بعلامة (*) إلزامية'}
          </p>
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancel}
              disabled={isSubmitting}
              data-testid="add-user-cancel-btn"
              className="flex-1 sm:flex-initial"
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isSubmitting}
              disabled={isSubmitting}
              data-testid="add-user-submit-btn"
              className="flex-1 sm:flex-initial"
            >
              <Icon name="plus" size="sm" className="ml-1.5" />
              إنشاء المستخدم
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={isSubmitting}
            data-testid="add-user-cancel-btn"
          >
            إلغاء
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            disabled={isSubmitting}
            data-testid="add-user-submit-btn"
          >
            إضافة المستخدم
          </Button>
        </div>
      )}
    </form>
  );
};
