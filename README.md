# Express Print — QR Printing & Document Management System

A complete, production-ready, mobile-first **Express Print QR Web Application** for Xerox shops, print centers, cyber cafes, and educational institutions.

> **Core Security Guarantee:** No document can ever be printed by a customer or unauthorized user. Every uploaded job transitions to `pending_review` and requires explicit **Admin/Super Admin approval** (creating an immutable `print_approvals` record locked to `current_version` and enforced by API authorization and a PostgreSQL trigger) before entering `print_queue`. There is **no payment, billing, checkout, or wallet system**.

---

## 1. Project Folder Structure

```text
smart-printer-app/
├── package.json                  # npm workspaces root
├── .env.example                  # Complete environment variable template
├── README.md                     # Setup, architecture, deployment & security docs
├── supabase/
│   ├── config.toml               # Local Supabase CLI config
│   ├── seed.sql                  # Reference seed SQL
│   ├── functions/
│   │   └── cleanup-expired-documents/index.ts  # Retention purge Edge Function
│   └── migrations/
│       ├── 202611300001_initial_schema.sql     # All tables, indexes, triggers, Realtime
│       ├── 202611300002_rls_policies.sql       # Strict RLS & role helper functions
│       └── 202611300003_storage_and_retention.sql # Private bucket & expiry helper
├── shared/                       # @smartprint/shared
│   └── src/
│       ├── types.ts              # Shared TypeScript interfaces
│       ├── constants.ts          # Paper sizes (mm), services, MIME types, status metadata
│       ├── schemas.ts            # Zod validation schemas
│       ├── layoutEngine.ts       # Smart A4 / Sheet Layout Engine + Alignment tools
│       └── layoutEngine.test.ts  # Layout unit tests
├── server/                       # @smartprint/server (Node.js + Express + TypeScript)
│   └── src/
│       ├── app.ts                # Express app, Helmet, CORS, rate-limiting, routes
│       ├── index.ts              # HTTP server entry
│       ├── config/               # env.ts & Supabase service-role client
│       ├── middleware/           # auth.ts (JWT + signed guest sessions), upload.ts, rateLimit.ts
│       ├── services/             # conversionService, printPdfService, qrService, storageService, auditService, notificationService
│       ├── routes/               # auth, shops, services, jobs, printers, reports, notifications, admin
│       ├── scripts/bootstrapAdmin.ts # Creates Shop, Primary QR, 10 Services, Printers & Super Admin
│       └── auth.test.ts          # Security, HMAC token & magic-byte tests
├── client/                       # @smartprint/client (React + Vite + Tailwind + Framer Motion)
│   └── src/
│       ├── lib/                  # api.ts, supabase.ts, documentCV.ts (edge/4-corner warp), pdfClient.ts
│       ├── hooks/                # useAuth.tsx, useRealtimeJob.ts, useToast.tsx
│       ├── components/
│       │   ├── ui/               # Reusable design system primitives
│       │   ├── layout/           # CustomerLayout.tsx & AdminLayout.tsx
│       │   ├── editor/           # DocumentEditor, PerspectiveCornerTool, SheetLayoutEditor, PrintPreviewModal
│       │   └── customer/         # UniversalUploader, CameraScannerModal, IdCardWorkflow, PhotoPrintWorkflow, PrintConfigPanel
│       └── pages/
│           ├── ShopDisplayKiosk.tsx   # Counter screen displaying scannable QR code
│           ├── customer/              # CustomerLanding, PrintWizard (7 steps), JobTracker, CustomerHelp
│           └── admin/                 # AdminLogin, AdminDashboard, JobReviewDetail, PrintQueuePage, PrintersPage, QrManagementPage, ServicesConfigPage, UsersStaffPage, ReportsPage, SettingsPage
└── print-agent/                  # @smartprint/print-agent (Local OS Printer Bridge)
    └── src/index.ts              # Polls approved queued jobs & spools signed PDFs to local OS printers
```

---

## 2. Database Schema & Migrations

Migrations live in `supabase/migrations/`:
1. `202611300001_initial_schema.sql`:
   - `shops`, `shop_qr_codes`, `profiles`, `printers`, `shop_services`
   - `print_jobs`, `print_job_files`, `print_job_edits`, `print_approvals`, `print_job_history`
   - `print_queue` (includes PostgreSQL trigger `enforce_approved_print_queue()` blocking any insert unless `print_jobs.status` is `approved` and `print_approvals` matches `current_version`)
   - `notifications`, `audit_logs`
   - Enables Supabase Realtime on `print_jobs`, `notifications`, and `print_queue`.
2. `202611300002_rls_policies.sql`:
   - Enables Row Level Security on all 13 tables.
   - Restricts approvals, printer management, QR management, and audit logs to `admin`/`super_admin`.
3. `202611300003_storage_and_retention.sql`:
   - Creates private storage bucket `print-documents` (`public = false`, 50 MB file limit) and `get_expired_job_paths()` retention helper.

---

## 3. Database Setup (Cloudflare D1, Supabase, or Local Mode)

### Option A: Cloudflare D1 Database (+ Optional R2 Storage)
1. Create a D1 database in Cloudflare Dashboard (or `npx wrangler d1 create smartprint-db`).
2. Add your Cloudflare credentials to `.env`:
   - `DATABASE_PROVIDER=cloudflare`
   - `CLOUDFLARE_ACCOUNT_ID=...`
   - `CLOUDFLARE_D1_DATABASE_ID=...`
   - `CLOUDFLARE_API_TOKEN=...` (with D1 Edit permission)
   - *(Optional)* `CLOUDFLARE_R2_BUCKET`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY` for private R2 document storage.
3. Run the D1 migration and bootstrap Super Admin:
   ```bash
   npm run d1:migrate
   npm run bootstrap:admin
   ```

### Option B: Supabase PostgreSQL + Storage

1. Create a new Supabase project at https://supabase.com (or run `supabase start` locally via Supabase CLI).
2. Run the SQL migrations in order (`001`, `002`, `003`) in the Supabase SQL Editor or via:
   ```bash
   supabase db push
   ```
3. Optional: Deploy the document retention cleanup Edge Function:
   ```bash
   supabase functions deploy cleanup-expired-documents
   ```
   Schedule it daily via Supabase Cron (`pg_cron`) or an external scheduler calling the function with `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`.
4. Copy `.env.example` to `.env` in the workspace root (and `client/.env` if running Vite separately) and fill in:
   - `SUPABASE_URL` / `VITE_SUPABASE_URL`
   - `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GUEST_SESSION_SECRET` (generate 64 hex chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `PRINT_AGENT_API_KEY` (generate random key for the local print bridge)

---

## 4. Installation, Admin Bootstrap & Running

```bash
# 1. Install all workspace dependencies
npm install

# 2. Build shared package
npm run build --workspace=shared

# 3. Bootstrap default Shop, Primary QR Code, 10 Services, Default Printers & Super Admin
npm run bootstrap:admin

# 4. Start both Express API (:4000) and Vite React Frontend (:5173)
npm run dev
```

Open:
- **Shop Counter QR Screen:** `http://localhost:5173/`
- **Customer QR Landing:** `http://localhost:5173/print/shop/zeony-main`
- **Admin Panel:** `http://localhost:5173/admin/login`

---

## 5. Document Conversion Setup

- **Images (JPG, JPEG, PNG, WEBP, TIFF):** Processed natively via `sharp` on the server and our Canvas/Homography CV engine in the browser.
- **PDF:** Inspected, page-counted, and assembled natively with `pdf-lib` and previewed page-by-page with `pdfjs-dist`.
- **TXT, CSV, XLS, XLSX, DOCX:** Converted cleanly to printable PDF via `pdf-lib`, `xlsx`, and `mammoth`.
- **DOC, RTF, ODT, PPT, PPTX (and full formatting DOCX/XLSX):** Install LibreOffice on the backend host and set `LIBREOFFICE_PATH=soffice` in `.env`. If LibreOffice is unavailable, the API explicitly notifies the customer and advises exporting to PDF rather than faking support.

---

## 6. Printer Integration Setup (`print-agent/`)

Web browsers cannot silently print to local OS printers without user confirmation due to browser sandbox security. We provide two sanctioned printing paths for Admins:
1. **Local Print Agent (`print-agent/`)** for silent counter printing:
   - Set `PRINT_AGENT_API_KEY` and `PRINT_AGENT_SHOP_ID` in `.env`.
   - Set `PRINT_AGENT_PRINTER_MODE=os_spooler` (or `dry_run` for testing without hardware).
   - Run:
     ```bash
     npm run dev:agent
     ```
   - When an Admin clicks **Print** on an approved job targeting a `local_agent` printer, the agent downloads the short-lived signed approved PDF, sends it to the Windows/CUPS spooler, deletes the temporary file, and updates job status (`printing` -> `printed`).
2. **Browser Print Dialog (`virtual_pdf`)**:
   - Opens the signed print-ready PDF in the admin's browser for manual printer dialog confirmation, followed by clicking **Confirm Printed** in `/admin/queue`.

---

## 7. QR Code Configuration

1. Sign in to `/admin` and open **QR Code Management** (`/admin/qr`).
2. Edit shop name, logo URL, welcome message, and customer instructions.
3. Download the QR in **PNG**, **SVG**, or **Print-Ready A4 Poster PDF**, or print directly.
4. Create branch-specific or printer-specific QR codes, disable QR access globally, or regenerate tokens (immediately invalidating older printed QR tokens).

---

## 8. Deployment Instructions

1. **Build all packages:**
   ```bash
   npm run build
   ```
2. **Backend (`server/`):** Deploy to Node.js 20+ host (Render, Railway, Fly.io, VPS with PM2/Docker). Set `APP_BASE_URL` and `CORS_ORIGIN` to your public HTTPS frontend URL.
3. **Frontend (`client/`):** Deploy `client/dist/` to Vercel, Cloudflare Pages, or Nginx with SPA fallback (`try_files $uri /index.html;`) and set `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
4. **Local Print Agent (`print-agent/`):** Run directly on the print shop's Windows/Linux counter PC connected to the physical USB/LAN printers.

---

## 9. Testing Instructions

```bash
# Run TypeScript typechecking across all 4 workspaces
npm run typecheck

# Run unit & security integration tests (Layout Engine, HMAC Guest Tokens, Magic Bytes, RBAC Gates)
npm run test

# Run full production build
npm run build
```

---

## 10. Security Architecture Summary

- **Mandatory Admin Approval Gate:** Customer routes never expose `/review` or `/printers/dispatch`. Even if invoked directly, middleware (`requireRole('super_admin', 'admin')`), service checks (`job.status === 'approved'` + matching `approved_version`), and PostgreSQL trigger `enforce_approved_print_queue()` reject any unapproved print attempt.
- **Automatic Approval Invalidation:** Editing a file, reordering files, or changing print/layout settings after approval automatically marks prior `print_approvals` rows as `invalidated`, increments `current_version`, and resets status to `pending_review`.
- **Private Storage & Short-Lived Signed URLs:** `print-documents` bucket has `public = false`; all file reads use short-lived (`300s`) signed URLs verified against shop/session ownership.
- **Upload Hardening:** Extension allowlist + magic-byte signature verification + 50 MB size cap + rate limiting (`express-rate-limit`) + Helmet headers.
- **Customer Session Isolation:** QR guests receive an HMAC-SHA256 signed `x-guest-session` token and can only read/edit jobs matching their own `customer_session_id`.
- **Audit Logging & Auto-Deletion:** Sensitive admin actions write to `audit_logs`; expired job documents are purged per `shops.retention_days`.

# Smart-Printer
