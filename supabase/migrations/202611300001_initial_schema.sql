-- ============================================================================
-- Migration 001: Initial Schema for Smart QR Printing & Document Management
-- ============================================================================

create extension if not exists "pgcrypto";

-- Enum types
do $$ begin
  create type user_role as enum ('super_admin', 'admin', 'staff', 'customer');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type job_status as enum (
    'uploaded',
    'processing',
    'pending_review',
    'admin_reviewing',
    'changes_requested',
    'approved',
    'rejected',
    'queued_for_print',
    'printing',
    'printed',
    'completed',
    'failed',
    'cancelled'
  );
exception when duplicate_object then null;
end $$;

-- 1. Shops
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  logo_url text,
  qr_code_url text,
  public_slug text not null unique,
  welcome_message text not null default 'Scan, upload, preview & collect your prints effortlessly.',
  instructions text not null default '1. Choose a printing service  2. Upload or scan your document  3. Preview & submit for shop approval.',
  contact_phone text,
  contact_email text,
  address text,
  qr_enabled boolean not null default true,
  qr_version integer not null default 1,
  retention_days integer not null default 7 check (retention_days between 1 and 90),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Shop QR Codes (primary shop QR + optional branch/printer QRs)
create table if not exists public.shop_qr_codes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  label text not null,
  branch_name text,
  printer_id uuid,
  token text not null unique,
  target_url text not null,
  enabled boolean not null default true,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

-- 3. Profiles (linked to auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text not null unique,
  role user_role not null default 'customer',
  shop_id uuid references public.shops(id) on delete set null,
  active boolean not null default true,
  can_print_approved boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Printers
create table if not exists public.printers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  model text not null,
  connection_type text not null check (connection_type in ('usb', 'network_ipp', 'local_agent', 'virtual_pdf')),
  system_printer_name text,
  capabilities jsonb not null default '{
    "paperSizes": ["A4", "A5", "LETTER"],
    "supportsColour": true,
    "supportsDuplex": false,
    "supportsBorderless": false,
    "supportedFormats": ["pdf", "jpg", "png"],
    "maxDpi": 600
  }'::jsonb,
  default_paper_size text not null default 'A4',
  status text not null default 'online' check (status in ('online', 'offline', 'busy', 'error')),
  is_default boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$ begin
  alter table public.shop_qr_codes
    add constraint shop_qr_codes_printer_fk
    foreign key (printer_id) references public.printers(id) on delete set null;
exception when duplicate_object then null;
end $$;

-- 5. Shop Services
create table if not exists public.shop_services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  service_name text not null,
  service_type text not null,
  description text not null default '',
  icon text not null default 'Printer',
  enabled boolean not null default true,
  sort_order integer not null default 0,
  configuration jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(shop_id, service_type)
);

-- 6. Print Jobs
create table if not exists public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  job_number text not null unique,
  shop_id uuid not null references public.shops(id) on delete cascade,
  customer_id uuid references auth.users(id) on delete set null,
  customer_session_id text not null,
  customer_name text,
  customer_note text,
  status job_status not null default 'uploaded',
  service_type text not null,
  original_file_path text,
  processed_file_path text,
  file_name text not null default 'Untitled',
  file_type text not null default 'unknown',
  page_count integer not null default 1 check (page_count >= 1),
  sheet_count integer not null default 1 check (sheet_count >= 1),
  paper_size text not null default 'A4',
  orientation text not null default 'auto',
  colour_mode text not null default 'colour',
  copies integer not null default 1 check (copies between 1 and 500),
  print_settings jsonb not null default '{}'::jsonb,
  layout_settings jsonb not null default '{}'::jsonb,
  preview_path text,
  current_version integer not null default 1,
  admin_notes text,
  selected_printer_id uuid references public.printers(id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7. Print Job Files (supports multiple files & front/back ID sides per job)
create table if not exists public.print_job_files (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.print_jobs(id) on delete cascade,
  original_path text not null,
  processed_path text,
  file_type text not null,
  mime_type text not null,
  file_name text not null,
  file_size_bytes bigint not null check (file_size_bytes > 0),
  page_count integer not null default 1 check (page_count >= 1),
  sequence_number integer not null default 1,
  side text not null default 'single' check (side in ('front', 'back', 'single')),
  edit_settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 8. Print Job Edits
create table if not exists public.print_job_edits (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.print_jobs(id) on delete cascade,
  edited_by uuid references auth.users(id) on delete set null,
  edited_by_role user_role not null default 'customer',
  version integer not null,
  edit_settings jsonb not null default '{}'::jsonb,
  preview_path text,
  notes text,
  created_at timestamptz not null default now()
);

-- 9. Print Approvals (Mandatory printing permission ledger)
create table if not exists public.print_approvals (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.print_jobs(id) on delete cascade,
  admin_id uuid not null references auth.users(id) on delete restrict,
  approved_version integer not null,
  approved_settings jsonb not null,
  approved_layout jsonb not null default '{}'::jsonb,
  approved_preview_path text,
  approval_status text not null check (approval_status in ('approved', 'invalidated', 'rejected')),
  notes text,
  approved_at timestamptz not null default now()
);

-- 10. Print Job History
create table if not exists public.print_job_history (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.print_jobs(id) on delete cascade,
  previous_status job_status,
  new_status job_status not null,
  changed_by uuid references auth.users(id) on delete set null,
  actor_role user_role not null default 'customer',
  notes text,
  metadata jsonb,
  created_at timestamptz not null default now()
);

-- 11. Print Queue (DB constraint: only approved/queued/printing/completed jobs can enter)
create table if not exists public.print_queue (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.print_jobs(id) on delete cascade,
  printer_id uuid not null references public.printers(id) on delete restrict,
  approval_id uuid not null references public.print_approvals(id) on delete restrict,
  queue_status text not null default 'queued' check (queue_status in ('queued', 'dispatched', 'printing', 'completed', 'failed', 'cancelled')),
  initiated_by uuid not null references auth.users(id) on delete restrict,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- 12. Notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  recipient_user_id uuid references auth.users(id) on delete cascade,
  recipient_session_id text,
  job_id uuid references public.print_jobs(id) on delete cascade,
  title text not null,
  message text not null,
  type text not null default 'info' check (type in ('info', 'success', 'warning', 'error')),
  read boolean not null default false,
  created_at timestamptz not null default now()
);

-- 13. Audit Logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text,
  details jsonb default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_print_jobs_shop_status on public.print_jobs(shop_id, status, created_at desc);
create index if not exists idx_print_jobs_session on public.print_jobs(customer_session_id, created_at desc);
create index if not exists idx_print_jobs_expires on public.print_jobs(expires_at) where expires_at is not null;
create index if not exists idx_print_job_files_job on public.print_job_files(job_id, sequence_number);
create index if not exists idx_print_approvals_job on public.print_approvals(job_id, approved_at desc);
create index if not exists idx_print_job_history_job on public.print_job_history(job_id, created_at asc);
create index if not exists idx_print_queue_status on public.print_queue(printer_id, queue_status, created_at asc);
create index if not exists idx_notifications_user on public.notifications(recipient_user_id, read, created_at desc);
create index if not exists idx_notifications_session on public.notifications(recipient_session_id, created_at desc);
create index if not exists idx_audit_logs_shop on public.audit_logs(shop_id, created_at desc);

-- Updated_at trigger
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_shops_updated_at on public.shops;
create trigger trg_shops_updated_at before update on public.shops
  for each row execute function public.set_updated_at();

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_printers_updated_at on public.printers;
create trigger trg_printers_updated_at before update on public.printers
  for each row execute function public.set_updated_at();

drop trigger if exists trg_print_jobs_updated_at on public.print_jobs;
create trigger trg_print_jobs_updated_at before update on public.print_jobs
  for each row execute function public.set_updated_at();

-- Database-level safety check: prevent queuing any print_queue row without an active 'approved' print_approvals record matching job version
create or replace function public.enforce_approved_print_queue()
returns trigger language plpgsql as $$
declare
  v_job_version integer;
  v_job_status job_status;
  v_approval_valid boolean;
begin
  select current_version, status into v_job_version, v_job_status
  from public.print_jobs where id = new.job_id;

  if v_job_status not in ('approved', 'queued_for_print') then
    raise exception 'Security violation: print job % is in status %, not approved', new.job_id, v_job_status;
  end if;

  select exists (
    select 1 from public.print_approvals
    where id = new.approval_id
      and job_id = new.job_id
      and approval_status = 'approved'
      and approved_version = v_job_version
  ) into v_approval_valid;

  if not v_approval_valid then
    raise exception 'Security violation: no valid approval matching current version for job %', new.job_id;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_approved_print_queue on public.print_queue;
create trigger trg_enforce_approved_print_queue
  before insert on public.print_queue
  for each row execute function public.enforce_approved_print_queue();

-- Enable Supabase Realtime on key live tables
do $$ begin
  alter publication supabase_realtime add table public.print_jobs;
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.print_queue;
exception when duplicate_object then null;
end $$;
