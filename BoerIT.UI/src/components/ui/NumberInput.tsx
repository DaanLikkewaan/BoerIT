'use client';

/**
 * A number box that behaves the way people expect:
 *  - accepts a decimal comma ("37,5") as well as a dot — South African and
 *    Namibian users type commas, which a plain <input type="number"> silently drops
 *  - ignores spaces used as thousand separators ("5 000")
 *  - never changes value when the mouse wheel scrolls over it
 *  - opens the number keyboard on phones
 *  - selects its contents on focus, so typing replaces the old value
 */

import { cn } from '@/lib/utils';

interface NumberInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: string;
  onChange: (value: string) => void;
  /** Whole numbers only (animal counts, workers) */
  integer?: boolean;
}

export function NumberInput({ value, onChange, integer, className, ...rest }: NumberInputProps) {
  return (
    <input
      {...rest}
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      value={value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const cleaned = e.target.value.replace(/\s/g, '').replace(',', '.');
        const pattern = integer ? /^\d*$/ : /^\d*\.?\d*$/;
        if (pattern.test(cleaned)) onChange(cleaned);
      }}
      className={cn(
        'bg-stone-900 border border-stone-600 text-white text-base placeholder-stone-500 rounded-lg px-3 py-2.5 text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 transition-colors',
        className,
      )}
    />
  );
}
