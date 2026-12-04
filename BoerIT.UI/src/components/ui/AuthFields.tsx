'use client';

/** Shared pieces for the sign-in, sign-up and password pages */

import { forwardRef, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/components/PreferencesProvider';

export const authInputClass =
  'w-full bg-stone-900 border border-stone-600 text-white placeholder-stone-500 rounded-lg px-3.5 py-3 text-base focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 transition-colors';

export function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return <label htmlFor={htmlFor} className="block text-sm font-medium text-stone-300 mb-1.5">{children}</label>;
}

export function FieldError({ children }: { children?: React.ReactNode }) {
  return children ? <p className="mt-1.5 text-sm text-red-400">{children}</p> : null;
}

/** Password box with a "Show / Hide" button, so people can check what they typed */
export const PasswordInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function PasswordInput({ className, ...props }, ref) {
    const [show, setShow] = useState(false);
    const t = useT();
    return (
      <div className="relative">
        <input ref={ref} {...props} type={show ? 'text' : 'password'} className={cn(authInputClass, 'pr-24', className)} />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-sm text-stone-300 hover:text-white px-2 py-1 transition-colors"
        >
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          {show ? t('common.hide') : t('common.show')}
        </button>
      </div>
    );
  },
);

export function SubmitButton({ busy, children, busyText }: { busy: boolean; children: React.ReactNode; busyText: string }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-ink font-semibold py-3 px-4 rounded-lg text-base transition-colors flex items-center justify-center gap-2"
    >
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
      {busy ? busyText : children}
    </button>
  );
}
