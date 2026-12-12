-- 004_forecast_results.sql
-- Phase 1 of the forecast model: keep the inputs each forecast was made from,
-- and the per-year results farmers act on (break-even, margin of safety,
-- profit per hectare, herd size in LSU and the herd at the start of each year).

ALTER TABLE forecasts
    ADD COLUMN IF NOT EXISTS inputs TEXT;

ALTER TABLE forecast_years
    ADD COLUMN IF NOT EXISTS lsu                  NUMERIC(12,2),
    ADD COLUMN IF NOT EXISTS break_even_income    NUMERIC(15,2),
    ADD COLUMN IF NOT EXISTS margin_of_safety_pct NUMERIC(8,1),
    ADD COLUMN IF NOT EXISTS break_even_head      NUMERIC(12,1),
    ADD COLUMN IF NOT EXISTS profit_per_ha        NUMERIC(12,2),
    ADD COLUMN IF NOT EXISTS herd                 TEXT;

ALTER TABLE forecast_line_items
    ADD COLUMN IF NOT EXISTS enterprise TEXT; -- cattle | sheep | farm
