create schema if not exists parking;
create table if not exists parking.favorites (
  id uuid primary key default gen_random_uuid(),
  kakao_user_id text not null,
  lot_id text not null,
  name text,
  address text,
  dest_cell text not null,
  saved_at timestamptz not null default now(),
  unique (kakao_user_id, lot_id, dest_cell)
);
create index if not exists favorites_user_idx on parking.favorites (kakao_user_id);
alter table parking.favorites enable row level security;
revoke all on schema parking from anon, authenticated;
revoke all on all tables in schema parking from anon, authenticated;
grant usage on schema parking to service_role;
grant all on all tables in schema parking to service_role;
alter default privileges in schema parking grant all on tables to service_role;
