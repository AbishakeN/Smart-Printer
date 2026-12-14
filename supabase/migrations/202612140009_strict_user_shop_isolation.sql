-- ============================================================================
-- Migration 009: Strict User & Shop Isolation for Subscriptions & Retention
-- ============================================================================

-- Subscriptions: Only the owning user can read their own subscription rows; only super_admin can inspect/manage all users.
drop policy if exists "Admins can view and manage subscriptions" on public.user_subscriptions;
create policy "Super admins can view and manage all subscriptions"
  on public.user_subscriptions for all
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ));

-- Subscription transactions: Only the owning user or super_admin.
drop policy if exists "Admins can view and manage subscription transactions" on public.subscription_transactions;
create policy "Super admins can view and manage all subscription transactions"
  on public.subscription_transactions for all
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ));

-- Webhook events: Super Admin only.
drop policy if exists "Admins can read webhook events" on public.webhook_events;
create policy "Super admins can read webhook events"
  on public.webhook_events for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active = true and p.role::text = 'super_admin'
  ));
