import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { env } from '../config/env.js';
import { verifyLocalSignedStorageToken } from '../config/localDb.js';
import { AppError } from '../middleware/errorHandler.js';

export const storageRouter = Router();

storageRouter.get('/signed', (req, res, next) => {
  try {
    const storagePath = typeof req.query.path === 'string' ? req.query.path : '';
    const token = typeof req.query.token === 'string' ? req.query.token : '';

    if (!storagePath || !token || !verifyLocalSignedStorageToken(storagePath, token)) {
      throw new AppError('Invalid or expired signed storage URL', 403);
    }

    const fullPath = path.resolve(env.LOCAL_STORAGE_DIR, storagePath);
    if (!fullPath.startsWith(env.LOCAL_STORAGE_DIR) || !fs.existsSync(fullPath)) {
      throw new AppError('Document not found', 404);
    }

    const ext = path.extname(fullPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.tiff': 'image/tiff',
      '.tif': 'image/tiff',
    };
    res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
});
