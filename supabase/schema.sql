-- GCU Esports trading card signatures: kept apart from the Tally app's own tables.
create schema if not exists gcu_signatures;
revoke all on schema gcu_signatures from public;
revoke all on schema gcu_signatures from anon, authenticated;

create table if not exists gcu_signatures.submissions (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (char_length(first_name) between 1 and 40),
  last_name text not null check (char_length(last_name) between 1 and 40),
  gamertag text not null check (char_length(gamertag) between 1 and 32),
  team text not null,
  png bytea not null,
  png_width int not null,
  png_height int not null,
  created_at timestamptz not null default now()
);
create index if not exists submissions_created_idx on gcu_signatures.submissions (created_at desc);

create table if not exists gcu_signatures.settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table gcu_signatures.submissions enable row level security;
alter table gcu_signatures.settings enable row level security;
revoke all on all tables in schema gcu_signatures from public, anon, authenticated;

-- Team lists behind the staff page's "still to sign" view. Started from the players in the card checklist, Dec 15 2026.
create table if not exists gcu_signatures.roster (
  id uuid primary key default gen_random_uuid(),
  team text not null,
  first_name text not null default '',
  last_name text not null default '',
  gamertag text not null default '',
  signed_elsewhere boolean not null default false,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table gcu_signatures.roster enable row level security;
revoke all on gcu_signatures.roster from public, anon, authenticated;
