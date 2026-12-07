import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';

export async function uploadPrivateObject(
  storagePath: string,
  buffer: Buffer,
  contentType: string
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .upload(storagePath, buffer, {
      contentType,
      upsert: true,
    });
  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }
}

export async function downloadPrivateObject(storagePath: string): Promise<Buffer> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .download(storagePath);
  if (error || !data) {
    throw new Error(`Storage download failed: ${error?.message ?? 'missing object'}`);
  }
  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export async function createSignedAccessUrl(
  storagePath: string | null | undefined,
  expiresInSeconds = env.SIGNED_URL_EXPIRY_SECONDS
): Promise<string | null> {
  if (!storagePath) return null;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage
    .from(env.SUPABASE_STORAGE_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data?.signedUrl) {
    return null;
  }
  return data.signedUrl;
}

export async function removePrivateObjects(paths: Array<string | null | undefined>): Promise<void> {
  const validPaths = paths.filter((p): p is string => Boolean(p));
  if (validPaths.length === 0) return;
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.storage.from(env.SUPABASE_STORAGE_BUCKET).remove(validPaths);
  if (error) {
    throw new Error(`Storage delete failed: ${error.message}`);
  }
}
