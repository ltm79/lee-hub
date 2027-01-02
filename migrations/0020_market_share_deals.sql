create table if not exists market_share_deals (
  id text primary key,
  market text not null,
  year integer not null,
  quarter integer not null default 0 check (quarter between 0 and 4),
  address text not null default '',
  square_feet double precision not null check (square_feet >= 0),
  listing_firm text not null default '',
  procuring_firm text not null default ''
);

create index if not exists market_share_deals_period_idx
  on market_share_deals (market, year, quarter);
