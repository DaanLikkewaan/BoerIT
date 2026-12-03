/**
 * tailwind.config.ts
 *
 * WHY THIS FILE?
 * Tailwind is a utility-first CSS framework — it generates only the CSS classes
 * actually used in your code. The `content` array tells Tailwind which files to
 * scan. Any file not listed here won't have its classes included in the build.
 *
 * The `darkMode: 'class'` setting means dark mode is toggled by adding the
 * `dark` class to <html>. The root layout sets it from the user's saved choice
 * (a cookie), and the light/dark switch changes it.
 *
 * The `theme.extend` block adds to (not replaces) Tailwind's defaults.
 * We extend `colors` to map shadcn/ui's CSS variables into Tailwind classes,
 * so `bg-primary`, `text-muted-foreground` etc. all work correctly.
 */

import type { Config } from 'tailwindcss';

/**
 * Light / dark theme: the colours used across the app (stone greys, white text,
 * and the amber / emerald / red accents used for text) read CSS variables that
 * globals.css swaps when the `dark` class is on <html>. Pages keep writing
 * `bg-stone-900` or `text-white` and get the right colour in either theme.
 * `ink` and `paper` never change — for text on amber and red buttons.
 */
const themed = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;
const stone = Object.fromEntries(
  [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((s) => [s, themed(`stone-${s}`)]),
);

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'monospace'],
      },
      colors: {
        stone,
        white: themed('white'),
        amber: { 300: themed('amber-300'), 400: themed('amber-400') },
        emerald: { 400: themed('emerald-400') },
        red: { 200: themed('red-200'), 400: themed('red-400') },
        ink: '#0c0a09',
        paper: '#ffffff',
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
    },
  },
  plugins: [],
};

export default config;
