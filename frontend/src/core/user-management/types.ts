import type { UserRole } from '@/core/auth/types';
import type { CertificateRecord } from '@/core/courses/types';
import type { CourseAttempt } from '@/core/groups/types';

export type { CertificateRecord, UserRole };

export type UserStatus = 'active' | 'suspended';

export type UserGender = 'male' | 'female';

export type PostgraduateDegreeType = 'masters' | 'phd';

export interface PostgraduateDegreeItem {
  degreeType: PostgraduateDegreeType;
  title: string;
  institution?: string;
  year?: string;
}

export const POSTGRADUATE_DEGREE_LABELS_AR: Record<PostgraduateDegreeType, string> = {
  masters: 'ماجستير',
  phd: 'دكتوراه',
};

export const USER_GENDER_LABELS_AR: Record<UserGender, string> = {
  male: 'ذكر',
  female: 'أنثى',
};

const MARITAL_BY_GENDER: Record<UserGender, Record<string, string>> = {
  male: {
    single: 'أعزب',
    married: 'متزوج',
    divorced: 'مطلّق',
    widowed: 'أرمل',
  },
  female: {
    single: 'آنسة',
    married: 'متزوجة',
    divorced: 'مطلّقة',
    widowed: 'أرملة',
  },
};

export function formatMaritalStatusByGender(
  code: string | undefined,
  gender: UserGender,
  fallback: string
): string {
  const key = (code || '').trim().toLowerCase();
  return MARITAL_BY_GENDER[gender]?.[key] || fallback;
}

export function detectGenderFromNationalId(nationalId: string): UserGender | null {
  const clean = nationalId.trim();
  if (!/^\d{14}$/.test(clean)) return null;
  const digit13 = parseInt(clean[12], 10);
  return digit13 % 2 === 0 ? 'female' : 'male';
}

export function detectDateOfBirthFromNationalId(nationalId: string): string | null {
  const clean = nationalId.trim();
  if (!/^\d{14}$/.test(clean)) return null;
  const centuryDigit = clean[0];
  const centuryBase = centuryDigit === '2' ? 1900 : centuryDigit === '3' ? 2000 : null;
  if (centuryBase === null) return null;
  const year = centuryBase + parseInt(clean.slice(1, 3), 10);
  const month = parseInt(clean.slice(3, 5), 10);
  const day = parseInt(clean.slice(5, 7), 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  const today = new Date();
  if (candidate.getTime() > today.getTime()) return null;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export function calculateExpectedRetirementDate(
  nationalId: string | undefined | null,
  dateOfBirth: string | undefined | null,
  retirementAge = 60
): string {
  const dobIso = detectDateOfBirthFromNationalId(nationalId || '') || (dateOfBirth || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobIso)) return '';
  const [yStr, mStr, dStr] = dobIso.split('-');
  const targetYear = parseInt(yStr, 10) + retirementAge;
  const month = parseInt(mStr, 10);
  let day = parseInt(dStr, 10);
  if (month === 2 && day === 29) {
    const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || targetYear % 400 === 0;
    if (!isLeap) day = 28;
  }
  return `${targetYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface RemainingRetirementInfo {
  years: number;
  months: number;
  isReached: boolean;
  label: string;
}

export function formatRemainingRetirementAr(
  retirementDateIso: string | undefined | null
): RemainingRetirementInfo | null {
  const clean = (retirementDateIso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [ry, rm, rd] = clean.split('-').map((n) => parseInt(n, 10));
  const now = new Date();
  const ty = now.getFullYear();
  const tm = now.getMonth() + 1;
  const td = now.getDate();

  let totalMonths = (ry - ty) * 12 + (rm - tm);
  if (rd < td) totalMonths -= 1;

  if (totalMonths <= 0) {
    return { years: 0, months: 0, isReached: true, label: 'بلغ سن التقاعد' };
  }

  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;

  const fmtYears = (y: number) =>
    y === 1 ? 'سنة واحدة' : y === 2 ? 'سنتان' : y >= 3 && y <= 10 ? `${y} سنوات` : `${y} سنة`;
  const fmtMonths = (m: number) =>
    m === 1 ? 'شهر واحد' : m === 2 ? 'شهران' : m >= 3 && m <= 10 ? `${m} أشهر` : `${m} شهراً`;

  let label = '';
  if (years > 0 && months > 0) {
    label = `متبقي ${fmtYears(years)} و ${fmtMonths(months)}`;
  } else if (years > 0) {
    label = `متبقي ${fmtYears(years)}`;
  } else {
    label = `متبقي ${fmtMonths(months)}`;
  }
  return { years, months, isReached: false, label };
}

export function getUserInitials(name?: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return 'م';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}.${parts[1][0] || ''}`;
}

export function mergeManagedUserUpdate(
  existing: ManagedUserDTO,
  incoming?: Partial<ManagedUserDTO> | null
): ManagedUserDTO {
  if (!incoming) return existing;
  const rawStatus = typeof incoming.status === 'string' ? incoming.status.trim().toLowerCase() : '';
  const normalizedStatus: UserStatus =
    rawStatus === 'suspended' ? 'suspended' : rawStatus === 'active' ? 'active' : existing.status;

  return {
    ...existing,
    ...incoming,
    name: incoming.name ?? existing.name,
    username: incoming.username ?? existing.username,
    email: incoming.email ?? existing.email,
    jobTitle: incoming.jobTitle ?? existing.jobTitle,
    department: incoming.department ?? existing.department,
    sector: incoming.sector ?? existing.sector,
    sectorId: incoming.sectorId ?? existing.sectorId,
    registrationType: incoming.registrationType ?? existing.registrationType,
    isTemporary: incoming.isTemporary ?? existing.isTemporary,
    role: incoming.role ?? existing.role,
    status: normalizedStatus,
    initials: incoming.initials ?? existing.initials,
  };
}

/**
 * Centrally Managed User Directory DTO
 * 
 * Strict Architectural Rules:
 * 1. Credentials (passwords, tokens, hashes) are NEVER stored in ManagedUserDTO.
 * 2. Learning metrics (totalLearningHours, completedCourses) are DERIVED from training records
 *    in Phase 3, not stored as authoritative duplicate state here.
 * 3. Each verified person has exactly one canonical record with optional legacyAliases.
 */
export interface ManagedUserDTO {
  /** Canonical unique user ID */
  id: string;
  /** Full display name (in Arabic) */
  name: string;
  /** Optional English full display name */
  nameEn?: string;
  /** Optional display initials */
  initials?: string;
  /** Username for login / identity resolution */
  username: string;
  /** Optional HR Employee Number (الرقم الوظيفي) */
  employeeNumber?: string;
  /** Primary contact and system email */
  email: string;
  /** Contact phone number (where available from HR/legacy fixtures) */
  phone?: string;
  /** Canonical E.164 Egyptian phone number returned by backend */
  phoneE164?: string;
  /** Registration type: internal employee vs external training */
  registrationType?: 'internal_employee' | 'external_training';
  /** Whether the internal employee is on a temporary contract (مؤقت) */
  isTemporary?: boolean;
  /** Sector info */
  sectorId?: number | null;
  sector?: string;
  sectorNameAr?: string;
  sectorIsOfficial?: boolean | null;
  sectorIsActive?: boolean;
  /** Job title / position */
  jobTitleId?: number | null;
  jobTitle: string;
  jobTitleIsActive?: boolean;
  /** Optional leadership / supervisory title */
  leadershipTitle?: string;
  /** Organizational unit / department */
  departmentId?: number | null;
  department: string;
  departmentIsActive?: boolean;
  /** Canonical HR / Employee fields */
  gender?: UserGender;
  genderLabel?: string;
  nationalId?: string;
  dateOfBirth?: string | null;
  age?: number | null;
  appointmentDate?: string | null;
  serviceEndDate?: string | null;
  expectedRetirementDate?: string | null;
  address?: string;
  educationalQualification?: string;
  postgraduateDegrees?: PostgraduateDegreeItem[];
  maritalStatusId?: number | string;
  maritalStatus?: string;
  militaryServiceStatusId?: number | string;
  militaryServiceStatus?: string;
  metroLineId?: number | string | null;
  metroLine?: string;
  /** Core application role */
  role: UserRole;
  /** Account status */
  status: UserStatus;
  /** Optional avatar URL or fallback */
  avatar?: string;
  /** Account creation timestamp / date */
  createdAt?: string;
  /** Last login timestamp (or null if never logged in) */
  lastLogin?: string | null;
  /** Explicitly verified legacy identifiers that alias to this canonical person */
  legacyAliases?: string[];
}

/**
 * DTO for creating a new user through the directory (Phase 2)
 */
export interface CreateUserRequestDTO {
  name: string;
  nameEn?: string;
  username?: string;
  employeeNumber?: string;
  email?: string;
  phone?: string;
  registrationType?: 'internal_employee' | 'external_training';
  isTemporary?: boolean;
  sectorId?: number | string | null;
  departmentId?: number | string | null;
  jobTitleId?: number | string | null;
  jobTitle: string;
  leadershipTitle?: string;
  department: string;
  role: UserRole;
  status?: UserStatus;
  /** Optional development password provisioned separately from directory records */
  password?: string;
  /** Canonical Egyptian HR / Employee fields (identity.User) */
  gender?: UserGender;
  nationalId?: string;
  dateOfBirth?: string;
  appointmentDate?: string;
  serviceEndDate?: string | null;
  address?: string;
  educationalQualification?: string;
  postgraduateDegrees?: PostgraduateDegreeItem[];
  maritalStatusId?: number | string;
  militaryServiceStatusId?: number | string;
  metroLineId?: number | string | null;
}

/**
 * DTO for mutating a user's role (Phase 2)
 */
export interface UpdateUserRoleDTO {
  role: UserRole;
}

/**
 * DTO for suspending or reactivating an account (Phase 2)
 */
export interface UpdateUserStatusDTO {
  status: UserStatus;
  reason?: string;
}

/**
 * Parameters for querying the central user directory
 */
export interface UserFilterParams {
  /** Free-text search matching name, username, canonical ID, alias, jobTitle, department */
  query?: string;
  /** Role filter: all, admin, lecturer, user */
  role?: UserRole | 'all';
  /** Status filter: all, active, suspended */
  status?: UserStatus | 'all';
  /** Department filter: all or exact department name */
  department?: string | 'all';
  /** Sector filter: all or exact sector name */
  sector?: string | 'all';
  /** Registration type filter */
  registrationType?: 'all' | 'internal_employee' | 'external_training';
  /** Temporary contract filter */
  isTemporary?: 'all' | 'temporary' | 'permanent';
}

/**
 * Arabic display labels for user roles
 */
export const USER_ROLE_LABELS_AR: Record<UserRole, string> = {
  developer: 'مطور',
  super_admin: 'مسؤول أعلى',
  admin: 'مدير',
  assistant_admin: 'مساعد مدير',
  lecturer: 'محاضر',
  user: 'متدرب',
};

/**
 * Arabic display labels for user statuses
 */
export const USER_STATUS_LABELS_AR: Record<UserStatus, string> = {
  active: 'نشط',
  suspended: 'موقوف',
};

/**
 * Metric summary card data for a user's transcript (Phase 3)
 */
export interface UserReminderCourseSummary {
  courseId: string;
  courseTitle: string;
  groupName?: string | null;
  cycleCode?: string | null;
  progressPercent: number;
  status: 'not_started' | 'in_progress' | 'completed';
}

export interface UserTranscriptMetrics {
  /** Total verified accumulated learning hours, or null when cumulative multi-session telemetry is not tracked */
  totalLearningHours: number | null;
  /** Average course progress rate (0..100) across distinct enrolled courses */
  averageCompletionRate: number;
  /** Number of distinct courses where the user has an individual enrollment or attempt */
  enrolledCoursesCount: number;
  /** Number of distinct courses with verified completion */
  completedCoursesCount: number;
  /** Total count of distinct attempts across all courses */
  totalAttemptsCount: number;
  /** Total count of completed attempts across all courses */
  completedAttemptsCount: number;
  /** Total count of reminder/refresher courses the user is enrolled in or took */
  reminderCoursesCount?: number;
  /** Count of completed reminder/refresher courses */
  completedReminderCoursesCount?: number;
  /** Detailed list of reminder/refresher courses taken by the user */
  reminderCourses?: UserReminderCourseSummary[];
}

/**
 * Historical course item in a user's transcript (Phase 3)
 */
export interface UserTranscriptCourseItem {
  courseId: string;
  title: string;
  description?: string;
  level?: string;
  courseRole?: 'core' | 'reminder';
  reminderGroups?: Array<{ groupId: string; groupName: string; cycleCode?: string | null }>;
  thumbnailUrl?: string;
  progressPercent: number;
  status: 'not_started' | 'in_progress' | 'completed';
  enrolledAt: string;
  lastActivityAt: string | null;
  /** Times opened is null because React learning-player does not track open telemetry */
  timesOpened: number | null;
  /** Title of the most recent watched or highest-progress lesson, or null if unstarted */
  mostWatchedLessonTitle: string | null;
  /** Most watched count is null because per-lesson open frequencies are not tracked */
  mostWatchedCount: number | null;
  /** Total count of attempts on this course */
  attemptsCount: number;
  /** Associated attempts (chronologically sorted from newest to oldest) */
  attempts: CourseAttempt[];
  /** Version-scoped certificates earned on this course (D-13, MFR-46) */
  certificates?: CertificateRecord[];
}

/**
 * Full User Transcript DTO returned by GET /api/admin/users/:userId/transcript (Phase 3)
 */
export interface UserTranscriptDTO {
  user: ManagedUserDTO;
  metrics: UserTranscriptMetrics;
  courses: UserTranscriptCourseItem[];
  certificates?: CertificateRecord[];
}

