-- ============================================================================
-- Migration 002: Row Level Security (RLS) Policies (Idempotent)
-- ============================================================================

alter table public.shops enable row level security;
alter table public.shop_qr_codes enable row level security;
alter table public.profiles enable row level security;
alter table public.printers enable row level security;
alter table public.shop_services enable row level security;
alter table public.print_jobs enable row level security;
alter table public.print_job_files enable row level security;
alter table public.print_job_edits enable row level security;
alter table public.print_approvals enable row level security;
alter table public.print_job_history enable row level security;
alter table public.print_queue enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- Helper functions for RLS
create or replace function public.current_user_role()
returns user_role language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active = true;
$$;

create or replace function public.current_user_shop_id()
returns uuid language sql stable security definer set search_path = public as $$
  select shop_id from public.profiles where id = auth.uid() and active = true;
$$;

create or replace function public.is_shop_operator(target_shop_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and active = true
      and role in ('super_admin', 'admin', 'staff')
      and (role = 'super_admin' or shop_id = target_shop_id)
  );
$$;

create or replace function public.is_shop_admin(target_shop_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and active = true
      and role in ('super_admin', 'admin')
      and (role = 'super_admin' or shop_id = target_shop_id)
  );
$$;

-- SHOPS
drop policy if exists "Public can read active shops" on public.shops;
create policy "Public can read active shops"
  on public.shops for select
  using (active = true);

drop policy if exists "Super admin can manage shops" on public.shops;
create policy "Super admin can manage shops"
  on public.shops for all
  using (public.current_user_role() = 'super_admin')
  with check (public.current_user_role() = 'super_admin');

-- SHOP QR CODES
drop policy if exists "Public can verify enabled QR tokens" on public.shop_qr_codes;
create policy "Public can verify enabled QR tokens"
  on public.shop_qr_codes for select
  using (enabled = true);

drop policy if exists "Shop admins can manage QR codes" on public.shop_qr_codes;
create policy "Shop admins can manage QR codes"
  on public.shop_qr_codes for all
  using (public.is_shop_admin(shop_id))
  with check (public.is_shop_admin(shop_id));

-- PROFILES
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles for select
  using (id = auth.uid());

drop policy if exists "Super admins can view and manage profiles" on public.profiles;
create policy "Super admins can view and manage profiles"
  on public.profiles for all
  using (public.current_user_role() = 'super_admin')
  with check (public.current_user_role() = 'super_admin');

-- SHOP SERVICES
drop policy if exists "Public can read enabled shop services" on public.shop_services;
create policy "Public can read enabled shop services"
  on public.shop_services for select
  using (enabled = true);

drop policy if exists "Shop operators can read all shop services" on public.shop_services;
create policy "Shop operators can read all shop services"
  on public.shop_services for select
  using (public.is_shop_operator(shop_id));

drop policy if exists "Super admin and admin can manage services" on public.shop_services;
create policy "Super admin and admin can manage services"
  on public.shop_services for all
  using (public.is_shop_admin(shop_id))
  with check (public.is_shop_admin(shop_id));

-- PRINTERS
drop policy if exists "Shop operators can view printers" on public.printers;
create policy "Shop operators can view printers"
  on public.printers for select
  using (public.is_shop_operator(shop_id));

drop policy if exists "Super admin and admin can manage printers" on public.printers;
create policy "Super admin and admin can manage printers"
  on public.printers for all
  using (public.is_shop_admin(shop_id))
  with check (public.is_shop_admin(shop_id));

-- PRINT JOBS
drop policy if exists "Authenticated customers can read own jobs" on public.print_jobs;
create policy "Authenticated customers can read own jobs"
  on public.print_jobs for select
  using (customer_id = auth.uid());

drop policy if exists "Shop operators can read shop jobs" on public.print_jobs;
create policy "Shop operators can read shop jobs"
  on public.print_jobs for select
  using (public.is_shop_operator(shop_id));

drop policy if exists "Shop admins can update shop jobs" on public.print_jobs;
create policy "Shop admins can update shop jobs"
  on public.print_jobs for update
  using (public.is_shop_admin(shop_id))
  with check (public.is_shop_admin(shop_id));

-- PRINT JOB FILES
drop policy if exists "Authenticated customers can read own job files" on public.print_job_files;
create policy "Authenticated customers can read own job files"
  on public.print_job_files for select
  using (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and j.customer_id = auth.uid()
  ));

drop policy if exists "Shop operators can read shop job files" on public.print_job_files;
create policy "Shop operators can read shop job files"
  on public.print_job_files for select
  using (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and public.is_shop_operator(j.shop_id)
  ));

-- PRINT JOB EDITS
drop policy if exists "Shop operators can read job edits" on public.print_job_edits;
create policy "Shop operators can read job edits"
  on public.print_job_edits for select
  using (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and public.is_shop_operator(j.shop_id)
  ));

-- PRINT APPROVALS (Strict: Only admins/super_admins can insert/update)
drop policy if exists "Shop operators can read approvals" on public.print_approvals;
create policy "Shop operators can read approvals"
  on public.print_approvals for select
  using (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and public.is_shop_operator(j.shop_id)
  ));

drop policy if exists "Only shop admins can create approvals" on public.print_approvals;
create policy "Only shop admins can create approvals"
  on public.print_approvals for insert
  with check (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and public.is_shop_admin(j.shop_id)
  ));

-- PRINT JOB HISTORY
drop policy if exists "Shop operators can read history" on public.print_job_history;
create policy "Shop operators can read history"
  on public.print_job_history for select
  using (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and public.is_shop_operator(j.shop_id)
  ));

-- PRINT QUEUE
drop policy if exists "Shop operators can view print queue" on public.print_queue;
create policy "Shop operators can view print queue"
  on public.print_queue for select
  using (exists (
    select 1 from public.print_jobs j
    where j.id = job_id and public.is_shop_operator(j.shop_id)
  ));

-- NOTIFICATIONS
drop policy if exists "Users read own notifications" on public.notifications;
create policy "Users read own notifications"
  on public.notifications for select
  using (recipient_user_id = auth.uid());

drop policy if exists "Users update own notifications" on public.notifications;
create policy "Users update own notifications"
  on public.notifications for update
  using (recipient_user_id = auth.uid())
  with check (recipient_user_id = auth.uid());

-- AUDIT LOGS
drop policy if exists "Shop admins can view audit logs" on public.audit_logs;
create policy "Shop admins can view audit logs"
  on public.audit_logs for select
  using (public.is_shop_admin(shop_id));

-- Explicit schema & table grants for Supabase roles
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all privileges on all tables in schema public to postgres, service_role;
grant all privileges on all sequences in schema public to postgres, service_role;
grant all privileges on all routines in schema public to postgres, service_role;
grant select on public.shops, public.shop_qr_codes, public.shop_services to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
