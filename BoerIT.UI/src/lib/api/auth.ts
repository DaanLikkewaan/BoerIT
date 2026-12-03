import { apiClient } from './client';
import type { AuthResponse, LoginPayload, RegisterPayload } from '@/types/auth';
import type { Lang } from '@/lib/i18n';

export const authApi = {
  login: (payload: LoginPayload) =>
    apiClient.post<AuthResponse>('/api/auth/login', payload),

  register: (payload: RegisterPayload) =>
    apiClient.post<AuthResponse>('/api/auth/register', payload),

  /** Always succeeds (202), whether or not the email has an account */
  forgotPassword: (email: string, language: Lang) =>
    apiClient.post<void>('/api/auth/forgot-password', { email, language }),

  /** Fails with ApiError message "invalid_token" or "weak_password" */
  resetPassword: (token: string, newPassword: string) =>
    apiClient.post<AuthResponse>('/api/auth/reset-password', { token, newPassword }),
};
