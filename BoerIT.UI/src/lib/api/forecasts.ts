import { apiClient } from './client';
import type { ComparePayload, CompareResult, Forecast, ForecastPreview, ForecastSummary, GenerateForecastPayload, PreviewPayload } from '@/types/forecast';

export const forecastsApi = {
  list: (farmId: string) =>
    apiClient.get<ForecastSummary[]>(`/api/farms/${farmId}/forecasts`),

  get: (farmId: string, forecastId: string) =>
    apiClient.get<Forecast>(`/api/farms/${farmId}/forecasts/${forecastId}`),

  generate: (farmId: string, payload: GenerateForecastPayload) =>
    apiClient.post<Forecast>(`/api/farms/${farmId}/forecasts`, payload),

  /** Runs the forecast on unsaved wizard values without storing it */
  preview: (farmId: string, payload: PreviewPayload) =>
    apiClient.post<ForecastPreview>(`/api/farms/${farmId}/forecasts/preview`, payload),

  /** "What if?": the saved setup run once per scenario, nothing stored */
  compare: (farmId: string, payload: ComparePayload) =>
    apiClient.post<CompareResult>(`/api/farms/${farmId}/forecasts/compare`, payload),

  delete: (farmId: string, forecastId: string) =>
    apiClient.delete<void>(`/api/farms/${farmId}/forecasts/${forecastId}`),
};
