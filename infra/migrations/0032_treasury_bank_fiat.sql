ALTER TABLE treasury_wallets
  DROP CONSTRAINT treasury_wallets_category_check,
  ADD CONSTRAINT treasury_wallets_category_check CHECK ("category" IN ('cny', 'external', 'crypto', 'stock', 'bank'));

ALTER TABLE treasury_assets
  DROP CONSTRAINT treasury_assets_kind_check,
  ADD CONSTRAINT treasury_assets_kind_check CHECK ("kind" IN ('crypto', 'stock', 'fiat'));
