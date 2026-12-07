-- ============================================================================
-- Migration 005: Subscription Plans, User Subscriptions, Transactions & Cashfree Webhooks
-- ============================================================================

do $$ begin
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_updated_at'
  ) then
    execute $fn$
      create function public.set_updated_at()
      returns trigger language plpgsql as $t$
      begin
        new.updated_at = now();
        return new;
      end;
      $t$;
    $fn$;
  end if;
end $$;

-- 1. Subscription Plans Catalog (3 plans: Monthly ₹399, Yearly ₹3,999, Lifetime ₹9,999)
create table if not exists public.subscription_plans (
  id text primary key check (id in ('monthly', 'yearly', 'lifetime')),
  name text not null,
  description text not null,
  price_inr numeric(10, 2) not null check (price_inr > 0),
  currency text not null default 'INR',
  billing_period text not null check (billing_period in ('monthly', 'yearly', 'lifetime')),
  duration_months integer,
  duration_days integer,
  is_lifetime boolean not null default false,
  badge text,
  features jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Seed exact 3 plans idempotently
insert into public.subscription_plans (
  id, name, description, price_inr, currency, billing_period, duration_months, duration_days, is_lifetime, badge, features, active, sort_order
) values
  (
    'monthly',
    'Monthly Plan',
    'Full access to subscription-protected SmartPrint software features billed monthly.',
    399.00,
    'INR',
    'monthly',
    1,
    30,
    false,
    null,
    '[
      "Access to Pro Print Studio & saved presets",
      "Cloud document preset archive & priority pass",
      "Verified PDF invoice & GST-ready receipts",
      "Instant manual renewal anytime",
      "Software access only (physical print charges remain separate)"
    ]'::jsonb,
    true,
    1
  ),
  (
    'yearly',
    'Yearly Plan',
    'Full year of SmartPrint software features with 2+ months of savings compared to monthly.',
    3999.00,
    'INR',
    'yearly',
    12,
    365,
    false,
    'Best Value',
    '[
      "Full 12 months access to all Pro Print Studio features",
      "Save ₹789/year compared to Monthly billing",
      "Cloud document preset archive & priority pass",
      "Verified PDF invoice & payment history",
      "Software access only (physical print charges remain separate)"
    ]'::jsonb,
    true,
    2
  ),
  (
    'lifetime',
    'Lifetime Plan',
    'Pay once for permanent access to SmartPrint subscription-protected software features.',
    9999.00,
    'INR',
    'lifetime',
    null,
    null,
    true,
    'One-Time Payment',
    '[
      "Permanent lifetime access to software features",
      "No recurring renewal fees ever",
      "Cloud document preset archive & priority pass",
      "Verified PDF receipt & priority software updates",
      "Software access only — excludes physical printing, paper, ink & delivery"
    ]'::jsonb,
    true,
    3
  )
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  price_inr = excluded.price_inr,
  currency = excluded.currency,
  billing_period = excluded.billing_period,
  duration_months = excluded.duration_months,
  duration_days = excluded.duration_days,
  is_lifetime = excluded.is_lifetime,
  badge = excluded.badge,
  features = excluded.features,
  active = excluded.active,
  sort_order = excluded.sort_order,
  updated_at = now();

-- 2. User Subscriptions
create table if not exists public.user_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  shop_id uuid references public.shops(id) on delete set null,
  plan_id text not null references public.subscription_plans(id) on delete restrict,
  plan_name text not null,
  price numeric(10, 2) not null check (price >= 0),
  currency text not null default 'INR',
  billing_period text not null check (billing_period in ('monthly', 'yearly', 'lifetime')),
  status text not null default 'pending' check (status in ('pending', 'active', 'expired', 'cancelled', 'suspended')),
  start_date timestamptz,
  expiry_date timestamptz,
  is_lifetime boolean not null default false,
  cashfree_order_id text,
  cashfree_payment_id text,
  payment_status text not null default 'pending',
  webhook_status text not null default 'not_received',
  amount_paid numeric(10, 2) not null default 0,
  purchased_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Subscription Payment Transactions (Cashfree Orders & Receipts)
create table if not exists public.subscription_transactions (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid references public.user_subscriptions(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.subscription_plans(id) on delete restrict,
  plan_name text not null,
  action_type text not null default 'purchase' check (action_type in ('purchase', 'upgrade', 'renew')),
  amount numeric(10, 2) not null check (amount > 0),
  currency text not null default 'INR',
  cashfree_order_id text not null unique,
  cashfree_payment_id text,
  payment_session_id text,
  payment_status text not null default 'pending' check (payment_status in ('pending', 'success', 'failed', 'user_dropped', 'cancelled', 'refunded')),
  webhook_status text not null default 'not_received' check (webhook_status in ('not_received', 'processed', 'duplicate_ignored', 'invalid_signature', 'amount_mismatch')),
  payment_method text,
  gateway_message text,
  refund_status text,
  refund_amount numeric(10, 2),
  raw_gateway_payload jsonb default '{}'::jsonb,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Idempotent Webhook Event Ledger (duplicate webhook & replay protection)
create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'cashfree',
  event_key text not null unique,
  order_id text,
  event_type text not null,
  signature_valid boolean not null default false,
  processing_status text not null default 'received',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_user_subscriptions_user on public.user_subscriptions(user_id, created_at desc);
create index if not exists idx_user_subscriptions_status on public.user_subscriptions(status, expiry_date);
create index if not exists idx_user_subscriptions_order on public.user_subscriptions(cashfree_order_id);
create index if not exists idx_sub_tx_user on public.subscription_transactions(user_id, created_at desc);
create index if not exists idx_sub_tx_status on public.subscription_transactions(payment_status, created_at desc);
create index if not exists idx_sub_tx_cf_payment on public.subscription_transactions(cashfree_payment_id);
create index if not exists idx_webhook_events_order on public.webhook_events(order_id, created_at desc);

-- Updated-at triggers
drop trigger if exists trg_subscription_plans_updated_at on public.subscription_plans;
create trigger trg_subscription_plans_updated_at before update on public.subscription_plans
  for each row execute function public.set_updated_at();

drop trigger if exists trg_user_subscriptions_updated_at on public.user_subscriptions;
create trigger trg_user_subscriptions_updated_at before update on public.user_subscriptions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_subscription_transactions_updated_at on public.subscription_transactions;
create trigger trg_subscription_transactions_updated_at before update on public.subscription_transactions
  for each row execute function public.set_updated_at();

-- Enable RLS
alter table public.subscription_plans enable row level security;
alter table public.user_subscriptions enable row level security;
alter table public.subscription_transactions enable row level security;
alter table public.webhook_events enable row level security;

-- RLS Policies
drop policy if exists "Anyone can read active subscription plans" on public.subscription_plans;
create policy "Anyone can read active subscription plans"
  on public.subscription_plans for select
  using (active = true);

drop policy if exists "Super admin can manage subscription plans" on public.subscription_plans;
create policy "Super admin can manage subscription plans"
  on public.subscription_plans for all
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ));

drop policy if exists "Users can read own subscriptions" on public.user_subscriptions;
create policy "Users can read own subscriptions"
  on public.user_subscriptions for select
  using (user_id = auth.uid());

drop policy if exists "Admins can view and manage subscriptions" on public.user_subscriptions;
create policy "Admins can view and manage subscriptions"
  on public.user_subscriptions for all
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text in ('super_admin', 'admin')
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text in ('super_admin', 'admin')
  ));

drop policy if exists "Users can read own subscription transactions" on public.subscription_transactions;
create policy "Users can read own subscription transactions"
  on public.subscription_transactions for select
  using (user_id = auth.uid());

drop policy if exists "Admins can view and manage subscription transactions" on public.subscription_transactions;
create policy "Admins can view and manage subscription transactions"
  on public.subscription_transactions for all
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text in ('super_admin', 'admin')
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text in ('super_admin', 'admin')
  ));

drop policy if exists "Admins can read webhook events" on public.webhook_events;
create policy "Admins can read webhook events"
  on public.webhook_events for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text in ('super_admin', 'admin')
  ));

-- Schema & table grants
grant select on public.subscription_plans to anon;
grant select, insert, update, delete on public.subscription_plans, public.user_subscriptions, public.subscription_transactions, public.webhook_events to authenticated;
grant all privileges on public.subscription_plans, public.user_subscriptions, public.subscription_transactions, public.webhook_events to postgres, service_role;
