import { supabase } from './supabase';
import { prepareFileForFastUpload } from './fastUpload';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '/api';
const GUEST_TOKEN_KEY = 'smartprint_guest_token';
const ADMIN_TOKEN_KEY = 'smartprint_admin_token';

export function setLocalAccessToken(token: string | null): void {
  if (token) {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  }
}

export async function getAccessToken(): Promise<string | null> {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) {
      return data.session.access_token;
    }
  }
  return localStorage.getItem(ADMIN_TOKEN_KEY);
}

export async function ensureGuestSessionToken(): Promise<string> {
  const existing = localStorage.getItem(GUEST_TOKEN_KEY);
  if (existing) return existing;

  const res = await fetch(`${API_BASE}/auth/guest-session`, { method: 'POST' });
  if (!res.ok) throw new Error('Failed to initialize guest printing session');
  const data = (await res.json()) as { token: string; sessionId: string };
  localStorage.setItem(GUEST_TOKEN_KEY, data.token);
  return data.token;
}

export function getStoredGuestSessionId(): string | null {
  const token = localStorage.getItem(GUEST_TOKEN_KEY);
  if (!token) return null;
  return token.split('.')[0] ?? null;
}

export function clearGuestSessionToken(): void {
  localStorage.removeItem(GUEST_TOKEN_KEY);
}

async function buildHeaders(extra?: Record<string, string>, skipJson = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (!skipJson) headers['Content-Type'] = 'application/json';

  const token = await getAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const guestToken = localStorage.getItem(GUEST_TOKEN_KEY);
  if (guestToken) {
    headers['x-guest-session'] = guestToken;
  }

  return { ...headers, ...extra };
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const headers = await buildHeaders(
    (init?.headers as Record<string, string>) || undefined,
    isFormData
  );
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const errBody = (await res.json()) as { error?: string; code?: string };
      if (errBody.error) msg = errBody.error;
      code = errBody.code;
    } catch {
      // ignore parse failure
    }
    const err = new Error(msg) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = code;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export function uploadFilesWithProgress(
  jobId: string,
  files: File[],
  side: 'front' | 'back' | 'single',
  onProgress: (percent: number) => void,
  signalOrOptions?: AbortSignal | { signal?: AbortSignal; whatsappNumber?: string }
): Promise<{ files: unknown[] }> {
  const signal =
    signalOrOptions && 'aborted' in signalOrOptions ? signalOrOptions : signalOrOptions?.signal;
  const whatsappNumber =
    signalOrOptions && !('aborted' in signalOrOptions) ? signalOrOptions.whatsappNumber : undefined;

  return new Promise(async (resolve, reject) => {
    try {
      const [guestToken, accessToken, optimizedFiles] = await Promise.all([
        ensureGuestSessionToken(),
        getAccessToken(),
        Promise.all(files.map(prepareFileForFastUpload)),
      ]);
      if (signal?.aborted) {
        reject(new Error('Upload cancelled'));
        return;
      }

      const formData = new FormData();
      formData.append('side', side);
      if (whatsappNumber?.trim()) {
        formData.append('whatsappNumber', whatsappNumber.trim());
      }
      for (const f of optimizedFiles) {
        formData.append('files', f);
      }

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/jobs/${jobId}/files`);
      xhr.setRequestHeader('x-guest-session', guestToken);
      if (accessToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
      }

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };

      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed);
          } else {
            const err = new Error(parsed.error || 'Upload failed') as Error & { code?: string };
            err.code = parsed.code;
            reject(err);
          }
        } catch {
          reject(new Error('Invalid server response during upload'));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading file'));
      xhr.onabort = () => reject(new Error('Upload cancelled'));

      if (signal) {
        signal.addEventListener('abort', () => xhr.abort(), { once: true });
      }

      xhr.send(formData);
    } catch (err) {
      reject(err);
    }
  });
}

export function getApiBaseUrl(): string {
  return API_BASE;
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const headers = await buildHeaders(undefined, true);
  const res = await fetch(`${API_BASE}${path}`, { headers });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody.error) msg = errBody.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
