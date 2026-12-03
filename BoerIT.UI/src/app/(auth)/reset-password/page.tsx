'use client';

/**
 * Opened from the link in the "reset your password" email
 * (/reset-password?token=…). The user types a new password twice; on success
 * they are signed straight in.
 */

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { LinkIcon } from 'lucide-react';

import { resetPasswordSchema, type ResetPasswordFormData } from '@/lib/validators';
import { authApi } from '@/lib/api/auth';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/useAuth';
import { useErrorText, useT } from '@/components/PreferencesProvider';
import { PageLoader } from '@/components/ui/Feedback';
import { FieldError, FieldLabel, PasswordInput, SubmitButton } from '@/components/ui/AuthFields';

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ResetPasswordForm />
    </Suspense>
  );
}

function InvalidLink() {
  const t = useT();
  return (
    <div>
      <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center mb-4">
        <LinkIcon className="w-6 h-6 text-red-400" />
      </div>
      <h1 className="text-2xl font-semibold text-white">{t('reset.invalidTitle')}</h1>
      <p className="text-stone-300 mt-2 text-base">{t('reset.invalidText')}</p>
      <Link
        href="/forgot-password"
        className="mt-6 inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-5 py-3 rounded-lg text-base transition-colors"
      >
        {t('reset.requestNew')}
      </Link>
    </div>
  );
}

function ResetPasswordForm() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const { setAuth } = useAuth();
  const t = useT();
  const errorText = useErrorText();
  const [linkInvalid, setLinkInvalid] = useState(token === '');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormData>({ resolver: zodResolver(resetPasswordSchema) });

  async function onSubmit(data: ResetPasswordFormData) {
    try {
      const response = await authApi.resetPassword(token, data.password);
      setAuth(
        { userId: response.userId, email: response.email, firstName: response.firstName, lastName: response.lastName },
        response.accessToken,
      );
      toast.success(t('reset.success'));
      router.push('/dashboard');
    } catch (err) {
      if (err instanceof ApiError && err.message === 'invalid_token') setLinkInvalid(true);
      else if (err instanceof ApiError && err.message === 'weak_password') toast.error(t('v.passwordMin'));
      else toast.error(t('common.networkError'));
    }
  }

  if (linkInvalid) return <InvalidLink />;

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-white">{t('reset.title')}</h1>
        <p className="text-stone-300 mt-1 text-base">{t('reset.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
        <div>
          <FieldLabel htmlFor="password">{t('reset.newPassword')}</FieldLabel>
          <PasswordInput id="password" autoComplete="new-password" {...register('password')} placeholder={t('register.passwordPlaceholder')} />
          {errors.password
            ? <FieldError>{errorText(errors.password.message)}</FieldError>
            : <p className="mt-1.5 text-sm text-stone-400">{t('register.passwordRules')}</p>}
        </div>
        <div>
          <FieldLabel htmlFor="confirmPassword">{t('register.confirmPassword')}</FieldLabel>
          <PasswordInput id="confirmPassword" autoComplete="new-password" {...register('confirmPassword')} placeholder="••••••••" />
          <FieldError>{errorText(errors.confirmPassword?.message)}</FieldError>
        </div>
        <SubmitButton busy={isSubmitting} busyText={t('reset.submitting')}>{t('reset.submit')}</SubmitButton>
      </form>
    </div>
  );
}
