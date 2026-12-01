-- ============================================================================
-- Migration 004: Explicit Schema & Table Grants for Supabase Roles
-- ============================================================================

grant usage on schema public to postgres, anon, authenticated, service_role;

grant all privileges on all tables in schema public to postgres, service_role;
grant all privileges on all sequences in schema public to postgres, service_role;
grant all privileges on all routines in schema public to postgres, service_role;

grant select on public.shops, public.shop_qr_codes, public.shop_services to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
