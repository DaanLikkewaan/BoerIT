-- 002_farm_currency.sql
-- Each farm reports its prices in either South African Rand or Namibian Dollar.
-- The two currencies are pegged 1:1, so this only changes how amounts are labelled.

ALTER TABLE farms
    ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'ZAR';

ALTER TABLE farms
    DROP CONSTRAINT IF EXISTS chk_farms_currency;

ALTER TABLE farms
    ADD CONSTRAINT chk_farms_currency CHECK (currency IN ('ZAR', 'NAD'));
