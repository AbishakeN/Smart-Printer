-- ============================================================================
-- Cloudflare D1 (SQLite) Migration 002: Subscriptions & Cashfree Payments
-- ============================================================================

create table if not exists subscription_plans (
  id text primary key,
  name text not null,
  description text not null,
  price_inr real not null,
  currency text not null default 'INR',
  billing_period text not null check (billing_period in ('monthly', 'yearly', 'lifetime')),
  duration_months integer,
  duration_days integer,
  is_lifetime integer not null default 0,
  badge text,
  features text not null default '[]',
  active integer not null default 1,
  sort_order integer not null default 0,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists user_subscriptions (
  id text primary key,
  user_id text not null references auth_users(id) on delete cascade,
  shop_id text references shops(id) on delete set null,
  plan_id text not null references subscription_plans(id) on delete restrict,
  plan_name text not null,
  price real not null,
  currency text not null default 'INR',
  billing_period text not null check (billing_period in ('monthly', 'yearly', 'lifetime')),
  status text not null default 'pending' check (status in ('pending', 'active', 'expired', 'cancelled', 'suspended')),
  start_date text,
  expiry_date text,
  is_lifetime integer not null default 0,
  cashfree_order_id text,
  cashfree_payment_id text,
  payment_status text not null default 'pending',
  webhook_status text not null default 'not_received',
  amount_paid real not null default 0,
  purchased_at text not null default (datetime('now')),
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists subscription_transactions (
  id text primary key,
  subscription_id text references user_subscriptions(id) on delete set null,
  user_id text not null references auth_users(id) on delete cascade,
  plan_id text not null references subscription_plans(id) on delete restrict,
  plan_name text not null,
  action_type text not null default 'purchase' check (action_type in ('purchase', 'upgrade', 'renew')),
  amount real not null,
  currency text not null default 'INR',
  cashfree_order_id text not null unique,
  cashfree_payment_id text,
  payment_session_id text,
  payment_status text not null default 'pending',
  webhook_status text not null default 'not_received',
  payment_method text,
  gateway_message text,
  refund_status text,
  refund_amount real,
  raw_gateway_payload text default '{}',
  verified_at text,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists webhook_events (
  id text primary key,
  provider text not null default 'cashfree',
  event_key text not null unique,
  order_id text,
  event_type text not null,
  signature_valid integer not null default 0,
  processing_status text not null default 'received',
  payload text not null default '{}',
  created_at text not null default (datetime('now'))
);

create index if not exists idx_d1_user_subscriptions_user on user_subscriptions(user_id, created_at);
create index if not exists idx_d1_user_subscriptions_status on user_subscriptions(status, expiry_date);
create index if not exists idx_d1_sub_tx_user on subscription_transactions(user_id, created_at);
create index if not exists idx_d1_sub_tx_order on subscription_transactions(cashfree_order_id);
create index if not exists idx_d1_webhook_order on webhook_events(order_id, created_at);
