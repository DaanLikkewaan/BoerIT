-- 005_herd_and_sales.sql
-- Phase 2 of the forecast model: every class of animal sold has its own
-- channel (auction or abattoir), weight and price, and prices come from a
-- dated reference list that the farmer can override.

-- ── Reference prices ─────────────────────────────────────────────────────────
-- One row per species, sale class and channel for each date a price list was
-- taken. The forecast uses the newest row (as_of) for each class and channel.
-- To update the list, add a new script that inserts rows with a newer as_of.

CREATE TABLE IF NOT EXISTS reference_prices (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    species      TEXT          NOT NULL,  -- cattle | sheep
    sale_class   TEXT          NOT NULL,  -- weaner_m | weaner_f | ox | cull_cow | old_bull | lamb | older_lamb | cull_ewe | old_ram
    channel      TEXT          NOT NULL,  -- auction | abattoir
    basis        TEXT          NOT NULL,  -- live | carcass (what the price per kg is paid on)
    grade        TEXT,                    -- carcass grade the price is for, e.g. A2
    price_per_kg NUMERIC(10,2) NOT NULL,
    source       TEXT          NOT NULL,
    as_of        DATE          NOT NULL,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (species, sale_class, channel, as_of)
);

-- NAU weekly market information, week 39 (21–25 September 2026). Prices exclude VAT.
-- Auction prices are LABTA averages for 15–18 September 2026.
INSERT INTO reference_prices (species, sale_class, channel, basis, grade, price_per_kg, source, as_of) VALUES
    ('cattle', 'weaner_m',   'auction',  'live',    NULL,  37.98, 'NAU week 39: LABTA auctions, tollies', '2026-09-25'),
    ('cattle', 'weaner_f',   'auction',  'live',    NULL,  33.53, 'NAU week 39: LABTA auctions, heifers', '2026-09-25'),
    ('cattle', 'ox',         'auction',  'live',    NULL,  38.25, 'NAU week 39: LABTA auctions, slaughter oxen', '2026-09-25'),
    ('cattle', 'ox',         'abattoir', 'carcass', 'A2',  74.00, 'NAU week 39: Beefcor oxen, conformation 3+, 230–249 kg', '2026-09-25'),
    ('cattle', 'cull_cow',   'auction',  'live',    NULL,  31.51, 'NAU week 39: LABTA auctions, cows (medium)', '2026-09-25'),
    ('cattle', 'cull_cow',   'abattoir', 'carcass', 'C2',  64.00, 'NAU week 39: Beefcor cows, conformation 2+', '2026-09-25'),
    ('cattle', 'old_bull',   'auction',  'live',    NULL,  34.92, 'NAU week 39: LABTA auctions, slaughter bulls', '2026-09-25'),
    ('cattle', 'old_bull',   'abattoir', 'carcass', 'C2',  60.00, 'NAU week 39: Beefcor C2 cows, less N$4 for C-grade bulls', '2026-09-25'),
    ('sheep',  'lamb',       'auction',  'live',    NULL,  38.80, 'NAU week 39: LABTA auctions, slaughter sheep (Dorper)', '2026-09-25'),
    ('sheep',  'lamb',       'abattoir', 'carcass', 'A2',  93.04, 'NAU week 39: NNMP Aranos, local price', '2026-09-25'),
    ('sheep',  'older_lamb', 'auction',  'live',    NULL,  38.80, 'NAU week 39: LABTA auctions, slaughter sheep (Dorper)', '2026-09-25'),
    ('sheep',  'older_lamb', 'abattoir', 'carcass', 'AB2', 66.96, 'NAU week 39: NNMP Aranos, local price', '2026-09-25'),
    ('sheep',  'cull_ewe',   'auction',  'live',    NULL,  38.80, 'NAU week 39: LABTA auctions, slaughter sheep (Dorper)', '2026-09-25'),
    ('sheep',  'cull_ewe',   'abattoir', 'carcass', 'C2',  62.61, 'NAU week 39: NNMP Aranos, local price', '2026-09-25'),
    ('sheep',  'old_ram',    'auction',  'live',    NULL,  38.80, 'NAU week 39: LABTA auctions, slaughter sheep (Dorper)', '2026-09-25'),
    ('sheep',  'old_ram',    'abattoir', 'carcass', 'C2',  52.61, 'NAU week 39: NNMP Aranos, less N$10 for rams', '2026-09-25')
ON CONFLICT (species, sale_class, channel, as_of) DO NOTHING;

-- ── Move phase 1 settings to the phase 2 names ───────────────────────────────

-- Sale weights were live weights; they keep their value under the new name.
INSERT INTO farm_parameters (farm_id, parameter_key, parameter_value, unit, category)
SELECT farm_id, m.new_key, parameter_value, 'kg', m.category
FROM farm_parameters fp
JOIN (VALUES
    ('cattle_tolly_sale_weight_kg', 'cattle_weaner_m_live_kg', 'Cattle Sales'),
    ('cattle_cull_cow_weight_kg',   'cattle_cull_cow_live_kg', 'Cattle Sales'),
    ('sheep_lamb_sale_weight_kg',   'sheep_lamb_live_kg',      'Sheep Sales'),
    ('sheep_cull_ewe_weight_kg',    'sheep_cull_ewe_live_kg',  'Sheep Sales')
) AS m(old_key, new_key, category) ON fp.parameter_key = m.old_key
ON CONFLICT (farm_id, parameter_key) DO NOTHING;

-- Prices were live prices per kg. A farmer who typed their own price keeps it
-- as an auction price, and that class is sold at auction. Untouched defaults
-- are dropped so the reference price list applies.
INSERT INTO farm_parameters (farm_id, parameter_key, parameter_value, unit, category)
SELECT farm_id, m.price_key, parameter_value, 'per kg', m.category
FROM farm_parameters fp
JOIN (VALUES
    ('cattle_tolly_price_per_kg',    '37', 'cattle_weaner_m_price_auction', 'Cattle Sales'),
    ('cattle_cull_cow_price_per_kg', '28', 'cattle_cull_cow_price_auction', 'Cattle Sales'),
    ('sheep_lamb_price_per_kg',      '30', 'sheep_lamb_price_auction',      'Sheep Sales'),
    ('sheep_cull_ewe_price_per_kg',  '26', 'sheep_cull_ewe_price_auction',  'Sheep Sales')
) AS m(old_key, old_default, price_key, category) ON fp.parameter_key = m.old_key
WHERE fp.parameter_value <> m.old_default
ON CONFLICT (farm_id, parameter_key) DO NOTHING;

INSERT INTO farm_parameters (farm_id, parameter_key, parameter_value, unit, category)
SELECT farm_id, m.channel_key, 'auction', '', m.category
FROM farm_parameters fp
JOIN (VALUES
    ('cattle_cull_cow_price_per_kg', '28', 'cattle_cull_cow_channel', 'Cattle Sales'),
    ('sheep_lamb_price_per_kg',      '30', 'sheep_lamb_channel',      'Sheep Sales'),
    ('sheep_cull_ewe_price_per_kg',  '26', 'sheep_cull_ewe_channel',  'Sheep Sales')
) AS m(old_key, old_default, channel_key, category) ON fp.parameter_key = m.old_key
WHERE fp.parameter_value <> m.old_default
ON CONFLICT (farm_id, parameter_key) DO NOTHING;

-- Selling costs: auction commission is now its own setting, charged on auction
-- sales only. The old 7% default (commission + levies) becomes 1% levies and
-- insurance on all sales. A farmer who typed their own total keeps it, with no
-- separate commission, so their numbers do not change.
INSERT INTO farm_parameters (farm_id, parameter_key, parameter_value, unit, category)
SELECT farm_id, 'auction_commission_pct', '0', '%', 'Selling Costs'
FROM farm_parameters
WHERE parameter_key = 'selling_cost_pct' AND parameter_value <> '7'
ON CONFLICT (farm_id, parameter_key) DO NOTHING;

UPDATE farm_parameters SET parameter_value = '1'
WHERE parameter_key = 'selling_cost_pct' AND parameter_value = '7';

DELETE FROM farm_parameters WHERE parameter_key IN (
    'cattle_tolly_sale_weight_kg', 'cattle_tolly_price_per_kg',
    'cattle_cull_cow_weight_kg',   'cattle_cull_cow_price_per_kg',
    'sheep_lamb_sale_weight_kg',   'sheep_lamb_price_per_kg',
    'sheep_cull_ewe_weight_kg',    'sheep_cull_ewe_price_per_kg'
);
