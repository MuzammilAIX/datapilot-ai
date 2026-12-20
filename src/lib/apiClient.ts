import { getAuthHeader } from './firebase';

const RAW_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export const API_BASE_URL = RAW_BASE;

// Kept strictly in JS memory (never localStorage or sessionStorage)
let customSessionToken: string | null = null;

export function setCustomSessionToken(token: string | null): void {
  customSessionToken = token;
}

export function getCustomSessionToken(): string | null {
  return customSessionToken;
}

export function getResolvedApiDisplayUrl(): string {
  if (API_BASE_URL) return API_BASE_URL;
  if (typeof window !== 'undefined') return `${window.location.origin}/api`;
  return '/api';
}

export function buildApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE_URL) {
    if (API_BASE_URL.endsWith('/api') && normalized.startsWith('/api/')) {
      return `${API_BASE_URL}${normalized.slice(4)}`;
    }
    return `${API_BASE_URL}${normalized}`;
  }
  return normalized;
}

export async function apiFetch(path: string, init: RequestInit = {}, includeAuth = true): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (includeAuth) {
    if (customSessionToken) {
      headers.set('Authorization', `Bearer ${customSessionToken}`);
    } else {
      const authHeader = await getAuthHeader();
      if (authHeader.Authorization) {
        headers.set('Authorization', authHeader.Authorization);
      }
    }
  }
  return fetch(buildApiUrl(path), {
    ...init,
    headers,
  });
}
