-- Optional reference seed SQL (see `npm run bootstrap:admin` for full automated setup with Auth user)
insert into public.shops (name, public_slug, welcome_message, instructions)
values (
  'Zeony Smart Print Hub',
  'zeony-main',
  'Scan, upload, enhance & print with instant shop approval.',
  '1. Select a printing service  2. Upload or scan your document  3. Preview layout & submit for approval.'
)
on conflict (public_slug) do nothing;
