import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as GoogleSignIn from '@react-native-google-signin/google-signin';

// ===== KONFIGURASI GOOGLE =====
// Isi dengan Google OAuth Client ID Anda (Google Cloud Console -> Credentials -> OAuth client ID)
// 1) Web application client ID (dipakai di web + sebagai webClientId di Android)
//    Authorized redirect URI: https://pkljaya.my.id
// 2) Android application client ID (package: com.itenas.aplikasimagang + SHA-1 release)
export const GOOGLE_WEB_CLIENT_ID = '149388158628-8bv9pk5jj7b0nmflcg56bcbundfhs3hn.apps.googleusercontent.com';
export const GOOGLE_ANDROID_CLIENT_ID = 'GANTI_DENGAN_ANDROID_CLIENT_ID_ANDA.apps.googleusercontent.com';

export const AUTH_USER_KEY = 'auth_google_user';
export const AUTH_TOKEN_KEY = 'auth_google_token';

type LogoutListener = () => void;
const logoutListeners = new Set<LogoutListener>();

export function onLogoutEvent(listener: LogoutListener): () => void {
  logoutListeners.add(listener);
  return () => logoutListeners.delete(listener);
}

export interface GoogleUser {
  sub: string;
  name: string;
  email: string | null;
  picture?: string | null;
  facePhotoUrl?: string | null;
  username?: string | null;
  role?: string;
}

export interface PendingFaceAuth {
  mode: 'enroll' | 'verify' | 'add_appearance' | 'attendance_verify' | 'session_enroll';
  pendingToken: string;
  user: GoogleUser;
}

export interface AttendanceFaceVerifyResult {
  ok: boolean;
  alreadyVerified?: boolean;
  keptArrivalTime?: boolean;
  date?: string;
  similarity?: number;
  distanceMeters?: number;
  radius?: number;
  locationName?: string;
  entry?: any;
  absensiEntries?: any[];
  code?: string;
  error?: string;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  code?: string;
  similarity?: number;
  session?: { user: GoogleUser; token: string };
  pendingFace?: PendingFaceAuth;
}

const LEGACY_GAS_URL =
  'https://script.google.com/macros/s/AKfycbz356nG-f5s2bA3q0_X12K6m9vN8pL4wR7yT2cV5bJ1xZ0dF9hG/exec';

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

function normalizeAuthBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return isLocalOrLanHost(trimmed) ? `http://${trimmed}` : `https://${trimmed}`;
}

function getDefaultBaseServerUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
    const { protocol, hostname, port, origin } = window.location;
    if (port === '8081' || port === '19006') {
      return `${protocol}//${hostname}:3000`;
    }
    return origin;
  }
  return 'https://pkljaya.my.id';
}

async function getBaseServerUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem('sync_server_url');
    const cleaned = saved ? saved.trim() : '';
    if (cleaned && cleaned !== LEGACY_GAS_URL) {
      return normalizeAuthBaseUrl(cleaned) || getDefaultBaseServerUrl();
    }
  } catch {}
  return getDefaultBaseServerUrl();
}

export async function getStoredUser(): Promise<GoogleUser | null> {
  try {
    const raw = await AsyncStorage.getItem(AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as GoogleUser) : null;
  } catch {
    return null;
  }
}

// Akun pemilik data awal (demo/seed hanya boleh tampil untuk akun ini)
export const OWNER_SUBS = ['110511364177762474318'];

export async function isOwnerUser(): Promise<boolean> {
  const user = await getStoredUser();
  return !!user && OWNER_SUBS.includes(user.sub);
}

export async function getStoredToken(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      AUTH_USER_KEY,
      AUTH_TOKEN_KEY,
      'absensi_excel_entries',
      'absensi_excel_profile',
      'absensi_custom_statuses',
      'profil_user',
      'geofence_recorded_date',
      'geofence_registered_region',
      'kegiatan_harian_custom',
      'kegiatan_harian_removed',
      'kegiatan_quick_templates_custom',
      'laporan_history',
      'kegiatan_harian_draft_photos',
      'admin_notified_late_ids',
    ]);
  } catch {}
  if (Platform.OS !== 'web') {
    try {
      await GoogleSignIn.GoogleSignin?.signOut?.();
    } catch {}
  }
  logoutListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export async function verifyIdTokenWithServer(idToken: string): Promise<AuthActionResult> {
  const base = await getBaseServerUrl();
  return authPost(`${base}/auth/google`, { idToken });
}

export async function loginWithEmail(email: string, password: string): Promise<AuthActionResult> {
  const base = await getBaseServerUrl();
  return authPost(`${base}/auth/login`, { email, password });
}

export async function registerWithEmail(
  email: string,
  password: string,
  name: string
): Promise<AuthActionResult> {
  const base = await getBaseServerUrl();
  return authPost(`${base}/auth/register`, { email, password, name });
}

export async function submitFaceAuth(
  mode: 'enroll' | 'verify' | 'add_appearance' | 'session_enroll',
  pendingToken: string,
  imageBase64: string,
  livenessBase64?: string,
  extraSamples?: string[]
): Promise<AuthActionResult> {
  if (mode === 'add_appearance') {
    const res = await addFaceAlternateAppearance(imageBase64, livenessBase64);
    const currentUser = await getStoredUser();
    const currentToken = await getStoredToken();
    if (!res.ok) {
      return { ok: false, error: res.error, code: res.code, similarity: res.similarity };
    }
    return {
      ok: true,
      similarity: res.similarity,
      session: currentUser && currentToken ? { user: currentUser, token: currentToken } : undefined,
    };
  }
  if (mode === 'session_enroll') {
    const res = await enrollFaceInSession(imageBase64, livenessBase64, extraSamples);
    const currentUser = await getStoredUser();
    const currentToken = await getStoredToken();
    if (!res.ok) {
      return { ok: false, error: res.error, code: res.code };
    }
    return {
      ok: true,
      session: currentUser && currentToken ? { user: currentUser, token: currentToken } : undefined,
    };
  }
  const endpoint = mode === 'enroll' ? '/auth/face/enroll' : '/auth/face/verify';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 35000);
  try {
    const base = await getBaseServerUrl();
    const res = await fetch(`${base}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        'X-Auth-Token': pendingToken,
      },
      body: JSON.stringify({
        imageBase64,
        ...(livenessBase64 ? { livenessBase64 } : {}),
        ...(extraSamples && extraSamples.length > 0 ? { samples: extraSamples } : {}),
      }),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok || !json.token || !json.user) {
      return {
        ok: false,
        error: json?.error || 'Verifikasi wajah gagal. Silakan coba lagi.',
        code: json?.code,
        similarity: typeof json?.similarity === 'number' ? json.similarity : undefined,
      };
    }
    await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(json.user));
    await AsyncStorage.setItem(AUTH_TOKEN_KEY, json.token);
    return {
      ok: true,
      similarity: typeof json.similarity === 'number' ? json.similarity : undefined,
      session: { user: json.user as GoogleUser, token: json.token as string },
    };
  } catch {
    return { ok: false, error: 'Koneksi ke server terputus saat memverifikasi wajah. Coba lagi.' };
  } finally {
    clearTimeout(t);
  }
}

export async function getFaceIdStatus(): Promise<{
  ok: boolean;
  enrolled: boolean;
  sampleCount: number;
  facePhotoUrl: string | null;
}> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const token = await getStoredToken();
    if (!token) return { ok: false, enrolled: false, sampleCount: 0, facePhotoUrl: null };
    const base = await getBaseServerUrl();
    const res = await fetch(`${base}/auth/face/status`, {
      method: 'GET',
      headers: { 'X-Auth-Token': token },
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return { ok: false, enrolled: false, sampleCount: 0, facePhotoUrl: null };
    }
    const facePhotoUrl =
      typeof json.facePhotoUrl === 'string' && json.facePhotoUrl.trim() ? json.facePhotoUrl : null;
    // Sinkronkan foto pendaftaran wajah pertama ke cache user lokal hanya jika sesi masih sama
    try {
      if ((await getStoredToken()) === token) {
        const stored = await getStoredUser();
        if (stored && (stored.facePhotoUrl || null) !== facePhotoUrl) {
          await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify({ ...stored, facePhotoUrl }));
        }
      }
    } catch {}
    return {
      ok: true,
      enrolled: !!json.enrolled,
      sampleCount: Number(json.sampleCount || 0),
      facePhotoUrl,
    };
  } catch {
    return { ok: false, enrolled: false, sampleCount: 0, facePhotoUrl: null };
  } finally {
    clearTimeout(t);
  }
}

export async function addFaceAlternateAppearance(
  imageBase64: string,
  livenessBase64?: string
): Promise<{ ok: boolean; sampleCount?: number; similarity?: number; code?: string; error?: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const token = await getStoredToken();
    if (!token) return { ok: false, error: 'Sesi login tidak ditemukan.' };
    const base = await getBaseServerUrl();
    const res = await fetch(`${base}/auth/face/add-appearance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        'X-Auth-Token': token,
      },
      body: JSON.stringify({
        imageBase64,
        ...(livenessBase64 ? { livenessBase64 } : {}),
      }),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return {
        ok: false,
        error: json?.error || 'Gagal menambahkan tampilan alternatif wajah.',
        code: json?.code,
        similarity: typeof json?.similarity === 'number' ? json.similarity : undefined,
      };
    }
    return {
      ok: true,
      sampleCount: Number(json.sampleCount || 0),
      similarity: typeof json.similarity === 'number' ? json.similarity : undefined,
    };
  } catch {
    return { ok: false, error: 'Koneksi ke server terputus. Coba lagi.' };
  } finally {
    clearTimeout(t);
  }
}

export async function enrollFaceInSession(
  imageBase64: string,
  livenessBase64?: string,
  extraSamples?: string[]
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 35000);
  try {
    const token = await getStoredToken();
    if (!token) return { ok: false, error: 'Sesi login tidak ditemukan.' };
    const base = await getBaseServerUrl();
    const res = await fetch(`${base}/auth/face/enroll-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        'X-Auth-Token': token,
      },
      body: JSON.stringify({
        imageBase64,
        ...(livenessBase64 ? { livenessBase64 } : {}),
        ...(extraSamples && extraSamples.length > 0 ? { samples: extraSamples } : {}),
      }),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return {
        ok: false,
        error: json?.error || 'Gagal mendaftarkan wajah.',
        code: json?.code,
      };
    }
    if (typeof json.facePhotoUrl === 'string' && json.facePhotoUrl.trim()) {
      try {
        if ((await getStoredToken()) === token) {
          const stored = await getStoredUser();
          if (stored) {
            await AsyncStorage.setItem(
              AUTH_USER_KEY,
              JSON.stringify({ ...stored, facePhotoUrl: json.facePhotoUrl })
            );
          }
        }
      } catch {}
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Koneksi ke server terputus. Coba lagi.' };
  } finally {
    clearTimeout(t);
  }
}

export async function verifyAttendanceWithFace(payload: {
  imageBase64: string;
  livenessBase64?: string;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  clientDate: string;
}): Promise<AttendanceFaceVerifyResult> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 35000);
  try {
    const token = await getStoredToken();
    if (!token) return { ok: false, error: 'Sesi login tidak ditemukan. Silakan masuk ulang.' };
    const base = await getBaseServerUrl();
    const res = await fetch(`${base}/attendance/verify-face`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        'X-Auth-Token': token,
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return {
        ok: false,
        error: json?.error || 'Verifikasi wajah absensi gagal. Silakan coba lagi.',
        code: json?.code,
        similarity: typeof json?.similarity === 'number' ? json.similarity : undefined,
        distanceMeters: typeof json?.distanceMeters === 'number' ? json.distanceMeters : undefined,
        radius: typeof json?.radius === 'number' ? json.radius : undefined,
      };
    }
    // Perbarui cache lokal absensi hanya jika sesi masih sama, tanpa menimpa entri offline yang belum tersinkron
    let mergedEntries: any[] | undefined = Array.isArray(json.absensiEntries)
      ? json.absensiEntries
      : undefined;
    if ((await getStoredToken()) === token) {
      if (mergedEntries) {
        try {
          const rawLocal = await AsyncStorage.getItem('absensi_excel_entries');
          const localList = rawLocal ? JSON.parse(rawLocal) : [];
          if (Array.isArray(localList) && localList.length > 0) {
            const byKey = new Map<string, any>();
            for (const e of localList) {
              if (e && (e.date || e.id)) byKey.set(e.date ? `d:${e.date}` : `id:${e.id}`, e);
            }
            for (const s of mergedEntries) {
              if (s && (s.date || s.id)) {
                const key = s.date ? `d:${s.date}` : `id:${s.id}`;
                const prev = byKey.get(key);
                byKey.set(key, {
                  ...s,
                  kegiatan: s.kegiatan || prev?.kegiatan || '',
                  keterangan: s.keterangan || prev?.keterangan || '',
                });
              }
            }
            mergedEntries = Array.from(byKey.values());
          }
        } catch {}
        await AsyncStorage.setItem('absensi_excel_entries', JSON.stringify(mergedEntries)).catch(() => {});
      }
      if (typeof json.date === 'string' && json.date) {
        await AsyncStorage.setItem('geofence_recorded_date', json.date).catch(() => {});
      }
    }
    return {
      ok: true,
      alreadyVerified: !!json.alreadyVerified,
      keptArrivalTime: !!json.keptArrivalTime,
      date: json.date,
      similarity: typeof json.similarity === 'number' ? json.similarity : undefined,
      distanceMeters: typeof json.distanceMeters === 'number' ? json.distanceMeters : undefined,
      locationName: typeof json.locationName === 'string' ? json.locationName : undefined,
      entry: json.entry,
      absensiEntries: mergedEntries,
    };
  } catch {
    return { ok: false, error: 'Koneksi ke server terputus saat memverifikasi absensi. Coba lagi.' };
  } finally {
    clearTimeout(t);
  }
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const token = await getStoredToken();
    const base = await getBaseServerUrl();
    const res = await fetch(`${base}/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        ...(token ? { 'X-Auth-Token': token } : {}),
      },
      body: JSON.stringify({ currentPassword, newPassword }),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return { ok: false, error: json?.error || 'Gagal mengganti password.' };
    }
    if (json.token && (await getStoredToken()) === token) {
      await AsyncStorage.setItem(AUTH_TOKEN_KEY, json.token);
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Tidak dapat menghubungi server.' };
  } finally {
    clearTimeout(t);
  }
}

async function authPost(url: string, payload: any): Promise<AuthActionResult> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok || !json.user) {
      return { ok: false, error: json?.error || 'Terjadi kesalahan. Coba lagi.' };
    }
    // Peserta wajib menyelesaikan tahap daftar/verifikasi wajah sebelum token sesi penuh diterbitkan
    if (json.requiresFaceVerification && json.pendingToken) {
      return {
        ok: true,
        pendingFace: {
          mode: json.faceMode === 'verify' ? 'verify' : 'enroll',
          pendingToken: String(json.pendingToken),
          user: json.user as GoogleUser,
        },
      };
    }
    if (!json.token) {
      return { ok: false, error: json?.error || 'Sesi login tidak valid.' };
    }
    await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(json.user));
    await AsyncStorage.setItem(AUTH_TOKEN_KEY, json.token);
    return { ok: true, session: { user: json.user as GoogleUser, token: json.token as string } };
  } catch {
    return { ok: false, error: 'Tidak dapat menghubungi server. Periksa koneksi.' };
  } finally {
    clearTimeout(t);
  }
}
