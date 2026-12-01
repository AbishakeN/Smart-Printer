import path from 'node:path';
import multer from 'multer';
import { ALL_SUPPORTED_EXTENSIONS } from '@smartprint/shared';
import { env } from '../config/env.js';

const maxBytes = env.MAX_UPLOAD_FILE_SIZE_MB * 1024 * 1024;

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxBytes,
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace('.', '').toLowerCase();
    if (!ALL_SUPPORTED_EXTENSIONS.includes(ext as (typeof ALL_SUPPORTED_EXTENSIONS)[number])) {
      cb(new Error(`Unsupported file extension .${ext || 'unknown'}. Supported formats: ${ALL_SUPPORTED_EXTENSIONS.join(', ')}`));
      return;
    }
    cb(null, true);
  },
});

export function validateMagicBytes(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 4) return ext === 'txt' || ext === 'csv';
  const hex4 = buffer.subarray(0, 4).toString('hex').toLowerCase();
  if (ext === 'pdf') return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  if (ext === 'png') return hex4 === '89504e47';
  if (ext === 'jpg' || ext === 'jpeg') return hex4.startsWith('ffd8ff');
  if (ext === 'webp') {
    return buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (ext === 'tiff' || ext === 'tif') return hex4 === '49492a00' || hex4 === '4d4d002a';
  if (['docx', 'xlsx', 'pptx', 'odt'].includes(ext)) return hex4 === '504b0304' || hex4 === '504b0506';
  if (['doc', 'xls', 'ppt'].includes(ext)) return hex4 === 'd0cf11e0';
  if (ext === 'rtf') return buffer.subarray(0, 5).toString('ascii') === '{\\rtf';
  if (ext === 'heic') return buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  if (ext === 'txt' || ext === 'csv') return !buffer.subarray(0, 256).includes(0x00);
  return true;
}
