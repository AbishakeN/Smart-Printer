-- ============================================================================
-- Cloudflare D1 (SQLite) Migration 003: 30-Day Retention & WhatsApp Notifications
-- ============================================================================

alter table profiles add column whatsapp_number text;
alter table profiles add column whatsapp_opt_in integer not null default 0;
alter table profiles add column whatsapp_opt_in_at text;

create table if not exists retained_documents (
  id text primary key,
  file_id text unique references print_job_files(id) on delete set null,
  job_id text references print_jobs(id) on delete set null,
  shop_id text not null references shops(id) on delete cascade,
  user_id text,
  customer_session_id text not null,
  user_display_name text,
  original_filename text not null,
  file_type text not null,
  mime_type text not null,
  file_size_bytes integer not null default 0,
  page_count integer not null default 1,
  original_storage_path text,
  processed_storage_path text,
  uploaded_at text not null default (datetime('now')),
  expires_at text not null,
  document_status text not null default 'active' check (document_status in ('active', 'expired', 'deleted', 'deletion_failed')),
  deletion_attempts integer not null default 0,
  last_deletion_error text,
  next_retry_at text,
  deleted_at text,
  reprint_count integer not null default 0,
  last_reprinted_at text,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists document_deletion_logs (
  id text primary key,
  retained_document_id text not null references retained_documents(id) on delete cascade,
  original_filename text not null,
  deleted_paths text not null default '[]',
  status text not null check (status in ('deleted', 'failed', 'skipped')),
  attempt_number integer not null default 1,
  error_message text,
  triggered_by text not null default 'scheduler',
  created_at text not null default (datetime('now'))
);

create table if not exists whatsapp_notifications (
  id text primary key,
  retained_document_id text references retained_documents(id) on delete set null,
  job_id text references print_jobs(id) on delete set null,
  shop_id text references shops(id) on delete set null,
  user_id text,
  customer_session_id text,
  recipient_name text not null,
  whatsapp_number text not null,
  template_name text not null,
  idempotency_key text not null unique,
  meta_message_id text,
  delivery_status text not null default 'pending' check (delivery_status in ('pending', 'sent', 'delivered', 'read', 'failed')),
  retry_count integer not null default 0,
  max_retries integer not null default 3,
  next_retry_at text,
  error_code text,
  error_message text,
  template_variables text not null default '{}',
  rendered_preview text not null default '',
  sent_at text,
  delivered_at text,
  read_at text,
  failed_at text,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create index if not exists idx_d1_retained_docs_user on retained_documents(user_id, uploaded_at);
create index if not exists idx_d1_retained_docs_expiry on retained_documents(document_status, expires_at, next_retry_at);
create index if not exists idx_d1_wa_notif_meta on whatsapp_notifications(meta_message_id);
create index if not exists idx_d1_wa_notif_status on whatsapp_notifications(shop_id, delivery_status, created_at);
