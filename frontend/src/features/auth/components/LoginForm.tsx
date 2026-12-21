import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '@/core/api/apiClient';
import { useAuth } from '../hooks/useAuth';
import { DemoAccountPicker, type RoleTestCardAccount } from './DemoAccountPicker';
import { Modal } from '@/shared/ui/Modal';
import { Alert } from '@/shared/ui/Alert';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { brandConfig } from '@/shared/config/brand';
import { buildWhatsAppUrl, usePublicSupportContacts } from '@/features/whatsapp';
import {
  EGYPT_LOCAL_MOBILE_RE,
  getEgyptMobileLiveError,
  sanitizeEgyptMobile11,
} from '@/core/utils/numericInput';

const SIGNUP_DRAFT_MESSAGE =
  'مرحبًا، أرغب في إنشاء حساب جديد على منصة التدريب الإلكتروني. يرجى إرشادي إلى خطوات التسجيل.';

const FORGOT_PASSWORD_DRAFT_MESSAGE =
  'مرحبًا، أحتاج إلى المساعدة في استعادة كلمة المرور لحسابي على منصة التدريب الإلكتروني.';


const WhatsAppIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    style={{ shapeRendering: 'geometricPrecision' }}
  >
    <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zM12.04 3.67c4.46 0 8.08 3.62 8.08 8.08 0 4.46-3.62 8.08-8.08 8.08-1.42 0-2.81-.38-4.02-1.11l-.29-.17-3.02.79.81-2.94-.19-.31A7.973 7.973 0 0 1 3.96 11.75c0-4.46 3.62-8.08 8.08-8.08zm4.62 9.77c-.25-.13-1.47-.73-1.7-.81-.23-.08-.4-.13-.57.13-.17.25-.66.81-.81.98-.15.17-.31.19-.56.06-.25-.13-1.05-.39-2-1.23-.74-.66-1.24-1.48-1.39-1.73-.15-.25-.02-.39.11-.52.11-.11.25-.31.38-.47.13-.17.17-.29.25-.48.08-.19.04-.36-.02-.5-.06-.13-.57-1.38-.78-1.89-.2-.5-.41-.43-.57-.44h-.49c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.44 1.02 2.61.13.17 1.77 2.7 4.29 3.79.6.26 1.07.42 1.44.54.61.2 1.16.17 1.6-.1.49-.3 1.47-.6 1.68-1.18.21-.58.21-1.08.15-1.18-.06-.1-.23-.16-.48-.29z" />
  </svg>
);

export interface LoginFormProps {
  onSuccess?: () => void;
}

const DEFAULT_SHOW_ROLE_TEST_CARDS =
  !import.meta.env.PROD || import.meta.env.VITE_SHOW_TEST_CARDS === 'true';

function normalizeEgyptPhone(raw: string): string {
  const local = sanitizeEgyptMobile11(raw);
  if (EGYPT_LOCAL_MOBILE_RE.test(local)) {
    return `+2${local}`;
  }
  return local;
}

function formatWaitCountdownMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatArabicRemainingWait(totalSeconds: number): string {
  const safe = Math.max(1, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return `${secs} ثانية`;
  }
  const minPart = mins === 1 ? 'دقيقة واحدة' : mins === 2 ? 'دقيقتين' : mins <= 10 ? `${mins} دقائق` : `${mins} دقيقة`;
  return secs > 0 ? `${minPart} و${secs} ثانية` : minPart;
}

export const LoginForm: React.FC<LoginFormProps> = ({ onSuccess }) => {
  const { login, error, clearError, logoutStatus, retryLogout } = useAuth();

  const [showRoleTestCards, setShowRoleTestCards] = useState<boolean>(DEFAULT_SHOW_ROLE_TEST_CARDS);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [isCapsLockOn, setIsCapsLockOn] = useState(false);
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const wasRateLimitedRef = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<{ phone?: string; password?: string }>({});
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [showSignupModal, setShowSignupModal] = useState(false);

  useEffect(() => {
    if (DEFAULT_SHOW_ROLE_TEST_CARDS) return;
    let active = true;
    apiClient<{ showTestCards?: boolean }>('/api/public/runtime-config')
      .then((res) => {
        if (active && typeof res?.showTestCards === 'boolean') {
          setShowRoleTestCards(res.showTestCards);
        }
      })
      .catch(() => {
        // Keep default (false) if runtime config endpoint is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const isRateLimited = rateLimitSeconds > 0;

  useEffect(() => {
    if (!isRateLimited) {
      if (wasRateLimitedRef.current) {
        wasRateLimitedRef.current = false;
        clearError();
      }
      return;
    }
    wasRateLimitedRef.current = true;
    const timer = window.setInterval(() => {
      setRateLimitSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRateLimited, clearError]);

  // Contextual WhatsApp support contacts dynamically resolved per scenario
  const {
    contacts: signupContacts,
    count: signupCount,
    isLoading: isSignupLoading,
    error: signupError,
    refetch: refetchSignup,
  } = usePublicSupportContacts('account_registration');

  const {
    contacts: forgotContacts,
    count: forgotCount,
    isLoading: isForgotLoading,
    error: forgotError,
    refetch: refetchForgot,
  } = usePublicSupportContacts('password_recovery');

  const validate = (): boolean => {
    const errors: { phone?: string; password?: string } = {};
    const phoneErr = getEgyptMobileLiveError(phone, true);

    if (!phone.trim()) {
      errors.phone = 'يرجى إدخال رقم الموبايل (11 رقماً، مثال: 01012345678)';
    } else if (phoneErr) {
      errors.phone = phoneErr;
    }

    if (!password) {
      errors.password = 'يرجى إدخال كلمة المرور';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    if (!validate() || isSubmitting || rateLimitSeconds > 0) return;

    setIsSubmitting(true);
    try {
      const normalizedPhone = normalizeEgyptPhone(phone);
      await login({ phone_e164: normalizedPhone, password });
      setRateLimitSeconds(0);
      onSuccess?.();
    } catch (err: unknown) {
      // Error is captured in AuthContext and rendered in .login-error; capture 429 cooldown seconds if present
      if (typeof err === 'object' && err !== null && 'status' in err && Number((err as { status?: number }).status) === 429) {
        const data = (err as { data?: { retryAfterSeconds?: unknown } }).data;
        const rawSec = Number(data?.retryAfterSeconds);
        setRateLimitSeconds(Number.isFinite(rawSec) && rawSec > 0 ? Math.ceil(rawSec) : 300);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectDemoAccount = (account: RoleTestCardAccount) => {
    if (isSubmitting) return;
    setPhone(account.phone);
    setPassword(account.password);
    setPhoneTouched(false);
    setFieldErrors({});
    clearError();
  };

  const forgotDraftMessage = phone.trim()
    ? `${FORGOT_PASSWORD_DRAFT_MESSAGE}\nرقم الهاتف المسجل: ${phone.trim()}`
    : FORGOT_PASSWORD_DRAFT_MESSAGE;

  return (
    <div className="login-surface-wrapper">
      {/* ── Main Two-Column Horizontal Card on Desktop ── */}
      <div className="login-card">
        {/* Right Column: Branding & Welcome (In Arabic RTL, this sits on the right) */}
        <div className="login-brand-pane">
          {/* Top Logo Group: Training Administration and Cairo Metro side-by-side */}
          <div className="login-logos">
            <img
              src={brandConfig.logos.training}
              alt="إدارة التدريب"
              id="training-logo"
            />
            <div className="logos-divider" aria-hidden="true" />
            <img
              src={brandConfig.logos.primary}
              alt="مترو القاهرة"
              id="metro-logo"
            />
          </div>

          {/* Branding Content Section below Logos */}
          <div className="login-brand-content">
            {/* Official Portal Status Pill */}
            <div className="brand-status-pill">
              <span className="brand-pulse-dot" aria-hidden="true" />
              <span>البوابة الرقمية المعتمدة للتدريب والتأهيل</span>
            </div>

            {/* Title and Subtitle matching exact typographic hierarchy */}
            <h1 className="login-title">منصة التدريب الإلكتروني</h1>
            <p className="login-subtitle">الشركة المصرية لإدارة وتشغيل مترو القاهرة</p>

            {/* Welcoming Narrative */}
            <p className="login-description">
              بوابة التأهيل والتدريب الرقمي الموحدة. سجّل الدخول لمتابعة مساراتك التدريبية، المقررات التخصصية، وسجلات الاعتماد المهني.
            </p>
          </div>
        </div>

        {/* Left Column: Sign-in Form (In Arabic RTL, this sits on the left) */}
        <div className="login-form-pane">
          <div className="login-form-header">
            <h2 className="login-form-heading">تسجيل الدخول</h2>
            <p className="login-form-subheading">أدخل رقم الموبايل وكلمة المرور للمتابعة</p>
          </div>

          {/* Error Message Box matching legacy .login-error */}
          {(error || rateLimitSeconds > 0) && (
            <div className="login-error visible" id="login-error" role="alert">
              <Icon name="alert" size="md" className="shrink-0 text-[#9F1239]" aria-hidden="true" />
              <div className="login-error-content" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span>
                  {rateLimitSeconds > 0
                    ? `تم إيقاف محاولات تسجيل الدخول مؤقتاً. المدة المتبقية: ${formatArabicRemainingWait(rateLimitSeconds)}`
                    : error}
                </span>
                {rateLimitSeconds > 0 && (
                  <div
                    className="flex flex-wrap items-center gap-2 text-xs font-semibold mt-0.5"
                    data-testid="login-rate-limit-countdown"
                  >
                    <span className="font-mono bg-white/70 px-2 py-0.5 rounded border border-[#9F1239]/25" dir="ltr">
                      {formatWaitCountdownMMSS(rateLimitSeconds)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowForgotModal(true)}
                      className="underline font-bold cursor-pointer bg-transparent border-0 p-0 text-inherit"
                    >
                      نسيت كلمة المرور؟ تواصل مع الدعم
                    </button>
                  </div>
                )}
                {logoutStatus === 'LOGOUT_UNCONFIRMED' && retryLogout && (
                  <button
                    type="button"
                    className="retry-logout-btn"
                    id="retry-logout-btn"
                    onClick={() => retryLogout()}
                    style={{
                      display: 'inline-block',
                      alignSelf: 'flex-start',
                      fontSize: '0.8125rem',
                      fontWeight: 600,
                      textDecoration: 'underline',
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    إعادة محاولة تأكيد تسجيل الخروج
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Main Login Form */}
          <form className="login-form" id="login-form" onSubmit={handleSubmit} noValidate>
            {/* Mobile Phone Input Group */}
            <div className="input-group">
              <label htmlFor="phone">
                رقم الموبايل <span className="text-danger" aria-hidden="true">*</span>
              </label>
              <div className="input-wrapper">
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  id="phone"
                  name="phone"
                  dir="ltr"
                  placeholder="01012345678"
                  required
                  autoComplete="tel"
                  value={phone}
                  disabled={isSubmitting}
                  className={fieldErrors.phone ? 'input-has-error' : ''}
                  onChange={(e) => {
                    const nextPhone = sanitizeEgyptMobile11(e.target.value);
                    setPhone(nextPhone);
                    if (rateLimitSeconds > 0 && nextPhone !== phone) {
                      setRateLimitSeconds(0);
                    }
                    setFieldErrors((prev) => ({
                      ...prev,
                      phone: getEgyptMobileLiveError(nextPhone, phoneTouched),
                    }));
                    if (error) clearError();
                  }}
                  onBlur={() => {
                    setPhoneTouched(true);
                    if (phone.trim()) {
                      setFieldErrors((prev) => ({
                        ...prev,
                        phone: getEgyptMobileLiveError(phone, true),
                      }));
                    }
                  }}
                />
                <span className="input-icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                  </svg>
                </span>
              </div>
              {fieldErrors.phone && (
                <div className="input-field-error">{fieldErrors.phone}</div>
              )}
            </div>

            {/* Password Input Group with visibility toggle */}
            <div className="input-group">
              <label htmlFor="password">
                كلمة المرور <span className="text-danger" aria-hidden="true">*</span>
              </label>
              <div className="input-wrapper">
                <input
                  type={showPassword ? 'text' : 'password'}
                  id="password"
                  name="password"
                  dir="ltr"
                  placeholder="أدخل كلمة المرور"
                  required
                  autoComplete="current-password"
                  value={password}
                  disabled={isSubmitting}
                  className={fieldErrors.password ? 'input-has-error' : ''}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    }
                    if (error) clearError();
                  }}
                  onKeyDown={(e) => {
                    if (typeof e.getModifierState === 'function') {
                      setIsCapsLockOn(e.getModifierState('CapsLock'));
                    }
                  }}
                  onKeyUp={(e) => {
                    if (typeof e.getModifierState === 'function') {
                      setIsCapsLockOn(e.getModifierState('CapsLock'));
                    }
                  }}
                  onBlur={() => setIsCapsLockOn(false)}
                />
                <span className="input-icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </span>
                <button
                  type="button"
                  className="password-toggle"
                  id="password-toggle"
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? (
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      id="eye-icon"
                    >
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      id="eye-icon"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
              {fieldErrors.password && (
                <div className="input-field-error">{fieldErrors.password}</div>
              )}
              {isCapsLockOn && (
                <div
                  className="text-[11px] text-warning-dark font-medium mt-1 flex items-center gap-1"
                  data-testid="caps-lock-warning"
                >
                  <Icon name="alert" size="sm" className="shrink-0" />
                  <span>تنبيه: زر الأحرف الكبيرة (Caps Lock) مفعّل حالياً</span>
                </div>
              )}
            </div>

            {/* Submit button with loading and rate-limit cooldown state */}
            <button
              type="submit"
              className={`login-btn ${isSubmitting ? 'loading' : ''}`}
              id="login-btn"
              aria-label="تسجيل الدخول إلى المنظومة"
              disabled={isSubmitting || rateLimitSeconds > 0}
            >
              {isSubmitting ? (
                <>
                  جارِ تسجيل الدخول
                  <span className="spinner" aria-hidden="true" />
                </>
              ) : rateLimitSeconds > 0 ? (
                `انتظر ${formatWaitCountdownMMSS(rateLimitSeconds)} للمحاولة مجدداً`
              ) : (
                'تسجيل الدخول'
              )}
            </button>
          </form>

          {/* Footer Links */}
          <div className="login-footer-links">
            <button
              type="button"
              id="link-forgot-password"
              onClick={() => setShowForgotModal(true)}
            >
              نسيت كلمة المرور؟
            </button>
            <button
              type="button"
              id="link-signup"
              className="link-signup"
              onClick={() => setShowSignupModal(true)}
            >
              إنشاء حساب جديد
            </button>
          </div>

          <div className="mt-5 pt-3.5 border-t border-border/60 text-center text-[11px] text-text-muted">
            إعداد وتطوير الإدارة العامة لتخطيط وتطوير نظم المعلومات والتحول الرقمي
          </div>
        </div>
      </div>

      {/* ── Role Test Accounts Section (Hidden in Production Builds) ── */}
      {showRoleTestCards && (
        <div className="login-demo-container">
          <DemoAccountPicker
            onSelectAccount={handleSelectDemoAccount}
            isLoading={isSubmitting}
          />
        </div>
      )}

      {/* Forgot Password Modal */}
      <Modal
        isOpen={showForgotModal}
        onClose={() => setShowForgotModal(false)}
        title="استعادة كلمة المرور"
        size={forgotCount > 1 ? 'md' : 'sm'}
      >
        <div className="space-y-4 text-sm leading-relaxed text-text">
          <p className="text-text-muted">
            لاستعادة كلمة المرور أو إعادة ضبط بيانات الدخول الخاصة بحسابك، يرجى التواصل المباشر مع فريق الدعم الفني لإدارة التدريب عبر واتساب:
          </p>

          {/* Loading State */}
          {isForgotLoading && (
            <div className="flex items-center justify-center py-6 text-text-muted gap-2 text-xs" data-testid="forgot-wa-loading">
              <span className="spinner" aria-hidden="true" />
              <span>جارٍ تحميل بيانات مسؤولي التواصل...</span>
            </div>
          )}

          {/* Error State */}
          {!isForgotLoading && forgotError && (
            <Alert variant="danger" data-testid="forgot-wa-error">
              <div className="flex items-center justify-between gap-2">
                <span>{forgotError}</span>
                <button
                  type="button"
                  onClick={() => refetchForgot()}
                  className="text-xs text-primary font-bold hover:underline cursor-pointer shrink-0"
                >
                  إعادة المحاولة
                </button>
              </div>
            </Alert>
          )}

          {/* Zero Contacts: Unavailable State */}
          {!isForgotLoading && !forgotError && forgotCount === 0 && (
            <Alert
              variant="warning"
              title="خدمة التواصل عبر واتساب غير متوفرة حالياً"
              data-testid="forgot-wa-unavailable"
            >
              لا تتوفر جهات اتصال نشطة حالياً لاستقبال طلبات استعادة كلمة المرور عبر واتساب. يرجى مراجعة إدارة التدريب أو التواصل عبر القنوات الداخلية المعتمدة.
            </Alert>
          )}

          {/* Exactly One Contact: Prominent Direct Contact Action */}
          {!isForgotLoading && !forgotError && forgotCount === 1 && (
            <div className="space-y-3">
              {forgotContacts[0] && (
                <div className="text-xs text-text-muted flex items-center gap-1.5">
                  <span className="font-medium text-text">المسؤول:</span>
                  <span>{forgotContacts[0].name}</span>
                  {forgotContacts[0].department && <span>— {forgotContacts[0].department}</span>}
                </div>
              )}
              <a
                href={buildWhatsAppUrl(forgotContacts[0].number, forgotDraftMessage)}
                target="_blank"
                rel="noopener noreferrer"
                className="modal-whatsapp-btn"
                id="forgot-password-whatsapp-btn"
                data-testid="forgot-password-whatsapp-btn"
              >
                <WhatsAppIcon className="modal-whatsapp-icon" />
                <span>تواصل مع الدعم</span>
              </a>
            </div>
          )}

          {/* Multiple Contacts: Coordinator Selection List */}
          {!isForgotLoading && !forgotError && forgotCount > 1 && (
            <div className="space-y-2.5" data-testid="forgot-wa-multiple-contacts">
              <div className="text-xs font-bold text-text">
                اختر منسق الدعم المناسب للتواصل:
              </div>
              <p className="text-[11px] text-text-muted">
                يتوفر أكثر من مسؤول لمساعدتك، يرجى اختيار المسؤول المختص بقطاعك:
              </p>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                {forgotContacts.map((contact, idx) => (
                  <div
                    key={contact.id || idx}
                    className="p-2.5 rounded-lg border border-border bg-surface flex items-center justify-between gap-3 hover:border-emerald-500/40 transition-colors"
                    data-testid={`wa-contact-option-${contact.id}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold flex items-center justify-center text-xs shrink-0 border border-emerald-300 dark:border-emerald-700">
                        {contact.avatarInitial || contact.name[0] || 'م'}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-text truncate">{contact.name}</div>
                        <div className="text-[10px] text-text-muted truncate">
                          {contact.jobTitle} {contact.department ? `• ${contact.department}` : ''}
                        </div>
                      </div>
                    </div>

                    <a
                      href={buildWhatsAppUrl(contact.number, forgotDraftMessage)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shrink-0 shadow-2xs"
                      data-testid={`wa-contact-btn-${contact.id}`}
                    >
                      <WhatsAppIcon className="w-3.5 h-3.5" />
                      <span>مراسلة</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowForgotModal(false)}
            >
              إغلاق
            </Button>
          </div>
        </div>
      </Modal>

      {/* Sign Up Info Modal */}
      <Modal
        isOpen={showSignupModal}
        onClose={() => setShowSignupModal(false)}
        title="إنشاء حساب جديد"
        size={signupCount > 1 ? 'md' : 'sm'}
      >
        <div className="space-y-4 text-sm leading-relaxed text-text">
          <p className="text-text-muted">
            يتم تسجيل وتفعيل حسابات المتدربين والمدربين بصورة مركزية من خلال إدارة التدريب. لبدء خطوات التسجيل أو الحصول على حساب جديد، يرجى التواصل مع الدعم الفني عبر واتساب:
          </p>

          {/* Loading State */}
          {isSignupLoading && (
            <div className="flex items-center justify-center py-6 text-text-muted gap-2 text-xs" data-testid="signup-wa-loading">
              <span className="spinner" aria-hidden="true" />
              <span>جارٍ تحميل بيانات مسؤولي التواصل...</span>
            </div>
          )}

          {/* Error State */}
          {!isSignupLoading && signupError && (
            <Alert variant="danger" data-testid="signup-wa-error">
              <div className="flex items-center justify-between gap-2">
                <span>{signupError}</span>
                <button
                  type="button"
                  onClick={() => refetchSignup()}
                  className="text-xs text-primary font-bold hover:underline cursor-pointer shrink-0"
                >
                  إعادة المحاولة
                </button>
              </div>
            </Alert>
          )}

          {/* Zero Contacts: Unavailable State */}
          {!isSignupLoading && !signupError && signupCount === 0 && (
            <Alert
              variant="warning"
              title="خدمة التواصل عبر واتساب غير متوفرة حالياً"
              data-testid="signup-wa-unavailable"
            >
              لا تتوفر جهات اتصال نشطة حالياً لاستقبال طلبات إنشاء الحسابات عبر واتساب. يرجى التوجه إلى منسق التدريب بالقطاع التابع لك أو مراجعة إدارة التدريب المركزية بالشركة.
            </Alert>
          )}

          {/* Exactly One Contact: Prominent Direct Contact Action */}
          {!isSignupLoading && !signupError && signupCount === 1 && (
            <div className="space-y-3">
              {signupContacts[0] && (
                <div className="text-xs text-text-muted flex items-center gap-1.5">
                  <span className="font-medium text-text">المسؤول:</span>
                  <span>{signupContacts[0].name}</span>
                  {signupContacts[0].department && <span>— {signupContacts[0].department}</span>}
                </div>
              )}
              <a
                href={buildWhatsAppUrl(signupContacts[0].number, SIGNUP_DRAFT_MESSAGE)}
                target="_blank"
                rel="noopener noreferrer"
                className="modal-whatsapp-btn"
                id="signup-whatsapp-btn"
                data-testid="signup-whatsapp-btn"
              >
                <WhatsAppIcon className="modal-whatsapp-icon" />
                <span>تواصل مع الدعم</span>
              </a>
            </div>
          )}

          {/* Multiple Contacts: Coordinator Selection List */}
          {!isSignupLoading && !signupError && signupCount > 1 && (
            <div className="space-y-2.5" data-testid="signup-wa-multiple-contacts">
              <div className="text-xs font-bold text-text">
                اختر منسق الدعم المناسب للتواصل:
              </div>
              <p className="text-[11px] text-text-muted">
                يتوفر أكثر من مسؤول لمساعدتك، يرجى اختيار المسؤول المختص بقطاعك:
              </p>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                {signupContacts.map((contact, idx) => (
                  <div
                    key={contact.id || idx}
                    className="p-2.5 rounded-lg border border-border bg-surface flex items-center justify-between gap-3 hover:border-emerald-500/40 transition-colors"
                    data-testid={`wa-contact-option-${contact.id}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold flex items-center justify-center text-xs shrink-0 border border-emerald-300 dark:border-emerald-700">
                        {contact.avatarInitial || contact.name[0] || 'م'}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-text truncate">{contact.name}</div>
                        <div className="text-[10px] text-text-muted truncate">
                          {contact.jobTitle} {contact.department ? `• ${contact.department}` : ''}
                        </div>
                      </div>
                    </div>

                    <a
                      href={buildWhatsAppUrl(contact.number, SIGNUP_DRAFT_MESSAGE)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shrink-0 shadow-2xs"
                      data-testid={`wa-contact-btn-${contact.id}`}
                    >
                      <WhatsAppIcon className="w-3.5 h-3.5" />
                      <span>مراسلة</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowSignupModal(false)}
            >
              إغلاق
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default LoginForm;
