-- 006_land_and_money.sql
-- Phase 3 of the forecast model: land, cash and finance.
--
--  * farm_loans: the farm's loans, each paid off over the years left on it.
--  * forecast_years gets what the veld can carry (LSU), kg of animal produced
--    per hectare of grazing, the money left after loan repayments and the
--    family's living costs, and the bank balance month by month.
--
-- The new farm settings (grazing hectares, hectares per LSU, sale months,
-- lick months, living costs, equipment reserve, bank balance and payment
-- delay) are kept in farm_parameters like the others; the forecast engine
-- falls back to a default for any that are missing.

CREATE TABLE IF NOT EXISTS farm_loans (
    id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    farm_id            UUID          NOT NULL REFERENCES farms (id) ON DELETE CASCADE,
    name               TEXT          NOT NULL,
    balance            NUMERIC(15,2) NOT NULL CHECK (balance >= 0),
    interest_rate_pct  NUMERIC(6,2)  NOT NULL CHECK (interest_rate_pct >= 0),
    years_left         INT           NOT NULL CHECK (years_left > 0),
    payment_month      INT           NOT NULL DEFAULT 0 CHECK (payment_month BETWEEN 0 AND 12), -- 0 = every month
    sort_order         INT           NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_farm_loans_farm_id ON farm_loans (farm_id);

ALTER TABLE forecast_years
    ADD COLUMN IF NOT EXISTS capacity_lsu NUMERIC(12,2),
    ADD COLUMN IF NOT EXISTS kg_per_ha    NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS cash_left    NUMERIC(15,2),
    ADD COLUMN IF NOT EXISTS cash_flow    TEXT;
