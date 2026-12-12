-- Migration 008: Expand printer connection types (Wi-Fi, Wi-Fi Direct, Bluetooth) and store customer WhatsApp on uploads

alter table if exists public.printers
  drop constraint if exists printers_connection_type_check;

alter table if exists public.printers
  add constraint printers_connection_type_check
  check (connection_type in ('usb', 'network_ipp', 'local_agent', 'virtual_pdf', 'wifi', 'wifi_direct', 'bluetooth'));

alter table if exists public.print_jobs
  add column if not exists customer_whatsapp text;

alter table if exists public.retained_documents
  add column if not exists customer_whatsapp text;
