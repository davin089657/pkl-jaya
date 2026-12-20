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

function isLocalOrLanHost(host: string): boolean {
  const clean = host.split('/')[0].split(':')[0].toLowerCase();
  return (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '[::1]' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(clean)
  );
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return isLocalOrLanHost(trimmed) ? `http://${trimmed}` : `https://${trimmed}`;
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

async function fetchJsonWithTimeout<T = any>(
  url: string,
  init?: RequestInit,
  timeout = TIMEOUT_MS
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = { ...(init?.headers || {}), ...(await authHeaders()) };
    const res = await fetch(url, { ...init, headers, redirect: 'follow', signal: ctrl.signal });
    const data = res.ok ? ((await res.json().catch(() => null)) as T | null) : null;
    return { ok: res.ok, status: res.status, data };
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
    const { ok, data: json } = await fetchJsonWithTimeout(buildActionUrl(base, 'status'), { method: 'GET' }, 10000);
    return Boolean(ok && json && json.ok);
  } catch {
    return false;
  }
}

export async function fetchStatus(): Promise<SyncStatus | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const { ok, data: json } = await fetchJsonWithTimeout(buildActionUrl(base, 'status'), { method: 'GET' }, 10000);
    if (!ok || !json) return null;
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
    const { ok, data: json } = await fetchJsonWithTimeout(buildActionUrl(base, 'getAll'), { method: 'GET' });
    if (!ok || !json) return null;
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
    const { ok, data } = await fetchJsonWithTimeout<AppServerData>(buildActionUrl(base, 'app-data'), { method: 'GET' });
    return ok ? data : null;
  } catch {
    return null;
  }
}

export async function fetchAppDataStatus(): Promise<{ rev: number } | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const { ok, data: json } = await fetchJsonWithTimeout(buildActionUrl(base, 'status'), { method: 'GET' }, 10000);
    if (!ok || !json) return null;
    const rev = typeof json?.revision === 'number' ? json.revision : typeof json?.rev === 'number' ? json.rev : null;
    return rev === null ? null : { rev };
  } catch {
    return null;
  }
}

export interface GeofenceZone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius: number;
}

export interface GeofenceSettings {
  id?: string;
  name?: string;
  lat: number;
  lng: number;
  radius: number;
}

export async function fetchGeofenceListSafe(): Promise<{ ok: boolean; zones: GeofenceZone[] }> {
  const base = await getServerUrl();
  if (!base) return { ok: false, zones: [] };
  try {
    const { ok, data: json } = await fetchJsonWithTimeout(`${base}/settings`, { method: 'GET' }, 10000);
    if (!ok || !json) return { ok: false, zones: [] };
    const rawList = Array.isArray(json?.geofences) && json.geofences.length > 0
      ? json.geofences
      : json?.geofence && json.geofence.lat != null && json.geofence.lat !== '' && json.geofence.lng != null && json.geofence.lng !== ''
        ? [json.geofence]
        : [];
    const zones = rawList
      .map((g: any, idx: number): GeofenceZone | null => {
        if (g?.lat == null || g?.lat === '' || g?.lng == null || g?.lng === '') return null;
        const lat = Number(g.lat);
        const lng = Number(g.lng);
        const radius = Number(g?.radius);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
        return {
          id: typeof g?.id === 'string' && g.id.trim() ? g.id.trim() : `loc_${idx + 1}`,
          name: typeof g?.name === 'string' && g.name.trim() ? g.name.trim() : idx === 0 ? 'Kantor Utama' : `Lokasi ${idx + 1}`,
          lat,
          lng,
          radius: Number.isFinite(radius) && radius > 0 ? radius : 150,
        };
      })
      .filter((z: GeofenceZone | null): z is GeofenceZone => z !== null);
    return { ok: true, zones };
  } catch {
    return { ok: false, zones: [] };
  }
}

export async function fetchGeofenceList(): Promise<GeofenceZone[]> {
  const res = await fetchGeofenceListSafe();
  return res.zones;
}

export async function fetchGeofenceSettings(): Promise<GeofenceSettings | null> {
  const list = await fetchGeofenceList();
  return list[0] || null;
}

export async function pushAppData(payload: Partial<AppServerData>): Promise<AppServerData | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const { ok, data } = await fetchJsonWithTimeout<AppServerData>(
      buildActionUrl(base, 'app-data'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      },
      20000
    );
    return ok ? data : null;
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
    if (commaIdx < 0) return dataUri;
    const meta = dataUri.slice(0, commaIdx);
    const base64 = dataUri.slice(commaIdx + 1);
    const mime = meta.includes('png') ? 'image/png' : 'image/jpeg';
    const { ok, data: json } = await fetchJsonWithTimeout(
      buildActionUrl(base, 'upload-photo'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ id, mime, base64 }),
      },
      30000
    );
    if (ok && json && typeof json.url === 'string' && json.url) {
      return json.url;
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
  if (!img.startsWith('file://') && !img.startsWith('content://')) return undefined;
  try {
    let base64 = '';
    let mime = img.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    if (img.startsWith('file://')) {
      const f = new FsFile(img);
      if (!f.exists) return undefined;
      base64 = await f.base64();
    } else {
      const res = await fetch(img);
      if (!res.ok) return undefined;
      const blob = await res.blob();
      if (blob.type && blob.type.includes('png')) mime = 'image/png';
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('READ_FAILED'));
        reader.readAsDataURL(blob);
      });
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) return undefined;
      base64 = dataUrl.slice(commaIdx + 1);
    }
    try {
      const { ok, data: json } = await fetchJsonWithTimeout(
        buildActionUrl(base, 'upload-photo'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ id: item.id, mime, base64 }),
        },
        30000
      );
      if (ok && json && typeof json.url === 'string' && json.url) return json.url;
    } catch {}
    return `data:${mime};base64,${base64}`;
  } catch {
    return undefined;
  }
}

export async function pushSync(
  upserts: SyncItem[],
  deletedIds: (number | string)[] = [],
  onUploadedImages?: (map: Record<string, string>) => void
): Promise<number | null> {
  const base = await getServerUrl();
  if (!base) return null;
  try {
    const deviceId = await getDeviceId();
    let sender = '';
    try {
      const rawProf = await AsyncStorage.getItem('profil_user');
      if (rawProf) {
        const parsed = JSON.parse(rawProf);
        sender = String(parsed?.nama || parsed?.name || '').trim();
      }
    } catch {}

    const uploadedMap: Record<string, string> = {};
    const reportsWithPhotos: SyncItem[] = [];
    for (const r of upserts) {
      const image = await preparePhoto(base, r);
      if (image && image !== r.image && (image.startsWith('/uploads/') || image.startsWith('http://') || image.startsWith('https://'))) {
        uploadedMap[String(r.id)] = image;
      }
      reportsWithPhotos.push({
        ...r,
        image,
        sender: r.sender || sender || undefined,
        ownerDevice: r.ownerDevice || deviceId,
      });
    }
    const { ok, data: json } = await fetchJsonWithTimeout(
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
    if (!ok || !json) return null;
    if (onUploadedImages && Object.keys(uploadedMap).length > 0) {
      try {
        onUploadedImages(uploadedMap);
      } catch {}
    }
    const rev = typeof json?.revision === 'number' ? json.revision : typeof json?.rev === 'number' ? json.rev : null;
    return rev;
  } catch {
    return null;
  }
}
