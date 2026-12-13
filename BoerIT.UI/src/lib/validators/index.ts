/**
 * lib/validators/index.ts
 *
 * WHY ZOD?
 * Zod is a TypeScript-first schema validation library. Instead of writing
 * manual `if (!email.includes('@'))` checks, you declare the shape of valid
 * data once and Zod handles validation AND type inference simultaneously.
 *
 * The `z.infer<typeof schema>` pattern means your form types are ALWAYS in
 * sync with your validation rules — no duplication, no drift.
 */

import { z } from 'zod';

// Messages are keys from lib/i18n/en.ts, shown in the user's language with
// useErrorText() from components/PreferencesProvider.

const newPassword = z
  .string()
  .min(8, 'v.passwordMin')
  .regex(/[A-Z]/, 'v.passwordUpper')
  .regex(/[0-9]/, 'v.passwordNumber');

export const loginSchema = z.object({
  email: z.string().email('v.email'),
  password: z.string().min(1, 'v.passwordRequired'),
});

export const registerSchema = z.object({
  firstName: z.string().min(1, 'v.firstName').max(100),
  lastName: z.string().min(1, 'v.lastName').max(100),
  email: z.string().email('v.email'),
  password: newPassword,
  confirmPassword: z.string(),
}).refine((d) => d.password === d.confirmPassword, {
  message: 'v.passwordMatch',
  path: ['confirmPassword'],
});

export const forgotPasswordSchema = z.object({
  email: z.string().email('v.email'),
});

export const resetPasswordSchema = z.object({
  password: newPassword,
  confirmPassword: z.string(),
}).refine((d) => d.password === d.confirmPassword, {
  message: 'v.passwordMatch',
  path: ['confirmPassword'],
});

export const farmSchema = z.object({
  name: z.string().min(1, 'v.farmName').max(200),
  description: z.string().max(1000).optional(),
  location: z.string().max(200).optional(),
  landHectares: z
    .number({ error: 'v.landHectares' })
    .positive('v.landHectares')
    .max(1_000_000),
  currency: z.enum(['ZAR', 'NAD'], { error: 'v.currency' }),
});

export const livestockGroupSchema = z.object({
  species: z.enum(['cattle', 'sheep']),
  category: z.enum(['cow', 'bull', 'tolly', 'heifer', 'ox', 'ewe', 'ram', 'lamb', 'hogget']),
  currentCount: z.number().int().min(0, 'Count cannot be negative'),
  targetCount: z.number().int().min(0).optional(),
  averageAgeMonths: z.number().min(0).optional(),
  averageWeightKg: z.number().min(0).optional(),
});

export const generateForecastSchema = z.object({
  forecastYears: z
    .number({ error: 'Must be a number' })
    .int()
    .min(1, 'Minimum 1 year')
    .max(20, 'Maximum 20 years'),
});

// Inferred types — these replace manually written interface definitions for forms
export type LoginFormData = z.infer<typeof loginSchema>;
export type RegisterFormData = z.infer<typeof registerSchema>;
export type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>;
export type FarmFormData = z.infer<typeof farmSchema>;
export type LivestockGroupFormData = z.infer<typeof livestockGroupSchema>;
export type GenerateForecastFormData = z.infer<typeof generateForecastSchema>;
