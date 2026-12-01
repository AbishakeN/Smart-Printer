-- ============================================================================
-- Cloudflare D1 (SQLite) Schema for Smart QR Printing & Document Management
-- ============================================================================

create table if not exists auth_users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  user_metadata text not null default '{}',
  created_at text not null default (datetime('now'))
);

create table if not exists shops (
  id text primary key,
  name text not null,
  logo_url text,
  qr_code_url text,
  public_slug text not null unique,
  welcome_message text not null default 'Scan, upload, preview & collect your prints effortlessly.',
  instructions text not null default '1. Choose a printing service  2. Upload or scan your document  3. Preview & submit for shop approval.',
  contact_phone text,
  contact_email text,
  address text,
  qr_enabled integer not null default 1,
  qr_version integer not null default 1,
  retention_days integer not null default 7,
  active integer not null default 1,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists shop_qr_codes (
  id text primary key,
  shop_id text not null references shops(id) on delete cascade,
  label text not null,
  branch_name text,
  printer_id text,
  token text not null unique,
  target_url text not null,
  enabled integer not null default 1,
  is_primary integer not null default 0,
  created_at text not null default (datetime('now'))
);

create table if not exists profiles (
  id text primary key references auth_users(id) on delete cascade,
  name text not null,
  email text not null unique,
  role text not null default 'customer' check (role in ('super_admin', 'admin', 'staff', 'customer')),
  shop_id text references shops(id) on delete set null,
  active integer not null default 1,
  can_print_approved integer not null default 1,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists printers (
  id text primary key,
  shop_id text not null references shops(id) on delete cascade,
  name text not null,
  model text not null,
  connection_type text not null check (connection_type in ('usb', 'network_ipp', 'local_agent', 'virtual_pdf')),
  system_printer_name text,
  capabilities text not null default '{"paperSizes":["A4","A5","LETTER"],"supportsColour":true,"supportsDuplex":false,"supportsBorderless":false,"supportedFormats":["pdf","jpg","png"],"maxDpi":600}',
  default_paper_size text not null default 'A4',
  status text not null default 'online' check (status in ('online', 'offline', 'busy', 'error')),
  is_default integer not null default 0,
  last_seen_at text,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists shop_services (
  id text primary key,
  shop_id text not null references shops(id) on delete cascade,
  service_name text not null,
  service_type text not null,
  description text not null default '',
  icon text not null default 'Printer',
  enabled integer not null default 1,
  sort_order integer not null default 0,
  configuration text not null default '{}',
  created_at text not null default (datetime('now')),
  unique(shop_id, service_type)
);

create table if not exists print_jobs (
  id text primary key,
  job_number text not null unique,
  shop_id text not null references shops(id) on delete cascade,
  customer_id text,
  customer_session_id text not null,
  customer_name text,
  customer_note text,
  status text not null default 'uploaded',
  service_type text not null,
  original_file_path text,
  processed_file_path text,
  file_name text not null default 'Untitled',
  file_type text not null default 'unknown',
  page_count integer not null default 1,
  sheet_count integer not null default 1,
  paper_size text not null default 'A4',
  orientation text not null default 'auto',
  colour_mode text not null default 'colour',
  copies integer not null default 1,
  print_settings text not null default '{}',
  layout_settings text not null default '{}',
  preview_path text,
  current_version integer not null default 1,
  admin_notes text,
  selected_printer_id text references printers(id) on delete set null,
  expires_at text,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists print_job_files (
  id text primary key,
  job_id text not null references print_jobs(id) on delete cascade,
  original_path text not null,
  processed_path text,
  file_type text not null,
  mime_type text not null,
  file_name text not null,
  file_size_bytes integer not null,
  page_count integer not null default 1,
  sequence_number integer not null default 1,
  side text not null default 'single' check (side in ('front', 'back', 'single')),
  edit_settings text not null default '{}',
  created_at text not null default (datetime('now'))
);

create table if not exists print_job_edits (
  id text primary key,
  job_id text not null references print_jobs(id) on delete cascade,
  edited_by text,
  edited_by_role text not null default 'customer',
  version integer not null,
  edit_settings text not null default '{}',
  preview_path text,
  notes text,
  created_at text not null default (datetime('now'))
);

create table if not exists print_approvals (
  id text primary key,
  job_id text not null references print_jobs(id) on delete cascade,
  admin_id text not null,
  approved_version integer not null,
  approved_settings text not null,
  approved_layout text not null default '{}',
  approved_preview_path text,
  approval_status text not null check (approval_status in ('approved', 'invalidated', 'rejected')),
  notes text,
  approved_at text not null default (datetime('now'))
);

create table if not exists print_job_history (
  id text primary key,
  job_id text not null references print_jobs(id) on delete cascade,
  previous_status text,
  new_status text not null,
  changed_by text,
  actor_role text not null default 'customer',
  notes text,
  metadata text,
  created_at text not null default (datetime('now'))
);

create table if not exists print_queue (
  id text primary key,
  job_id text not null references print_jobs(id) on delete cascade,
  printer_id text not null references printers(id) on delete restrict,
  approval_id text not null references print_approvals(id) on delete restrict,
  queue_status text not null default 'queued' check (queue_status in ('queued', 'dispatched', 'printing', 'completed', 'failed', 'cancelled')),
  initiated_by text not null,
  error_message text,
  created_at text not null default (datetime('now')),
  completed_at text
);

create table if not exists notifications (
  id text primary key,
  shop_id text not null references shops(id) on delete cascade,
  recipient_user_id text,
  recipient_session_id text,
  job_id text references print_jobs(id) on delete cascade,
  title text not null,
  message text not null,
  type text not null default 'info' check (type in ('info', 'success', 'warning', 'error')),
  read integer not null default 0,
  created_at text not null default (datetime('now'))
);

create table if not exists audit_logs (
  id text primary key,
  shop_id text references shops(id) on delete set null,
  actor_id text,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text,
  details text default '{}',
  ip_address text,
  created_at text not null default (datetime('now'))
);

create index if not exists idx_d1_print_jobs_shop_status on print_jobs(shop_id, status, created_at);
create index if not exists idx_d1_print_jobs_session on print_jobs(customer_session_id, created_at);
create index if not exists idx_d1_print_job_files_job on print_job_files(job_id, sequence_number);
create index if not exists idx_d1_print_approvals_job on print_approvals(job_id, approved_at);
create index if not exists idx_d1_print_queue_status on print_queue(printer_id, queue_status, created_at);
create index if not exists idx_d1_notifications_user on notifications(recipient_user_id, read, created_at);
create index if not exists idx_d1_audit_logs_shop on audit_logs(shop_id, created_at);

-- Enforce mandatory admin approval before inserting into print_queue
create trigger if not exists trg_d1_enforce_approved_print_queue
before insert on print_queue
for each row
begin
  select case
    when (select status from print_jobs where id = new.job_id) not in ('approved', 'queued_for_print')
    then raise(abort, 'Security violation: print job is not approved')
  end;
  select case
    when not exists (
      select 1 from print_approvals
      where id = new.approval_id
        and job_id = new.job_id
        and approval_status = 'approved'
        and approved_version = (select current_version from print_jobs where id = new.job_id)
    )
    then raise(abort, 'Security violation: no valid approval matching current version')
  end;
end;
