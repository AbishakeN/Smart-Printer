import fs from 'node:fs';
import path from 'node:path';

const LOG_DIR = path.resolve(process.cwd(), 'server/.data');
const LOG_FILE = path.join(LOG_DIR, 'printer.log');

export function logPrinterEvent(
  level: 'info' | 'warn' | 'error',
  context: string,
  message: string,
  details?: Record<string, unknown>
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    context,
    message,
    ...(details ? { details } : {}),
  };

  if (level === 'error') {
    console.error(`[Printer:${context}]`, message, details ?? '');
  } else if (level === 'warn') {
    console.warn(`[Printer:${context}]`, message, details ?? '');
  } else {
    console.log(`[Printer:${context}]`, message, details ?? '');
  }

  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Ignore file logging failures in read-only serverless runtimes (Vercel)
  }
}
