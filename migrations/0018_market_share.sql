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
