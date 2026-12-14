import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File as FsFile } from 'expo-file-system';
import { AUTH_TOKEN_KEY } from './auth';

export const SERVER_URL_KEY = 'sync_server_url';
export const DEVICE_ID_KEY = 'sync_device_id';

export const PROD_SERVER_URL = 'https://pkljaya.my.id';
export const FALLBACK_GAS_URL =
  'https://script.google.com/macros/s/AKfycbz356nG-f5s2bA3q0_X12K6m9vN8pL4wR7yT2cV5bJ1xZ0dF9hG/exec';

export function getDefaultServerUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
    const { protocol, hostname, port, origin } = window.location;
    if (port === '8081' || port === '19006') {
      return `${protocol}//${hostname}:3000`;
    }
    return origin;
  }
  return PROD_SERVER_URL;
}

export const DEFAULT_SYNC_URL = getDefaultServerUrl();

export interface SyncItem {
  id: string | number;
  title: string;
  from: string;
  date: string;
  priority: string;
  desc?: string;
  image?: string | null;
  sender?: string;
  ownerDevice?: string;
}

export interface SyncDeletion {
  id: string;
  deletedAt?: number;
}

export interface SyncState {
  rev?: number;
  revision: number;
  updatedAt?: string | null;
  reports: SyncItem[];
  deletions: SyncDeletion[];
  removedIds?: (number | string)[];
}

export interface SyncStatus {
  ok: boolean;
  rev?: number;
  revision: number;
  updatedAt?: string | null;
  count: number;
}

export interface AppServerData {
  rev?: number;
  updatedAt?: string | null;
  reports?: SyncItem[];
  removedIds?: number[];
  absensiEntries?: any[];
  deletedAbsensiIds?: string[];
  absensiProfile?: Record<string, any>;
  absensiCustomStatuses?: string[];
  draftPhotos?: any[];
  quickTemplates?: string[];
  profilUser?: Record<string, any>;
}

const TIMEOUT_MS = 15000;

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

function buildActionUrl(base: string, action: string): string {
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}action=${encodeURIComponent(action)}`;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const token = await AsyncStorage.getItem(AUTH_TOKEN_KEY);
    if (token) return { 'X-Auth-Token': token };
  } catch {}
  return {};
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeout = TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = { ...(init?.headers || {}), ...(await authHeaders()) };
    return await fetch(url, { ...init, headers, redirect: 'follow', signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function getServerUrl(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(SERVER_URL_KEY);
    const cleaned = raw ? raw.trim() : '';
    if (cleaned) {
      // Migrasi otomatis: jika masih tersimpan URL placeholder GAS lama di Web maupun APK, arahkan ke server pkljaya.my.id
      if (cleaned === FALLBACK_GAS_URL) {
        return normalizeUrl(getDefaultServerUrl());
      }
      return normalizeUrl(cleaned);
    }
    return normalizeUrl(getDefaultServerUrl());
  } catch {
    return normalizeUrl(getDefaultServerUrl());
  }
}

export async function setServerUrl(url: string): Promise<string> {
  const clean = normalizeUrl(url) || normalizeUrl(getDefaultServerUrl());
  await AsyncStorage.setItem(SERVER_URL_KEY, clean);
  return clean;
}

export async function getDeviceId(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const next = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await AsyncStorage.setItem(DEVICE_ID_KEY, next);
    return next;
  } catch {
    return 'dev_fallback';
  }
}

export async function testServer(urlOverride?: string): Promise<boolean> {
  const base = urlOverride ? normalizeUrl(urlOverride) : await getServerUrl();
  if (!base) return false;
  try {
    const res = await fetchWithTimeout(buildActionUrl(base, 'status'), { method: 'GET' }, 10000);
    if (!res.ok) return false;
    const json = await res.json();
    return Boolean(json && json.ok);
  } catch {
    return false;
  }
}

export async function fetchStatus(): Promise<SyncStatus | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const res = await fetchWithTimeout(buildActionUrl(base, 'status'), { method: 'GET' }, 10000);
    if (!res.ok) return null;
    const json = await res.json();
    const rev = typeof json?.revision === 'number' ? json.revision : typeof json?.rev === 'number' ? json.rev : null;
    if (rev === null) return null;
    return {
      ok: Boolean(json.ok ?? true),
      rev,
      revision: rev,
      updatedAt: json.updatedAt ?? null,
      count: Number(json.count) || 0,
    };
  } catch {
    return null;
  }
}

export async function fetchRemote(): Promise<SyncState | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const res = await fetchWithTimeout(buildActionUrl(base, 'getAll'), { method: 'GET' });
    if (!res.ok) return null;
    const json = await res.json();
    const rev = Number(json?.revision ?? json?.rev ?? 0);
    const reports: SyncItem[] = Array.isArray(json?.reports) ? json.reports : [];
    const deletions: SyncDeletion[] = Array.isArray(json?.deletions)
      ? json.deletions
      : Array.isArray(json?.removedIds)
        ? json.removedIds.map((id: any) => ({ id: String(id) }))
        : [];
    return {
      ...json,
      rev,
      revision: rev,
      reports,
      deletions,
    };
  } catch {
    return null;
  }
}

export async function fetchAppData(): Promise<AppServerData | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const res = await fetchWithTimeout(buildActionUrl(base, 'app-data'), { method: 'GET' });
    if (!res.ok) return null;
    return (await res.json()) as AppServerData;
  } catch {
    return null;
  }
}

export async function fetchAppDataStatus(): Promise<{ rev: number } | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const res = await fetchWithTimeout(buildActionUrl(base, 'status'), { method: 'GET' }, 10000);
    if (!res.ok) return null;
    const json = await res.json();
    const rev = typeof json?.revision === 'number' ? json.revision : typeof json?.rev === 'number' ? json.rev : null;
    return rev === null ? null : { rev };
  } catch {
    return null;
  }
}

export interface GeofenceSettings {
  lat: number;
  lng: number;
  radius: number;
}

export async function fetchGeofenceSettings(): Promise<GeofenceSettings | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const res = await fetchWithTimeout(`${base}/settings`, { method: 'GET' }, 10000);
    if (!res.ok) return null;
    const json = await res.json();
    const g = json && json.geofence;
    if (!g || g.lat == null || g.lng == null) return null;
    return {
      lat: Number(g.lat),
      lng: Number(g.lng),
      radius: Number(g.radius) > 0 ? Number(g.radius) : 150,
    };
  } catch {
    return null;
  }
}

export async function pushAppData(payload: Partial<AppServerData>): Promise<AppServerData | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const res = await fetchWithTimeout(
      buildActionUrl(base, 'app-data'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      },
      20000
    );
    if (!res.ok) return null;
    return (await res.json()) as AppServerData;
  } catch {
    return null;
  }
}

export async function uploadPhotoDataUri(dataUri: string, id: number | string = Date.now()): Promise<string> {
  if (!dataUri || !dataUri.startsWith('data:image')) return dataUri;
  const base = await getServerUrl();
  if (!base) return dataUri;
  try {
    const commaIdx = dataUri.indexOf(',');
    const meta = dataUri.slice(0, commaIdx);
    const base64 = dataUri.slice(commaIdx + 1);
    const mime = meta.includes('png') ? 'image/png' : 'image/jpeg';
    const res = await fetchWithTimeout(
      buildActionUrl(base, 'upload-photo'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ id, mime, base64 }),
      },
      30000
    );
    if (res.ok) {
      const json = await res.json();
      if (json && typeof json.url === 'string' && json.url) {
        return json.url;
      }
    }
  } catch {}
  return dataUri;
}

async function preparePhoto(base: string, item: SyncItem): Promise<string | undefined> {
  const img = item.image;
  if (!img) return undefined;
  if (img.startsWith('http://') || img.startsWith('https://') || img.startsWith('/uploads/')) return img;
  if (img.startsWith('data:')) {
    return await uploadPhotoDataUri(img, item.id);
  }
  if (Platform.OS === 'web') return undefined;
  if (!img.startsWith('file://')) return undefined;
  try {
    const f = new FsFile(img);
    if (!f.exists) return undefined;
    const base64 = await f.base64();
    const mime = img.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    try {
      const res = await fetchWithTimeout(
        buildActionUrl(base, 'upload-photo'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ id: item.id, mime, base64 }),
        },
        30000
      );
      if (res.ok) {
        const json = await res.json();
        if (json && typeof json.url === 'string' && json.url) return json.url;
      }
    } catch {}
    return `data:${mime};base64,${base64}`;
  } catch {
    return undefined;
  }
}

export async function pushSync(
  upserts: SyncItem[],
  deletedIds: (number | string)[] = []
): Promise<number | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const deviceId = await getDeviceId();
    let sender = '';
    try {
      const rawProf = await AsyncStorage.getItem('profil_user');
      if (rawProf) sender = JSON.parse(rawProf)?.name ?? '';
    } catch {}

    const reportsWithPhotos: SyncItem[] = [];
    for (const r of upserts) {
      const image = await preparePhoto(base, r);
      reportsWithPhotos.push({
        ...r,
        image,
        sender: r.sender || sender || undefined,
        ownerDevice: r.ownerDevice || deviceId,
      });
    }
    const res = await fetchWithTimeout(
      buildActionUrl(base, 'push'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          deviceId,
          sender,
          upserts: reportsWithPhotos,
          reports: reportsWithPhotos,
          deletedIds: deletedIds.map(String),
          removedIds: deletedIds,
        }),
      },
      30000
    );
    if (!res.ok) return null;
    const json = await res.json();
    const rev = typeof json?.revision === 'number' ? json.revision : typeof json?.rev === 'number' ? json.rev : null;
    return rev;
  } catch {
    return null;
  }
}
