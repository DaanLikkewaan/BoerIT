'use client';

/**
 * "Forgot your password?" — asks for an email address and has the API email a
 * link to /reset-password. The answer is the same whether or not the address
 * has an account, so nobody can use this page to find out who is registered.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { ArrowLeft, MailCheck } from 'lucide-react';

import { forgotPasswordSchema, type ForgotPasswordFormData } from '@/lib/validators';
import { authApi } from '@/lib/api/auth';
import { useErrorText, usePreferences, useT } from '@/components/PreferencesProvider';
import { FieldError, FieldLabel, SubmitButton, authInputClass } from '@/components/ui/AuthFields';

export default function ForgotPasswordPage() {
  const t = useT();
  const errorText = useErrorText();
  const { lang } = usePreferences();
  const [sentTo, setSentTo] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormData>({ resolver: zodResolver(forgotPasswordSchema) });

  async function onSubmit(data: ForgotPasswordFormData) {
    try {
      await authApi.forgotPassword(data.email, lang);
      setSentTo(data.email);
    } catch {
      toast.error(t('common.networkError'));
    }
  }

  const backLink = (
    <Link href="/login" className="inline-flex items-center gap-2 text-base text-amber-400 hover:text-amber-300 font-medium">
      <ArrowLeft className="w-4 h-4" /> {t('forgot.backToSignIn')}
    </Link>
  );

  if (sentTo) {
    return (
      <div>
        <div className="w-12 h-12 rounded-full bg-emerald-500/10 flex items-center justify-center mb-4">
          <MailCheck className="w-6 h-6 text-emerald-400" />
        </div>
        <h1 className="text-2xl font-semibold text-white">{t('forgot.sentTitle')}</h1>
        <p className="text-stone-300 mt-2 text-base">{t('forgot.sentText', { email: sentTo })}</p>
        <p className="text-stone-400 mt-3 text-sm">{t('forgot.sentHint')}</p>
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 mt-6">
          <button
            onClick={() => setSentTo(null)}
            className="px-5 py-3 rounded-lg text-base font-medium border border-stone-600 text-white hover:bg-stone-800 transition-colors"
          >
            {t('forgot.tryAgain')}
          </button>
          {backLink}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-white">{t('forgot.title')}</h1>
        <p className="text-stone-300 mt-1 text-base">{t('forgot.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
        <div>
          <FieldLabel htmlFor="email">{t('auth.email')}</FieldLabel>
          <input id="email" type="email" autoComplete="email" {...register('email')} className={authInputClass} placeholder="you@example.com" />
          <FieldError>{errorText(errors.email?.message)}</FieldError>
        </div>
        <SubmitButton busy={isSubmitting} busyText={t('forgot.submitting')}>{t('forgot.submit')}</SubmitButton>
      </form>

      <div className="mt-6 text-center">{backLink}</div>
    </div>
  );
}
