-- 001_init_cs_dashboard.sql
-- Event dates are calendar dates in America/Los_Angeles.
-- amount_usd is normalized to USD; original_amount/original_currency retain source values where available.

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  processor text not null,
  account_label text not null default 'default',
  external_id text not null,
  event_date date not null,
  occurred_at timestamptz not null,
  tx_type text not null default 'sale' check (tx_type in ('sale','rebill','other')),
  amount_usd numeric(14,2) not null,
  original_amount numeric(14,2),
  original_currency text default 'USD',
  status text not null default 'settled',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, account_label, external_id),
  check (event_date = (occurred_at at time zone 'America/Los_Angeles')::date)
);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  processor text not null,
  account_label text not null default 'default',
  external_id text not null,
  order_external_id text,
  event_date date not null,
  occurred_at timestamptz not null,
  amount_usd numeric(14,2) not null,
  original_amount numeric(14,2),
  original_currency text default 'USD',
  raw_reason text,
  normalized_reason text not null default 'Uncategorised',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, account_label, external_id),
  check (event_date = (occurred_at at time zone 'America/Los_Angeles')::date)
);

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  processor text not null,
  account_label text not null default 'default',
  external_id text not null,
  order_external_id text,
  event_date date not null,
  occurred_at timestamptz not null,
  amount_usd numeric(14,2) not null,
  original_amount numeric(14,2),
  original_currency text default 'USD',
  dispute_kind text not null default 'chargeback' check (dispute_kind in ('chargeback','inquiry','pre_dispute_alert')),
  reason_code text,
  raw_reason text,
  normalized_reason text not null default 'Uncategorised',
  status text not null default 'open' check (status in ('open','under_review','won','lost','closed')),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, account_label, external_id),
  check (event_date = (occurred_at at time zone 'America/Los_Angeles')::date)
);

create table public.support_metrics (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'commslayer',
  account_label text not null default 'default',
  event_date date not null,
  tickets_replied integer not null default 0,
  cs_responses_sent integer not null default 0,
  private_notes_sent integer not null default 0,
  ai_responses_sent integer not null default 0,
  frt_avg_seconds numeric(12,2),
  art_avg_seconds numeric(12,2),
  frt_sample_count integer not null default 0,
  art_sample_count integer not null default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, account_label, event_date)
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('checkoutchamp','loop','shopify')),
  account_label text not null default 'default',
  external_id text not null,
  event_date date not null,
  occurred_at timestamptz not null,
  event_type text not null check (event_type in ('new','renewed','cancelled','paused','reactivated','recycle_failed')),
  status text not null check (status in ('active','paused','cancelled','recycle_failed')),
  amount_usd numeric(14,2),
  raw_reason text,
  normalized_reason text not null default 'Uncategorised',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, account_label, external_id, event_type, event_date),
  check (event_date = (occurred_at at time zone 'America/Los_Angeles')::date)
);

create table public.subscription_daily_snapshots (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  account_label text not null default 'default',
  snapshot_date date not null,
  active_count integer not null default 0,
  new_count integer not null default 0,
  renewed_count integer not null default 0,
  cancelled_count integer not null default 0,
  paused_count integer not null default 0,
  recycle_failed_count integer not null default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, account_label, snapshot_date)
);

create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  account_label text not null default 'default',
  status text not null check (status in ('pending_credentials','running','success','partial','error')),
  last_synced_at timestamptz,
  records_upserted integer not null default 0,
  error_detail text,
  updated_at timestamptz default now(),
  unique (source, account_label)
);

create index transactions_event_date_idx on public.transactions using btree (event_date);
create index transactions_processor_event_date_idx on public.transactions using btree (processor, event_date);
create index transactions_source_event_date_idx on public.transactions using btree (source, event_date);

create index refunds_event_date_idx on public.refunds using btree (event_date);
create index refunds_processor_event_date_idx on public.refunds using btree (processor, event_date);
create index refunds_source_event_date_idx on public.refunds using btree (source, event_date);
create index refunds_normalized_reason_idx on public.refunds using btree (normalized_reason);

create index disputes_event_date_idx on public.disputes using btree (event_date);
create index disputes_processor_event_date_idx on public.disputes using btree (processor, event_date);
create index disputes_source_event_date_idx on public.disputes using btree (source, event_date);
create index disputes_normalized_reason_idx on public.disputes using btree (normalized_reason);
create index disputes_dispute_kind_event_date_idx on public.disputes using btree (dispute_kind, event_date);

create index support_metrics_event_date_idx on public.support_metrics using btree (event_date);

create index subscriptions_event_date_idx on public.subscriptions using btree (event_date);
create index subscriptions_source_event_date_idx on public.subscriptions using btree (source, event_date);
create index subscriptions_normalized_reason_idx on public.subscriptions using btree (normalized_reason);

create index subscription_daily_snapshots_date_idx on public.subscription_daily_snapshots using btree (snapshot_date);

create schema if not exists cs_private;
revoke all on schema cs_private from public, anon, authenticated;

create function cs_private.set_updated_at() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke all on function cs_private.set_updated_at() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['transactions','refunds','disputes','support_metrics','subscriptions','subscription_daily_snapshots','sync_runs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function cs_private.set_updated_at()', t);
    execute format('comment on table public.%I is %L', t, 'CS metrics dashboard; server-side access only. Event and snapshot dates use America/Los_Angeles; amount_usd is in USD.');
  end loop;
end;
$$;

comment on column public.support_metrics.cs_responses_sent is 'Public messages only, excluding private notes.';
comment on column public.support_metrics.frt_avg_seconds is 'Mean first response time in seconds.';
comment on column public.support_metrics.art_avg_seconds is 'Mean average response time in seconds.';

insert into public.sync_runs (source, account_label, status)
values
 ('shopify_orders','default','pending_credentials'),
 ('shopify_payments_disputes','default','pending_credentials'),
 ('paypal','default','pending_credentials'),
 ('convesio','default','pending_credentials'),
 ('commslayer','default','pending_credentials'),
 ('checkoutchamp','default','pending_credentials'),
 ('loop','default','pending_credentials')
on conflict (source, account_label) do nothing;
