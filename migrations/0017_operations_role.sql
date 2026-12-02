alter table members drop constraint if exists members_role_check;
alter table members add constraint members_role_check check (role in ('admin', 'staff', 'agent', 'assistant', 'operations'));

update members
set role = 'operations', operations = true
where role = 'staff' and operations = true;

create table if not exists office_ips (
  id text primary key,
  office text not null,
  label text not null,
  address text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists office_ips_office_address_idx on office_ips (office, address);

create table if not exists clock_ip_notices (
  user_id text not null,
  day text not null,
  primary key (user_id, day)
);
