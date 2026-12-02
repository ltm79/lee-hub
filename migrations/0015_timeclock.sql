create table if not exists time_punches (
  id text primary key,
  user_id text not null,
  person_name text not null default '',
  kind text not null check (kind in ('start', 'lunch_out', 'lunch_in', 'end')),
  punched_at timestamptz not null default now(),
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists time_punches_user_time_idx on time_punches (user_id, punched_at);
