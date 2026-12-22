import React, { useState, useEffect, useMemo, useRef } from 'react';
import { apiClient } from '@/core/api/apiClient';
import { Modal } from '@/shared/ui/Modal';
import { Button } from '@/shared/ui/Button';
import { Alert } from '@/shared/ui/Alert';
import { Icon } from '@/shared/ui/Icon';
import { useToast } from '@/shared/ui/Toast';
import {
  formatMaritalStatusByGender,
  detectDateOfBirthFromNationalId,
  detectGenderFromNationalId,
  calculateExpectedRetirementDate,
  formatRemainingRetirementAr,
  type CreateUserRequestDTO,
  type ManagedUserDTO,
  type PostgraduateDegreeItem,
  type UserGender,
} from '@/core/user-management/types';
import { userManagementApi } from '../services/userManagementApi';
import { StyledSelect } from './StyledSelect';
import {
  EMPTY_PRIMARY_QUALIFICATION,
  PostgraduateDegreesEditor,
  PrimaryQualificationFields,
  formatPrimaryQualification,
  parsePrimaryQualification,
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

export interface EditUserModalProps {
  isOpen: boolean;
  user: ManagedUserDTO | null;
  onClose: () => void;
  onSuccess: (updatedName?: string) => void;
}

const INPUT_CLASS =
  'w-full bg-bg text-text text-sm rounded-lg border border-border focus:border-primary py-2 px-3 transition-colors outline-none';

export const EditUserModal: React.FC<EditUserModalProps> = ({
  isOpen,
  user,
  onClose,
  onSuccess,
}) => {
  const toast = useToast();
  const [name, setName] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState<UserGender>('male');
  const [nationalId, setNationalId] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [address, setAddress] = useState('');
  const [primaryQualification, setPrimaryQualification] = useState<PrimaryQualificationValue>({
    ...EMPTY_PRIMARY_QUALIFICATION,
  });
  const [postgraduateDegrees, setPostgraduateDegrees] = useState<PostgraduateDegreeItem[]>([]);
  const [maritalStatusId, setMaritalStatusId] = useState('');
  const [militaryServiceStatusId, setMilitaryServiceStatusId] = useState('');
  const [metroLineId, setMetroLineId] = useState('');
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [sectorKey, setSectorKey] = useState('');
  const [department, setDepartment] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [leadershipTitle, setLeadershipTitle] = useState('');
  const [appointmentDate, setAppointmentDate] = useState('');
  const [serviceEndDate, setServiceEndDate] = useState('');
  const [isTemporary, setIsTemporary] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [maritalStatuses, setMaritalStatuses] = useState<CatalogItem[]>([]);
  const [militaryStatuses, setMilitaryStatuses] = useState<CatalogItem[]>([]);
  const [metroLines, setMetroLines] = useState<CatalogItem[]>([]);
  const [sectorRecords, setSectorRecords] = useState<CatalogItem[]>([]);
  const [departmentRecords, setDepartmentRecords] = useState<CatalogItem[]>([]);
  const [jobTitleRecords, setJobTitleRecords] = useState<CatalogItem[]>([]);
  const [leadershipTitleOptions, setLeadershipTitleOptions] = useState<string[]>([]);
  const [retirementAge, setRetirementAge] = useState<number>(60);

  const [isLoadingCatalogs, setIsLoadingCatalogs] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorPopoutMessage, setErrorPopoutMessage] = useState<string | null>(null);
  const [errorFieldId, setErrorFieldId] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | undefined>(undefined);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const errorAlertRef = useRef<HTMLDivElement>(null);

  const reportSaveError = (message: string, fieldId?: string) => {
    setError(message);
    setErrorFieldId(fieldId || null);
    setErrorPopoutMessage(message);
  };

  const handleErrorPopoutContinue = () => {
    setErrorPopoutMessage(null);
    if (errorAlertRef.current && typeof errorAlertRef.current.scrollIntoView === 'function') {
      errorAlertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (errorFieldId && typeof document !== 'undefined') {
      const targetEl = document.getElementById(errorFieldId);
      if (targetEl && typeof targetEl.focus === 'function') {
        targetEl.focus();
      }
    }
  };

  useEffect(() => {
    if (!isOpen || !user) return;
    setError(null);
    setErrorPopoutMessage(null);
    setErrorFieldId(null);
    setPhoneError(undefined);
    setPhoneTouched(false);
    setName(user.name || '');
    setNameEn(user.nameEn || '');
    setPhone(sanitizeEgyptMobile11(user.phone || user.phoneE164 || ''));
    const rawEmail = (user.email || '').trim();
    setEmail(
      rawEmail && rawEmail !== user.phone && rawEmail !== user.phoneE164 && rawEmail.includes('@')
        ? rawEmail
        : ''
    );
    const initialGender: UserGender =
      user.gender === 'female' || user.gender === 'male'
        ? user.gender
        : detectGenderFromNationalId(user.nationalId || '') || 'male';
    setGender(initialGender);
    setNationalId(user.nationalId || '');
    setDateOfBirth(user.dateOfBirth || '');
    setAddress(user.address || '');
    setPrimaryQualification(parsePrimaryQualification(user.educationalQualification));
    setPostgraduateDegrees(Array.isArray(user.postgraduateDegrees) ? user.postgraduateDegrees : []);
    setEmployeeNumber(user.employeeNumber || '');
    const initialExternal = user.registrationType === 'external_training';
    setSectorKey(
      initialExternal
        ? EXTERNAL_SECTOR_VALUE
        : user.sectorId != null
          ? String(user.sectorId)
          : ''
    );
    setDepartment(initialExternal ? '' : user.department || '');
    setJobTitle(initialExternal ? '' : user.jobTitle || '');
    setLeadershipTitle(initialExternal ? '' : user.leadershipTitle || '');
    setAppointmentDate(user.appointmentDate || '');
    setServiceEndDate(user.serviceEndDate || '');
    setIsTemporary(initialExternal ? false : Boolean(user.isTemporary));
    setNewPassword('');
    setConfirmPassword('');
    setShowPassword(false);

    let active = true;
    setIsLoadingCatalogs(true);
    Promise.allSettled([
      apiClient<{ maritalStatuses?: CatalogItem[] }>('/api/admin/organization/marital-statuses'),
      apiClient<{ militaryStatuses?: CatalogItem[] }>('/api/admin/organization/military-statuses'),
      apiClient<{ metroLines?: CatalogItem[] }>('/api/admin/organization/metro-lines'),
      apiClient<{ sectors?: CatalogItem[] }>('/api/admin/organization/sectors'),
      apiClient<{ departments?: CatalogItem[] }>('/api/admin/organization/departments'),
      apiClient<{ jobTitles?: CatalogItem[] }>('/api/admin/organization/job-titles'),
      apiClient<{ leadershipTitles?: CatalogItem[] }>('/api/admin/organization/leadership-titles'),
      apiClient<{ retirementAge?: number }>('/api/admin/organization/retirement-settings'),
    ])
      .then(([maritalRes, militaryRes, lineRes, sectorRes, deptRes, jobRes, leadershipRes, retirementRes]) => {
        if (!active) return;
        if (retirementRes.status === 'fulfilled' && typeof retirementRes.value.retirementAge === 'number') {
          setRetirementAge(retirementRes.value.retirementAge);
        }
        const mList = maritalRes.status === 'fulfilled' ? maritalRes.value.maritalStatuses || [] : [];
        const milList = militaryRes.status === 'fulfilled' ? militaryRes.value.militaryStatuses || [] : [];
        const lList = lineRes.status === 'fulfilled' ? lineRes.value.metroLines || [] : [];
        const sList = sectorRes.status === 'fulfilled' ? sectorRes.value.sectors || [] : [];
        const dList = deptRes.status === 'fulfilled' ? deptRes.value.departments || [] : [];
        const jList = jobRes.status === 'fulfilled' ? jobRes.value.jobTitles || [] : [];
        const ltRecords =
          leadershipRes.status === 'fulfilled' ? leadershipRes.value.leadershipTitles || [] : [];
        const ltNames = ltRecords
          .filter((lt) => lt.isActive !== false || (lt.nameAr || lt.name || '') === user.leadershipTitle)
          .map((lt) => lt.nameAr || lt.name || '')
          .filter(Boolean);
        setLeadershipTitleOptions(ltNames);

        setMaritalStatuses(mList);
        setMilitaryStatuses(milList);
        setMetroLines(lList);
        setSectorRecords(sList);
        setDepartmentRecords(dList);
        setJobTitleRecords(jList);

        if (!initialExternal && user.sectorId == null && user.department) {
          const matchedDept = dList.find((d) => (d.nameAr || d.name || '') === user.department);
          if (matchedDept?.sectorId != null) {
            setSectorKey(String(matchedDept.sectorId));
          }
        }

        const matchedMarital =
          (user.maritalStatusId != null
            ? mList.find((m) => String(m.id) === String(user.maritalStatusId))
            : undefined) ||
          mList.find(
            (m) =>
              (m.nameAr || m.name) === user.maritalStatus ||
              formatMaritalStatusByGender(m.code, initialGender, m.nameAr || '') === user.maritalStatus
          );
        const matchedMilitary =
          (user.militaryServiceStatusId != null
            ? milList.find((m) => String(m.id) === String(user.militaryServiceStatusId))
            : undefined) ||
          milList.find((m) => (m.nameAr || m.name) === user.militaryServiceStatus);
        const matchedLine =
          (user.metroLineId != null
            ? lList.find((l) => String(l.id) === String(user.metroLineId))
            : undefined) ||
          (user.metroLine
            ? lList.find((l) => (l.nameAr || l.name) === user.metroLine)
            : undefined);

        setMaritalStatusId(matchedMarital ? String(matchedMarital.id) : mList[0] ? String(mList[0].id) : '');
        const naMil = milList.find((m) => m.code === 'not_applicable');
        setMilitaryServiceStatusId(
          matchedMilitary
            ? String(matchedMilitary.id)
            : initialGender === 'female' && naMil
              ? String(naMil.id)
              : milList[0]
                ? String(milList[0].id)
                : ''
        );
        setMetroLineId(matchedLine ? String(matchedLine.id) : '');
      })
      .finally(() => {
        if (active) setIsLoadingCatalogs(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, user]);

  const isExternalTraining = sectorKey === EXTERNAL_SECTOR_VALUE;

  const visibleSectorOptions = useMemo(() => {
    return sectorRecords
      .filter((s) => s.isActive !== false || String(s.id) === sectorKey)
      .map((s) => ({
        value: String(s.id),
        label: `${s.nameAr || s.name || s.id}${s.isOfficialSector === false ? ' (مجموعة تنظيمية)' : ''}${s.isActive === false ? ' (غير نشط)' : ''
          }`,
      }));
  }, [sectorRecords, sectorKey]);

  const departmentsForSelectedSector = useMemo(() => {
    if (isExternalTraining || !sectorKey) return [];
    return departmentRecords.filter(
      (d) =>
        String(d.sectorId ?? '') === sectorKey &&
        (d.isActive !== false || (d.nameAr || d.name || '') === department)
    );
  }, [departmentRecords, sectorKey, isExternalTraining, department]);

  const departmentOptions = useMemo(() => {
    const apiDepts = departmentsForSelectedSector.map((d) => ({
      value: d.nameAr || d.name || '',
      label: `${d.nameAr || d.name || ''}${d.isActive === false ? ' (غير نشط)' : ''}`,
    })).filter((x) => Boolean(x.value));
    if (!isExternalTraining && department && !apiDepts.some((x) => x.value === department)) {
      return [{ value: department, label: `${department}${user?.departmentIsActive === false ? ' (غير نشط)' : ''}` }, ...apiDepts];
    }
    return apiDepts;
  }, [departmentsForSelectedSector, department, isExternalTraining, user?.departmentIsActive]);

  const jobTitleOptionsForDept = useMemo(() => {
    if (isExternalTraining) return [];
    const matchedDept = departmentsForSelectedSector.find((d) => (d.nameAr || d.name || '') === department);
    const catalogTitles =
      matchedDept && jobTitleRecords.length > 0
        ? jobTitleRecords
            .filter(
              (j) =>
                (j.departmentId == null || String(j.departmentId) === String(matchedDept.id)) &&
                (j.isActive !== false || (j.nameAr || j.name || '') === jobTitle)
            )
            .map((j) => j.nameAr || j.name || '')
            .filter(Boolean)
        : [];
    const currentTrimmed = jobTitle.trim();
    if (currentTrimmed && !catalogTitles.includes(currentTrimmed)) {
      return [currentTrimmed, ...catalogTitles];
    }
    return catalogTitles;
  }, [jobTitleRecords, departmentsForSelectedSector, department, isExternalTraining, jobTitle]);

  const filteredJobTitles = useMemo(() => {
    const query = jobTitle.trim();
    if (!query || jobTitleOptionsForDept.includes(query)) return jobTitleOptionsForDept;
    const matches = jobTitleOptionsForDept.filter((t) => t.includes(query));
    return matches.length > 0 ? matches : jobTitleOptionsForDept;
  }, [jobTitle, jobTitleOptionsForDept]);

  const handleGenderChange = (nextGender: UserGender) => {
    setGender(nextGender);
    if (militaryStatuses.length > 0) {
      const naItem = militaryStatuses.find((m) => m.code === 'not_applicable');
      const firstMale = militaryStatuses.find((m) => m.code !== 'not_applicable');
      if (nextGender === 'female' && naItem) {
        setMilitaryServiceStatusId(String(naItem.id));
      } else if (nextGender === 'male' && naItem && String(naItem.id) === militaryServiceStatusId && firstMale) {
        setMilitaryServiceStatusId(String(firstMale.id));
      }
    }
  };

  const visibleMilitaryStatuses = useMemo(() => {
    if (gender === 'female') {
      const na = militaryStatuses.filter((m) => m.code === 'not_applicable');
      return na.length > 0 ? na : militaryStatuses;
    }
    const maleOnly = militaryStatuses.filter((m) => m.code !== 'not_applicable');
    return maleOnly.length > 0 ? maleOnly : militaryStatuses;
  }, [militaryStatuses, gender]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || isSubmitting || isLoadingCatalogs) return;
    setError(null);
    setErrorPopoutMessage(null);
    setErrorFieldId(null);

    if (!name.trim()) {
      reportSaveError('الاسم الكامل مطلوب.', 'edit-user-name');
      return;
    }

    const nextPhoneError = getEgyptMobileLiveError(phone, true);
    if (nextPhoneError) {
      setPhoneTouched(true);
      setPhoneError(nextPhoneError);
      reportSaveError(nextPhoneError, 'edit-user-phone');
      return;
    }

    if (nationalId.trim() && !/^\d{14}$/.test(nationalId.trim())) {
      reportSaveError('الرقم القومي يجب أن يتكون من 14 رقماً.', 'edit-user-nid');
      return;
    }

    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      reportSaveError('يرجى إدخال بريد إلكتروني صحيح أو ترك الحقل فارغاً.', 'edit-user-email');
      return;
    }

    if (serviceEndDate && appointmentDate && serviceEndDate < appointmentDate) {
      reportSaveError('تاريخ انتهاء الخدمة لا يمكن أن يسبق تاريخ التعيين.', 'edit-user-service-end');
      return;
    }

    if (newPassword) {
      const pwEval = evaluatePasswordStrength(newPassword, { phone, name });
      if (!pwEval.isValidForSave && pwEval.errorMessage) {
        reportSaveError(pwEval.errorMessage, 'edit-user-password');
        return;
      }
      if (newPassword !== confirmPassword) {
        reportSaveError('كلمة المرور الجديدة وتأكيدها غير متطابقتين.', 'edit-user-confirm-password');
        return;
      }
    }

    const primaryQualErr = validatePrimaryQualification(primaryQualification, {
      allowPartialLegacy: true,
    });
    if (primaryQualErr) {
      reportSaveError(primaryQualErr);
      return;
    }
    const postgradErr = validatePostgraduateDegrees(postgraduateDegrees);
    if (postgradErr) {
      reportSaveError(postgradErr);
      return;
    }

    setIsSubmitting(true);
    try {
      const matchedDeptObj = !isExternalTraining
        ? departmentsForSelectedSector.find((d) => (d.nameAr || d.name || '') === department.trim())
        : undefined;
      const matchedJobObj = !isExternalTraining
        ? jobTitleRecords.find(
            (j) =>
              (j.nameAr || j.name || '') === jobTitle.trim() &&
              (j.departmentId == null ||
                (matchedDeptObj && String(j.departmentId) === String(matchedDeptObj.id)))
          ) || jobTitleRecords.find((j) => (j.nameAr || j.name || '') === jobTitle.trim())
        : undefined;

      const payload: Record<string, unknown> = {
        name: name.trim(),
        nameEn: nameEn.trim(),
        phone: phone.trim(),
        email: email.trim() || '',
        gender,
        nationalId: nationalId.trim(),
        dateOfBirth,
        address: address.trim(),
        educationalQualification: formatPrimaryQualification(primaryQualification),
        postgraduateDegrees: postgraduateDegrees
          .filter((d) => d.title.trim())
          .map((d) => ({
            degreeType: d.degreeType,
            title: d.title.trim(),
            institution: d.institution?.trim() || '',
            year: d.year?.trim() || '',
          })),
        maritalStatusId: maritalStatusId || undefined,
        militaryServiceStatusId: militaryServiceStatusId || undefined,
        registrationType: isExternalTraining ? 'external_training' : 'internal_employee',
        isTemporary: isExternalTraining ? false : isTemporary,
        sectorId: !isExternalTraining && sectorKey ? Number(sectorKey) : null,
        departmentId: matchedDeptObj
          ? Number(matchedDeptObj.id)
          : !isExternalTraining && department.trim() && department.trim() === (user.department || '').trim() && user.departmentId != null
            ? Number(user.departmentId)
            : null,
        jobTitleId: matchedJobObj
          ? Number(matchedJobObj.id)
          : !isExternalTraining && jobTitle.trim() && jobTitle.trim() === (user.jobTitle || '').trim() && user.jobTitleId != null
            ? Number(user.jobTitleId)
            : null,
        metroLineId: isExternalTraining ? null : metroLineId || null,
        employeeNumber: employeeNumber.trim(),
        department: isExternalTraining ? '' : department.trim(),
        jobTitle: isExternalTraining ? '' : jobTitle.trim(),
        leadershipTitle: isExternalTraining ? '' : leadershipTitle.trim(),
        appointmentDate,
        serviceEndDate: serviceEndDate || null,
      };
      if (newPassword) {
        payload.password = newPassword;
      }
      await userManagementApi.updateUser(user.id, payload as Partial<CreateUserRequestDTO>);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('metrolms:user-updated', { detail: { userId: String(user.id) } }));
      }
      onSuccess(name.trim());
      onClose();
    } catch (err: unknown) {
      reportSaveError(err instanceof Error ? err.message : 'تعذر تحديث بيانات المستخدم.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
    <Modal
      isOpen={isOpen}
      onClose={() => !isSubmitting && !errorPopoutMessage && onClose()}
      title="تعديل البيانات الشخصية والوظيفية"
      size="2xl"
      dataTestId="edit-user-modal"
    >
      <form onSubmit={handleSubmit} className="space-y-5 text-right" noValidate>
        {error && (
          <div ref={errorAlertRef}>
            <Alert variant="danger" title="تعذر حفظ التعديلات" data-testid="edit-user-error-alert">
              {error}
            </Alert>
          </div>
        )}

        {/* 1. Personal Information */}
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4">
          <div className="flex items-start gap-3 pb-3 border-b border-border">
            <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="user" size="md" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-text-heading">البيانات الشخصية</h3>
              <p className="text-xs text-text-muted mt-0.5">الهوية الأساسية وبيانات التواصل للموظف</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-name" className="text-xs font-semibold text-text">
                الاسم الكامل <span className="text-danger">*</span>
              </label>
              <input
                id="edit-user-name"
                type="text"
                required
                disabled={isSubmitting}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-name-en" className="text-xs font-semibold text-text">
                الاسم بالإنجليزية <span className="text-text-muted font-normal">(اختياري)</span>
              </label>
              <input
                id="edit-user-name-en"
                data-testid="edit-user-name-en-input"
                type="text"
                dir="ltr"
                maxLength={255}
                placeholder="e.g. Tarek Mohamed Abdelrahman"
                disabled={isSubmitting}
                value={nameEn}
                onChange={(e) => setNameEn(e.target.value)}
                className={`${INPUT_CLASS} text-left`}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-nid" className="text-xs font-semibold text-text">
                الرقم القومي (14 رقماً)
              </label>
              <input
                id="edit-user-nid"
                type="text"
                inputMode="numeric"
                maxLength={14}
                dir="ltr"
                disabled={isSubmitting}
                value={nationalId}
                onChange={(e) => {
                  const val = sanitizeDigitsOnly(e.target.value, 14);
                  setNationalId(val);
                  const detected = detectGenderFromNationalId(val);
                  if (detected) {
                    handleGenderChange(detected);
                  }
                  if (!dateOfBirth) {
                    const detectedDob = detectDateOfBirthFromNationalId(val);
                    if (detectedDob) {
                      setDateOfBirth(detectedDob);
                    }
                  }
                }}
                className={`${INPUT_CLASS} text-left`}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-phone" className="text-xs font-semibold text-text">
                رقم الهاتف (11 رقماً) <span className="text-danger">*</span>
              </label>
              <input
                id="edit-user-phone"
                data-testid="edit-user-phone-input"
                type="tel"
                inputMode="numeric"
                maxLength={20}
                required
                dir="ltr"
                placeholder="01012345678"
                disabled={isSubmitting}
                value={phone}
                onChange={(e) => {
                  const nextPhone = sanitizeEgyptMobile11(e.target.value);
                  setPhone(nextPhone);
                  setPhoneError(getEgyptMobileLiveError(nextPhone, phoneTouched));
                }}
                onBlur={() => {
                  setPhoneTouched(true);
                  setPhoneError(getEgyptMobileLiveError(phone, true));
                }}
                className={`${INPUT_CLASS} text-left ${phoneError ? 'border-danger focus:border-danger ring-1 ring-danger' : ''
                  }`.trim()}
              />
              {phoneError && (
                <span className="text-[11px] text-danger" data-testid="edit-user-phone-error">
                  {phoneError}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-email" className="text-xs font-semibold text-text">
                البريد الإلكتروني الوظيفي <span className="text-text-muted font-normal">(اختياري)</span>
              </label>
              <input
                id="edit-user-email"
                type="email"
                dir="ltr"
                disabled={isSubmitting}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`${INPUT_CLASS} text-left`}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-dob" className="text-xs font-semibold text-text">
                تاريخ الميلاد
              </label>
              <input
                id="edit-user-dob"
                type="date"
                disabled={isSubmitting}
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-gender" className="text-xs font-semibold text-text">
                النوع
              </label>
              <StyledSelect
                id="edit-user-gender"
                dataTestId="edit-user-gender-select"
                disabled={isSubmitting}
                value={gender}
                onChange={(val) => handleGenderChange(val as UserGender)}
                options={[
                  { value: 'male', label: 'ذكر' },
                  { value: 'female', label: 'أنثى' },
                ]}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-marital" className="text-xs font-semibold text-text">
                الحالة الاجتماعية
              </label>
              <StyledSelect
                id="edit-user-marital"
                dataTestId="edit-user-marital-select"
                disabled={isSubmitting}
                value={maritalStatusId}
                onChange={(val) => setMaritalStatusId(val)}
                placeholder="اختر الحالة الاجتماعية"
                emptyMessage="لا توجد حالات اجتماعية مسجلة"
                options={maritalStatuses.map((m) => ({
                  value: String(m.id),
                  label: formatMaritalStatusByGender(
                    m.code,
                    gender,
                    m.nameAr || m.name || m.code || String(m.id)
                  ),
                }))}
              />
            </div>

            <div className="flex flex-col gap-1.5 md:col-span-2">
              <label htmlFor="edit-user-address" className="text-xs font-semibold text-text">
                العنوان
              </label>
              <input
                id="edit-user-address"
                type="text"
                disabled={isSubmitting}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>
        </div>

        {/* 2. Employment Information */}
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4">
          <div className="flex items-start gap-3 pb-3 border-b border-border">
            <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="calendar" size="md" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-text-heading">البيانات الوظيفية</h3>
              <p className="text-xs text-text-muted mt-0.5">الموقع التنظيمي وخط المترو وتواريخ الخدمة والتقاعد</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-employee-number" className="text-xs font-semibold text-text">
                الرقم الوظيفي <span className="text-text-muted font-normal">(اختياري)</span>
              </label>
              <input
                id="edit-user-employee-number"
                data-testid="edit-user-employee-number-input"
                type="text"
                dir="ltr"
                maxLength={50}
                disabled={isSubmitting}
                placeholder="مثال: EMP-1042"
                value={employeeNumber}
                onChange={(e) => setEmployeeNumber(e.target.value)}
                className={`${INPUT_CLASS} text-left`}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-sector" className="text-xs font-semibold text-text">
                القطاع / نوع التسجيل
              </label>
              <StyledSelect
                id="edit-user-sector"
                dataTestId="edit-user-sector-select"
                disabled={isSubmitting}
                searchable
                searchPlaceholder="ابحث عن القطاع..."
                value={sectorKey}
                onChange={(nextSectorKey) => {
                  setSectorKey(nextSectorKey);
                  if (nextSectorKey === EXTERNAL_SECTOR_VALUE) {
                    setDepartment('');
                    setJobTitle('');
                    setLeadershipTitle('');
                    setMetroLineId('');
                    return;
                  }
                  setDepartment('');
                  setJobTitle('');
                }}
                placeholder="اختر القطاع أو متدرب خارجي"
                emptyMessage="لا توجد قطاعات مسجلة"
                options={[
                  ...visibleSectorOptions,
                  { value: EXTERNAL_SECTOR_VALUE, label: 'متدرب خارجي (تسجيل خارج الهيكل)' },
                ]}
              />
            </div>

            {isExternalTraining ? (
              <div className="md:col-span-2 p-3 rounded-lg bg-info/10 border border-info/30 text-xs text-text-heading" data-testid="edit-user-external-notice">
                <strong>متدرب خارجي:</strong> لا يرتبط بإدارة أو مسمى وظيفي داخلي أو خط مترو.
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="edit-user-dept" className="text-xs font-semibold text-text">
                    الإدارة
                  </label>
                  <StyledSelect
                    id="edit-user-dept"
                    dataTestId="edit-user-dept-select"
                    disabled={isSubmitting || !sectorKey}
                    searchable
                    searchPlaceholder="ابحث عن الإدارة..."
                    value={department}
                    onChange={(nextDept) => {
                      setDepartment(nextDept);
                      setJobTitle('');
                    }}
                    placeholder={sectorKey ? 'اختر الإدارة' : 'يرجى اختيار قطاع أولاً'}
                    emptyMessage="لا توجد إدارات تابعة لهذا القطاع"
                    options={[
                      { value: '', label: 'بدون إدارة (غير محدد)' },
                      ...departmentOptions,
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="edit-user-job" className="text-xs font-semibold text-text">
                    المسمى الوظيفي{' '}
                    {!department.trim() && (
                      <span className="text-text-muted font-normal">(غير متاح بدون إدارة)</span>
                    )}
                  </label>
                  <StyledSelect
                    id="edit-user-job"
                    dataTestId="edit-user-job-select"
                    disabled={isSubmitting || !department.trim()}
                    searchable
                    searchPlaceholder="ابحث عن المسمى الوظيفي..."
                    value={jobTitle}
                    onChange={(val) => setJobTitle(val)}
                    placeholder={department.trim() ? 'اختر المسمى الوظيفي' : 'يرجى اختيار إدارة أولاً'}
                    emptyMessage="لا توجد مسميات وظيفية مسجلة لهذه الإدارة"
                    options={filteredJobTitles.map((title) => ({ value: title, label: title }))}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="edit-user-leadership" className="text-xs font-semibold text-text">
                    الصفة القيادية / الإشرافية <span className="text-text-muted font-normal">(اختياري)</span>
                  </label>
                  <StyledSelect
                    id="edit-user-leadership"
                    dataTestId="edit-user-leadership-select"
                    disabled={isSubmitting}
                    value={leadershipTitle}
                    onChange={(val) => setLeadershipTitle(val)}
                    placeholder="بدون"
                    emptyMessage="لا توجد صفات قيادية"
                    options={[
                      { value: '', label: 'بدون' },
                      ...(leadershipTitle && !leadershipTitleOptions.includes(leadershipTitle)
                        ? [{ value: leadershipTitle, label: leadershipTitle }]
                        : []),
                      ...leadershipTitleOptions.map((title) => ({ value: title, label: title })),
                    ]}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="edit-user-line" className="text-xs font-semibold text-text">
                    خط المترو
                  </label>
                  <StyledSelect
                    id="edit-user-line"
                    dataTestId="edit-user-line-select"
                    disabled={isSubmitting}
                    value={metroLineId}
                    onChange={(val) => setMetroLineId(val)}
                    placeholder="اختر خط المترو"
                    emptyMessage="لا توجد خطوط مترو مسجلة"
                    options={[
                      { value: '', label: 'بدون خط (غير محدد)' },
                      ...metroLines
                        .filter((l) => l.isActive !== false || String(l.id) === metroLineId)
                        .map((l) => ({
                          value: String(l.id),
                          label: `${l.nameAr || l.name || String(l.id)}${l.isActive === false ? ' (غير نشط)' : ''}`,
                        })),
                    ]}
                  />
                </div>
              </>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-military" className="text-xs font-semibold text-text">
                الموقف من التجنيد
              </label>
              <StyledSelect
                id="edit-user-military"
                dataTestId="edit-user-military-select"
                disabled={isSubmitting || gender === 'female'}
                value={militaryServiceStatusId}
                onChange={(val) => setMilitaryServiceStatusId(val)}
                placeholder="اختر الموقف من التجنيد"
                emptyMessage="لا توجد حالات تجنيد مسجلة"
                options={visibleMilitaryStatuses.map((m) => ({
                  value: String(m.id),
                  label: m.nameAr || m.name || m.code || String(m.id),
                }))}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-appointment" className="text-xs font-semibold text-text">
                تاريخ التعيين
              </label>
              <input
                id="edit-user-appointment"
                type="date"
                disabled={isSubmitting}
                value={appointmentDate}
                onChange={(e) => setAppointmentDate(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-service-end" className="text-xs font-semibold text-text">
                تاريخ انتهاء الخدمة <span className="text-text-muted font-normal">(اختياري)</span>
              </label>
              <input
                id="edit-user-service-end"
                type="date"
                disabled={isSubmitting}
                value={serviceEndDate}
                onChange={(e) => setServiceEndDate(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            {!isExternalTraining && (
              <div className="md:col-span-2 flex items-center gap-2.5 pt-1">
                <input
                  id="edit-user-is-temporary"
                  data-testid="edit-user-is-temporary-checkbox"
                  type="checkbox"
                  disabled={isSubmitting}
                  checked={isTemporary}
                  onChange={(e) => setIsTemporary(e.target.checked)}
                  className="w-4 h-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                />
                <label htmlFor="edit-user-is-temporary" className="text-xs font-semibold text-text cursor-pointer select-none">
                  موظف بعقد مؤقت <span className="text-text-muted font-normal">(يُميَّز بشارة «مؤقت» في المنصة)</span>
                </label>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-expected-retirement" className="text-xs font-semibold text-text">
                تاريخ التقاعد المحتمل{' '}
                <span className="text-text-muted font-normal">(على سن {retirementAge} سنة)</span>
              </label>
              {(() => {
                const calcDate =
                  calculateExpectedRetirementDate(nationalId, dateOfBirth, retirementAge) ||
                  user?.expectedRetirementDate ||
                  '';
                const remInfo = formatRemainingRetirementAr(calcDate);
                return (
                  <div className="flex items-center gap-2">
                    <input
                      id="edit-user-expected-retirement"
                      type="text"
                      disabled
                      tabIndex={-1}
                      dir={calcDate ? 'ltr' : 'rtl'}
                      value={calcDate}
                      placeholder="يُحسب تلقائياً من الرقم القومي"
                      className={`${INPUT_CLASS} bg-bg-alt/60 text-text-muted pointer-events-none select-none cursor-not-allowed flex-1 ${calcDate ? 'text-left font-mono' : 'text-right'
                        }`}
                    />
                    {remInfo && (
                      <span
                        className={`shrink-0 px-2.5 py-2 rounded-lg text-xs font-bold border whitespace-nowrap ${remInfo.isReached
                          ? 'bg-danger-light text-danger border-danger/20'
                          : 'bg-primary/10 text-primary border-primary/20'
                          }`}
                      >
                        {remInfo.label}
                      </span>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>

        {/* 3. Education Information */}
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4">
          <div className="flex items-start gap-3 pb-3 border-b border-border">
            <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="award" size="md" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-text-heading">المؤهلات العلمية</h3>
              <p className="text-xs text-text-muted mt-0.5">المؤهل الدراسي المسجل بملف الموظف</p>
            </div>
          </div>

          <PrimaryQualificationFields
            value={primaryQualification}
            onChange={setPrimaryQualification}
            disabled={isSubmitting}
            testIdPrefix="edit-user-qual"
            optionalDetails
          />

          <PostgraduateDegreesEditor
            value={postgraduateDegrees}
            onChange={setPostgraduateDegrees}
            disabled={isSubmitting}
            testIdPrefix="edit-user-postgrad"
          />
        </div>

        {/* 4. Optional Password Update Section */}
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
            <div className="flex items-start gap-3">
              <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                <Icon name="shield" size="md" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-text-heading">تعديل كلمة المرور (اختياري)</h3>
                <p className="text-xs text-text-muted mt-0.5">
                  اترك الحقلين فارغين إذا كنت لا تريد تغيير كلمة المرور الحالية للمستخدم. سيتم إنهاء الجلسات النشطة للمستخدم عند التعديل.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  const generated = generateStrongPassword(12);
                  setNewPassword(generated);
                  setConfirmPassword(generated);
                  setShowPassword(true);
                }}
                data-testid="edit-user-generate-password-btn"
                className="text-xs px-2.5 py-1 rounded-lg border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 transition-colors inline-flex items-center gap-1 cursor-pointer font-medium"
              >
                <Icon name="refresh" size="sm" />
                <span>توليد كلمة مرور</span>
              </button>
              <button
                type="button"
                disabled={isSubmitting || !newPassword}
                onClick={async () => {
                  const ok = await copyTextToClipboard(newPassword);
                  if (ok) {
                    toast.success('تم نسخ كلمة المرور الجديدة بنجاح.');
                  } else {
                    toast.error('تعذر النسخ التلقائي؛ يمكنك نسخها يدوياً.');
                  }
                }}
                data-testid="edit-user-copy-password-btn"
                className="text-xs px-2.5 py-1 rounded-lg border border-border bg-surface text-text hover:bg-bg transition-colors inline-flex items-center gap-1 cursor-pointer font-medium disabled:opacity-50"
              >
                <Icon name="copy" size="sm" />
                <span>نسخ</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="text-xs text-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size="sm" />
                <span>{showPassword ? 'إخفاء' : 'إظهار'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-password" className="text-xs font-semibold text-text">
                كلمة المرور الجديدة
              </label>
              <input
                id="edit-user-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                dir={newPassword ? 'ltr' : 'rtl'}
                disabled={isSubmitting}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="8 أحرف على الأقل (حرف كبير وصغير ورقم)"
                className={`${INPUT_CLASS} ${newPassword ? 'text-left font-mono' : 'text-right'}`}
                data-testid="edit-user-password-input"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-user-confirm-password" className="text-xs font-semibold text-text">
                تأكيد كلمة المرور الجديدة
              </label>
              <input
                id="edit-user-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                dir={confirmPassword ? 'ltr' : 'rtl'}
                disabled={isSubmitting}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="أعد إدخال كلمة المرور الجديدة"
                className={`${INPUT_CLASS} ${confirmPassword ? 'text-left font-mono' : 'text-right'} ${confirmPassword && confirmPassword !== newPassword
                  ? 'border-danger focus:border-danger ring-1 ring-danger'
                  : ''
                  }`.trim()}
                data-testid="edit-user-confirm-password-input"
              />
              {confirmPassword && confirmPassword !== newPassword && (
                <span className="text-[11px] text-danger" data-testid="edit-user-confirm-password-error">
                  كلمة المرور الجديدة وتأكيدها غير متطابقتين
                </span>
              )}
            </div>
          </div>

          <PasswordStrengthPanel
            password={newPassword}
            phone={phone}
            name={name}
            testIdPrefix="edit-user-password-strength"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs font-medium text-danger flex items-center gap-2"
            data-testid="edit-user-footer-error"
          >
            <Icon name="alertCircle" size="sm" className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            إلغاء
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            disabled={isSubmitting || isLoadingCatalogs}
            data-testid="edit-user-submit-btn"
          >
            <Icon name="save" size="sm" className="ml-1.5" />
            حفظ التعديلات
          </Button>
        </div>
      </form>
    </Modal>

    {isOpen && errorPopoutMessage && (
      <div
        className="fixed inset-0 z-[70] flex items-center justify-center p-4"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="edit-user-error-popout-title"
        data-testid="edit-user-error-popout"
      >
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          onClick={handleErrorPopoutContinue}
          aria-hidden="true"
        />
        <div
          className="relative z-10 w-full max-w-md rounded-2xl border border-danger/30 bg-bg p-6 shadow-2xl text-center space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-12 h-12 rounded-2xl bg-danger/10 text-danger mx-auto flex items-center justify-center border border-danger/20">
            <Icon name="alertCircle" size="lg" />
          </div>
          <div className="space-y-1.5">
            <h3
              id="edit-user-error-popout-title"
              className="text-base font-bold text-text-heading"
            >
              يرجى استكمال البيانات
            </h3>
            <p
              className="text-xs sm:text-sm text-text-muted leading-relaxed"
              data-testid="edit-user-error-popout-message"
            >
              {errorPopoutMessage}
            </p>
          </div>
          <div className="pt-1 flex justify-center">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleErrorPopoutContinue}
              data-testid="edit-user-error-popout-continue-btn"
              className="min-w-28"
            >
              متابعة
            </Button>
          </div>
        </div>
      </div>
    )}
    </>
  );
};
