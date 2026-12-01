import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SHOP_SERVICES } from '@smartprint/shared';
import { getSupabaseAdmin } from '../config/supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

async function bootstrap() {
  const email = process.env.ADMIN_EMAIL || 'superadmin@yourdomain.com';
  const password = process.env.ADMIN_PASSWORD || 'ChangeMeStrongPassword123!';
  const name = process.env.ADMIN_NAME || 'Shop Super Admin';
  const shopName = process.env.DEFAULT_SHOP_NAME || 'Zeony Smart Print Hub';
  const shopSlug = process.env.DEFAULT_SHOP_SLUG || 'zeony-main';
  const appBaseUrl = (process.env.APP_BASE_URL || 'http://localhost:5173').replace(/\/$/, '');

  const supabase = getSupabaseAdmin();

  // 1. Ensure default shop
  let { data: shop } = await supabase
    .from('shops')
    .select('*')
    .eq('public_slug', shopSlug)
    .maybeSingle();

  if (!shop) {
    const { data: createdShop, error: shopErr } = await supabase
      .from('shops')
      .insert({
        name: shopName,
        public_slug: shopSlug,
        welcome_message: 'Scan, upload, auto-adjust & print with instant shop approval.',
        instructions:
          '1. Select a printing service  2. Upload or scan your document  3. Preview your sheet & submit for shop approval.',
        qr_enabled: true,
        retention_days: 7,
        active: true,
      })
      .select('*')
      .single();

    if (shopErr || !createdShop) throw shopErr;
    shop = createdShop;
    console.log(`Created Shop: ${shop.name} (${shop.id})`);
  } else {
    console.log(`Using existing Shop: ${shop.name} (${shop.id})`);
  }

  // 2. Ensure primary QR code
  const { data: existingQr } = await supabase
    .from('shop_qr_codes')
    .select('*')
    .eq('shop_id', shop.id)
    .eq('is_primary', true)
    .maybeSingle();

  if (!existingQr) {
    const token = crypto.randomBytes(12).toString('hex');
    const targetUrl = `${appBaseUrl}/print/shop/${shop.public_slug}?qr=${token}`;
    await supabase.from('shop_qr_codes').insert({
      shop_id: shop.id,
      label: `${shop.name} — Main Counter QR`,
      token,
      target_url: targetUrl,
      enabled: true,
      is_primary: true,
    });
    console.log(`Created Primary QR URL: ${targetUrl}`);
  }

  // 3. Seed default 10 printing services
  for (const svc of DEFAULT_SHOP_SERVICES) {
    await supabase.from('shop_services').upsert(
      {
        shop_id: shop.id,
        service_name: svc.service_name,
        service_type: svc.service_type,
        description: svc.description,
        icon: svc.icon,
        enabled: true,
        sort_order: svc.sort_order,
        configuration: svc.configuration,
      },
      { onConflict: 'shop_id,service_type' }
    );
  }
  console.log('Seeded 10 configurable printing services.');

  // 4. Ensure default virtual/local printer entry
  const { data: existingPrinters } = await supabase
    .from('printers')
    .select('*')
    .eq('shop_id', shop.id);

  if (!existingPrinters || existingPrinters.length === 0) {
    await supabase.from('printers').insert([
      {
        shop_id: shop.id,
        name: 'Shop Counter Laser Printer (Local Agent)',
        model: 'HP LaserJet Pro MFP',
        connection_type: 'local_agent',
        system_printer_name: 'Default',
        default_paper_size: 'A4',
        is_default: true,
        status: 'online',
        capabilities: {
          paperSizes: ['A4', 'A5', 'LETTER', 'LEGAL', 'ID_CARD'],
          supportsColour: true,
          supportsDuplex: true,
          supportsBorderless: false,
          supportedFormats: ['pdf', 'png', 'jpg'],
          maxDpi: 1200,
        },
      },
      {
        shop_id: shop.id,
        name: 'Shop Admin Browser / PDF Spooler',
        model: 'Browser Print Bridge',
        connection_type: 'virtual_pdf',
        system_printer_name: 'Browser Print Dialog',
        default_paper_size: 'A4',
        is_default: false,
        status: 'online',
        capabilities: {
          paperSizes: ['A4', 'A3', 'A5', 'LETTER', 'LEGAL', 'PHOTO_4X6', 'PHOTO_5X7', 'ID_CARD', 'CUSTOM'],
          supportsColour: true,
          supportsDuplex: true,
          supportsBorderless: true,
          supportedFormats: ['pdf'],
          maxDpi: 1200,
        },
      },
    ]);
    console.log('Seeded default shop printers.');
  }

  // 5. Create Super Admin user in Supabase Auth + Profile
  const { data: usersPage } = await supabase.auth.admin.listUsers();
  let userId = usersPage.users.find((u) => u.email === email)?.id;

  if (!userId) {
    const { data: createdUser, error: uErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });
    if (uErr || !createdUser.user) throw uErr;
    userId = createdUser.user.id;
    console.log(`Created Super Admin auth user: ${email}`);
  } else {
    console.log(`Super Admin auth user already exists: ${email}`);
  }

  await supabase.from('profiles').upsert({
    id: userId,
    name,
    email,
    role: 'super_admin',
    shop_id: shop.id,
    active: true,
    can_print_approved: true,
  });

  console.log('Bootstrap complete!');
  console.log(`Admin login: ${email}`);
  console.log(`Shop ID: ${shop.id}`);
}

bootstrap().catch((err) => {
  console.error('Bootstrap failed:', err);
  process.exit(1);
});
