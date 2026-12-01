-- ============================================================================
-- Migration 003: Private Storage Bucket & Retention Cleanup Policies
-- ============================================================================

-- Create private bucket for uploaded documents, processed files, and previews
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'print-documents',
  'print-documents',
  false,
  52428800, -- 50MB
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain',
    'application/rtf',
    'application/vnd.oasis.opendocument.text',
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/tiff',
    'image/heic',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- Storage RLS: NEVER allow anonymous/public direct object access.
-- Only shop operators for that shop folder or the authenticated owner may read via signed URLs/API.
drop policy if exists "Shop operators can read print documents" on storage.objects;
create policy "Shop operators can read print documents"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'print-documents'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.active = true
        and p.role in ('super_admin', 'admin', 'staff')
        and (p.role = 'super_admin' or (storage.foldername(name))[1] = p.shop_id::text)
    )
  );

-- SQL helper to mark expired jobs for automatic retention purge
create or replace function public.get_expired_job_paths(batch_limit integer default 100)
returns table (job_id uuid, paths text[]) language sql security definer set search_path = public as $$
  select
    j.id as job_id,
    array_remove(
      array[j.original_file_path, j.processed_file_path, j.preview_path]
      || coalesce(array_agg(f.original_path), '{}')
      || coalesce(array_agg(f.processed_path), '{}'),
      null
    ) as paths
  from public.print_jobs j
  left join public.print_job_files f on f.job_id = j.id
  where j.expires_at is not null
    and j.expires_at < now()
    and (j.original_file_path is not null or j.processed_file_path is not null or j.preview_path is not null)
  group by j.id
  limit batch_limit;
$$;
