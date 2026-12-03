'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';

import { registerSchema, type RegisterFormData } from '@/lib/validators';
import { authApi } from '@/lib/api/auth';
import { useAuth } from '@/lib/auth/useAuth';
import { ApiError } from '@/lib/api/client';
import { ALLOW_REGISTRATION } from '@/lib/config';
import { useErrorText, useT } from '@/components/PreferencesProvider';
import { FieldError, FieldLabel, PasswordInput, SubmitButton, authInputClass } from '@/components/ui/AuthFields';

export default function RegisterPage() {
  const t = useT();

  // Someone following an old link to /register on the private demo gets a
  // clear explanation instead of a form the API would refuse.
  if (!ALLOW_REGISTRATION) {
    return (
      <div className="text-center">
        <h1 className="text-2xl font-semibold text-white">{t('register.closedTitle')}</h1>
        <p className="mt-3 text-base text-stone-300 leading-relaxed">{t('register.closedText')}</p>
        <Link
          href="/login"
          className="mt-6 inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-ink font-semibold px-5 py-3 rounded-lg text-base transition-colors"
        >
          {t('register.goToSignIn')}
        </Link>
      </div>
    );
  }

  return <RegisterForm />;
}

function RegisterForm() {
  const router = useRouter();
  const { setAuth } = useAuth();
  const t = useT();
  const errorText = useErrorText();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
  });

  async function onSubmit(data: RegisterFormData) {
    try {
      const response = await authApi.register({
        email: data.email,
        password: data.password,
        firstName: data.firstName,
        lastName: data.lastName,
      });
      setAuth(
        {
          userId: response.userId,
          email: response.email,
          firstName: response.firstName,
          lastName: response.lastName,
        },
        response.accessToken
      );
      toast.success(t('register.success'));
      router.push('/dashboard');
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) toast.error(t('register.emailTaken'));
      else if (err instanceof ApiError && err.status === 403) toast.error(t('register.closedText'));
      else toast.error(t('common.networkError'));
    }
  }

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-white">{t('register.title')}</h1>
        <p className="text-stone-300 mt-1 text-base">{t('register.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <FieldLabel htmlFor="firstName">{t('register.firstName')}</FieldLabel>
            <input id="firstName" type="text" autoComplete="given-name" {...register('firstName')} className={authInputClass} placeholder="Jan" />
            <FieldError>{errorText(errors.firstName?.message)}</FieldError>
          </div>
          <div>
            <FieldLabel htmlFor="lastName">{t('register.lastName')}</FieldLabel>
            <input id="lastName" type="text" autoComplete="family-name" {...register('lastName')} className={authInputClass} placeholder="van der Berg" />
            <FieldError>{errorText(errors.lastName?.message)}</FieldError>
          </div>
        </div>

        <div>
          <FieldLabel htmlFor="email">{t('auth.email')}</FieldLabel>
          <input id="email" type="email" autoComplete="email" {...register('email')} className={authInputClass} placeholder="you@example.com" />
          <FieldError>{errorText(errors.email?.message)}</FieldError>
        </div>

        <div>
          <FieldLabel htmlFor="password">{t('auth.password')}</FieldLabel>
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

        <div className="pt-2">
          <SubmitButton busy={isSubmitting} busyText={t('register.submitting')}>{t('register.submit')}</SubmitButton>
        </div>
      </form>

      <p className="mt-6 text-center text-base text-stone-300">
        {t('register.haveAccount')}{' '}
        <Link href="/login" className="text-amber-400 hover:text-amber-300 font-medium transition-colors">
          {t('register.signIn')}
        </Link>
      </p>
    </div>
  );
}
