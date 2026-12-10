-- Migration 007: Rename default application/shop branding to Express Print

update public.shops
set name = 'Express Print'
where public_slug = 'zeony-main'
  or name ilike '%Zeony%';

update public.shop_qr_codes
set label = replace(replace(label, 'Zeony Smart Print Hub', 'Express Print'), 'Zeony Print Hub', 'Express Print')
where label ilike '%Zeony%';

update public.subscription_plans
set description = replace(description, 'SmartPrint', 'Express Print')
where description like '%SmartPrint%';
