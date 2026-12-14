import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'bmp',
  'tiff',
  'tif',
  'heic',
  'heif',
  'avif',
]);

export function isImageFile(file?: { mime_type?: string | null; file_type?: string | null; file_name?: string | null } | null): boolean {
  if (!file) return false;
  if (file.mime_type?.toLowerCase().startsWith('image/')) return true;
  if (file.file_type && IMAGE_EXTENSIONS.has(file.file_type.toLowerCase())) return true;
  const ext = file.file_name?.split('.').pop()?.toLowerCase();
  return Boolean(ext && IMAGE_EXTENSIONS.has(ext));
}

export function isNonBrowserImageUrl(url?: string | null): boolean {
  if (!url) return false;
  return /\.(heic|heif|tif|tiff)(\?|$)/i.test(url);
}
