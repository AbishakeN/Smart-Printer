-- Migration 004: Store customer WhatsApp captured on upload page (D1/SQLite uses text column for connection_type)

alter table print_jobs add column customer_whatsapp text;
alter table retained_documents add column customer_whatsapp text;
