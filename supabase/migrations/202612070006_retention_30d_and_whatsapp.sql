-- ============================================================================
-- Migration 006: 30-Day Document Retention, Deletion Logs & WhatsApp Notifications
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

-- 1. Optional WhatsApp opt-in columns & nullable original_path after deletion
alter table public.profiles
  add column if not exists whatsapp_number text,
  add column if not exists whatsapp_opt_in boolean not null default false,
  add column if not exists whatsapp_opt_in_at timestamptz;

alter table public.print_job_files
  alter column original_path drop not null;

-- 2. Retained Documents Ledger (exact 30-day countdown from upload)
create table if not exists public.retained_documents (
  id uuid primary key default gen_random_uuid(),
  file_id uuid unique references public.print_job_files(id) on delete set null,
  job_id uuid references public.print_jobs(id) on delete set null,
  shop_id uuid not null references public.shops(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  customer_session_id text not null,
  user_display_name text,
  original_filename text not null,
  file_type text not null,
  mime_type text not null,
  file_size_bytes bigint not null default 0,
  page_count integer not null default 1,
  original_storage_path text,
  processed_storage_path text,
  uploaded_at timestamptz not null default now(),
  expires_at timestamptz not null,
  document_status text not null default 'active'
    check (document_status in ('active', 'expired', 'deleted', 'deletion_failed')),
  deletion_attempts integer not null default 0,
  last_deletion_error text,
  next_retry_at timestamptz,
  deleted_at timestamptz,
  reprint_count integer not null default 0,
  last_reprinted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Document Deletion Logs (audit & retry history preserved after storage purge)
create table if not exists public.document_deletion_logs (
  id uuid primary key default gen_random_uuid(),
  retained_document_id uuid not null references public.retained_documents(id) on delete cascade,
  original_filename text not null,
  deleted_paths jsonb not null default '[]'::jsonb,
  status text not null check (status in ('deleted', 'failed', 'skipped')),
  attempt_number integer not null default 1,
  error_message text,
  triggered_by text not null default 'scheduler',
  created_at timestamptz not null default now()
);

-- 4. WhatsApp Business Cloud API Notification Delivery Log
create table if not exists public.whatsapp_notifications (
  id uuid primary key default gen_random_uuid(),
  retained_document_id uuid references public.retained_documents(id) on delete set null,
  job_id uuid references public.print_jobs(id) on delete set null,
  shop_id uuid references public.shops(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  customer_session_id text,
  recipient_name text not null,
  whatsapp_number text not null,
  template_name text not null,
  idempotency_key text not null unique,
  meta_message_id text,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sent', 'delivered', 'read', 'failed')),
  retry_count integer not null default 0,
  max_retries integer not null default 3,
  next_retry_at timestamptz,
  error_code text,
  error_message text,
  template_variables jsonb not null default '{}'::jsonb,
  rendered_preview text not null default '',
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_retained_docs_user on public.retained_documents(user_id, uploaded_at desc);
create index if not exists idx_retained_docs_session on public.retained_documents(customer_session_id, uploaded_at desc);
create index if not exists idx_retained_docs_shop_status on public.retained_documents(shop_id, document_status, expires_at);
create index if not exists idx_retained_docs_expiry on public.retained_documents(document_status, expires_at, next_retry_at);
create index if not exists idx_doc_del_logs_doc on public.document_deletion_logs(retained_document_id, created_at desc);
create index if not exists idx_wa_notif_meta_id on public.whatsapp_notifications(meta_message_id);
create index if not exists idx_wa_notif_shop_status on public.whatsapp_notifications(shop_id, delivery_status, created_at desc);
create index if not exists idx_wa_notif_retry on public.whatsapp_notifications(delivery_status, retry_count, next_retry_at);

-- Updated-at triggers
drop trigger if exists trg_retained_documents_updated_at on public.retained_documents;
create trigger trg_retained_documents_updated_at before update on public.retained_documents
  for each row execute function public.set_updated_at();

drop trigger if exists trg_whatsapp_notifications_updated_at on public.whatsapp_notifications;
create trigger trg_whatsapp_notifications_updated_at before update on public.whatsapp_notifications
  for each row execute function public.set_updated_at();

-- Enable RLS
alter table public.retained_documents enable row level security;
alter table public.document_deletion_logs enable row level security;
alter table public.whatsapp_notifications enable row level security;

-- RLS Policies
drop policy if exists "Users can read own retained documents" on public.retained_documents;
create policy "Users can read own retained documents"
  on public.retained_documents for select
  using (user_id = auth.uid());

drop policy if exists "Shop operators can read retained documents" on public.retained_documents;
create policy "Shop operators can read retained documents"
  on public.retained_documents for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.active = true
      and p.role::text in ('super_admin', 'admin', 'staff')
      and (p.role::text = 'super_admin' or p.shop_id = public.retained_documents.shop_id)
  ));

drop policy if exists "Admins can read deletion logs" on public.document_deletion_logs;
create policy "Admins can read deletion logs"
  on public.document_deletion_logs for select
  using (exists (
    select 1 from public.retained_documents d
    join public.profiles p on p.id = auth.uid()
    where d.id = public.document_deletion_logs.retained_document_id
      and p.active = true
      and p.role::text in ('super_admin', 'admin')
      and (p.role::text = 'super_admin' or p.shop_id = d.shop_id)
  ));

drop policy if exists "Users can read own whatsapp notifications" on public.whatsapp_notifications;
create policy "Users can read own whatsapp notifications"
  on public.whatsapp_notifications for select
  using (user_id = auth.uid());

drop policy if exists "Shop admins can read whatsapp notifications" on public.whatsapp_notifications;
create policy "Shop admins can read whatsapp notifications"
  on public.whatsapp_notifications for select
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.active = true
      and p.role::text in ('super_admin', 'admin')
      and (
        p.role::text = 'super_admin'
        or (public.whatsapp_notifications.shop_id is not null and p.shop_id = public.whatsapp_notifications.shop_id)
      )
  ));

-- Update retention RPC so 30-day retained files are handled cleanly via retained_documents + legacy print_jobs
grant select, insert, update, delete on public.retained_documents, public.document_deletion_logs, public.whatsapp_notifications to authenticated;
grant all privileges on public.retained_documents, public.document_deletion_logs, public.whatsapp_notifications to postgres, service_role;
