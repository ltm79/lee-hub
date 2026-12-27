create table if not exists market_share (
  id text primary key,
  market text not null,
  year integer not null,
  quarter integer not null default 0 check (quarter between 0 and 4),
  firm text not null,
  square_feet double precision not null check (square_feet >= 0),
  deals integer not null check (deals >= 0),
  source text not null default 'upload',
  updated_at timestamptz not null default now()
);

create unique index if not exists market_share_period_firm_idx
  on market_share (market, year, quarter, firm);

insert into market_share (id, market, year, quarter, firm, square_feet, deals, source) values
  ('sgv-2024-0-jll', 'San Gabriel Valley', 2024, 0, 'JLL', 2741992, 18, 'leepro'),
  ('sgv-2024-0-lee', 'San Gabriel Valley', 2024, 0, 'Lee & Associates', 2022149, 160, 'leepro'),
  ('sgv-2024-0-colliers', 'San Gabriel Valley', 2024, 0, 'Colliers', 1754615, 51, 'leepro'),
  ('sgv-2024-0-cbre', 'San Gabriel Valley', 2024, 0, 'CBRE', 1610282, 34, 'leepro'),
  ('sgv-2024-0-cushman', 'San Gabriel Valley', 2024, 0, 'Cushman', 567322, 38, 'leepro'),
  ('sgv-2024-0-daum', 'San Gabriel Valley', 2024, 0, 'Daum', 324585, 23, 'leepro'),
  ('sgv-2024-0-newmark-frank', 'San Gabriel Valley', 2024, 0, 'Newmark Frank', 300584, 14, 'leepro'),
  ('sgv-2024-0-kidder', 'San Gabriel Valley', 2024, 0, 'Kidder Mathews', 118084, 4, 'leepro'),
  ('sgv-2025-0-lee', 'San Gabriel Valley', 2025, 0, 'Lee & Associates', 2014592, 169, 'leepro'),
  ('sgv-2025-0-cushman', 'San Gabriel Valley', 2025, 0, 'Cushman', 2011250, 35, 'leepro'),
  ('sgv-2025-0-colliers', 'San Gabriel Valley', 2025, 0, 'Colliers', 1532861, 36, 'leepro'),
  ('sgv-2025-0-cbre', 'San Gabriel Valley', 2025, 0, 'CBRE', 1424748, 31, 'leepro'),
  ('sgv-2025-0-jll', 'San Gabriel Valley', 2025, 0, 'JLL', 1252917, 12, 'leepro'),
  ('sgv-2025-0-daum', 'San Gabriel Valley', 2025, 0, 'Daum', 804759, 26, 'leepro'),
  ('sgv-2025-0-newmark-frank', 'San Gabriel Valley', 2025, 0, 'Newmark Frank', 580629, 12, 'leepro'),
  ('sgv-2025-0-kidder', 'San Gabriel Valley', 2025, 0, 'Kidder Mathews', 78764, 4, 'leepro'),
  ('sgv-2026-0-cbre', 'San Gabriel Valley', 2026, 0, 'CBRE', 1962764, 36, 'leepro'),
  ('sgv-2026-0-cushman', 'San Gabriel Valley', 2026, 0, 'Cushman', 1700279, 46, 'leepro'),
  ('sgv-2026-0-lee', 'San Gabriel Valley', 2026, 0, 'Lee & Associates', 1696496, 143, 'leepro'),
  ('sgv-2026-0-daum', 'San Gabriel Valley', 2026, 0, 'Daum', 864609, 20, 'leepro'),
  ('sgv-2026-0-jll', 'San Gabriel Valley', 2026, 0, 'JLL', 691194, 11, 'leepro'),
  ('sgv-2026-0-colliers', 'San Gabriel Valley', 2026, 0, 'Colliers', 669736, 32, 'leepro'),
  ('sgv-2026-0-newmark-frank', 'San Gabriel Valley', 2026, 0, 'Newmark Frank', 332762, 12, 'leepro'),
  ('sgv-2026-0-newmark', 'San Gabriel Valley', 2026, 0, 'Newmark', 95939, 2, 'leepro'),
  ('sgv-2026-0-kidder', 'San Gabriel Valley', 2026, 0, 'Kidder Mathews', 34240, 2, 'leepro')
on conflict (market, year, quarter, firm) do nothing;
