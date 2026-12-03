'use client';

/**
 * app/(auth)/login/page.tsx
 *
 * react-hook-form tracks the fields; zodResolver runs the loginSchema and puts
 * any problems in `formState.errors` (as message keys, shown translated).
 */

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';

import { ALLOW_REGISTRATION } from '@/lib/config';
import { loginSchema, type LoginFormData } from '@/lib/validators';
import { authApi } from '@/lib/api/auth';
import { useAuth } from '@/lib/auth/useAuth';
import { ApiError } from '@/lib/api/client';
import { useErrorText, useT } from '@/components/PreferencesProvider';
import { FieldError, FieldLabel, PasswordInput, SubmitButton, authInputClass } from '@/components/ui/AuthFields';

export default function LoginPage() {
  const router = useRouter();
  const { setAuth } = useAuth();
  const t = useT();
  const errorText = useErrorText();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  async function onSubmit(data: LoginFormData) {
    try {
      const response = await authApi.login(data);
      setAuth(
        {
          userId: response.userId,
          email: response.email,
          firstName: response.firstName,
          lastName: response.lastName,
        },
        response.accessToken
      );
      toast.success(t('login.welcomeBack', { name: response.firstName }));
      router.push('/dashboard');
    } catch (err) {
      const wrongDetails = err instanceof ApiError && (err.status === 401 || err.status === 400);
      toast.error(wrongDetails ? t('login.failed') : t('common.networkError'));
    }
  }

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-white">{t('login.title')}</h1>
        <p className="text-stone-300 mt-1 text-base">{t('login.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
        <div>
          <FieldLabel htmlFor="email">{t('auth.email')}</FieldLabel>
          <input
            id="email"
            type="email"
            autoComplete="email"
            {...register('email')}
            className={authInputClass}
            placeholder="you@example.com"
          />
          <FieldError>{errorText(errors.email?.message)}</FieldError>
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <FieldLabel htmlFor="password">{t('auth.password')}</FieldLabel>
            <Link href="/forgot-password" className="text-sm text-amber-400 hover:text-amber-300 underline underline-offset-2">
              {t('login.forgot')}
            </Link>
          </div>
          <PasswordInput id="password" autoComplete="current-password" {...register('password')} placeholder="••••••••" />
          <FieldError>{errorText(errors.password?.message)}</FieldError>
        </div>

        <SubmitButton busy={isSubmitting} busyText={t('login.submitting')}>{t('login.submit')}</SubmitButton>
      </form>

      <p className="mt-6 text-center text-base text-stone-300">
        {ALLOW_REGISTRATION ? (
          <>
            {t('login.noAccount')}{' '}
            <Link href="/register" className="text-amber-400 hover:text-amber-300 font-medium transition-colors">
              {t('login.createOne')}
            </Link>
          </>
        ) : (
          <>{t('login.privateDemo')}</>
        )}
      </p>
    </div>
  );
}
