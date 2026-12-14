import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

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
  username?: string | null;
  role?: string;
}

function getBaseServerUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
    return window.location.origin;
  }
  return 'https://pkljaya.my.id';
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
      'kegiatan_harian_custom',
      'kegiatan_harian_removed',
      'laporan_history',
      'kegiatan_harian_draft_photos',
    ]);
  } catch {}
  logoutListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export async function verifyIdTokenWithServer(idToken: string): Promise<{ user: GoogleUser; token: string } | null> {
  const res = await authPost(`${getBaseServerUrl()}/auth/google`, { idToken });
  if (res && res.ok && res.session) {
    return res.session as { user: GoogleUser; token: string };
  }
  return null;
}

export async function loginWithEmail(
  email: string,
  password: string
): Promise<{ ok: boolean; error?: string; session?: { user: GoogleUser; token: string } }> {
  return authPost(`${getBaseServerUrl()}/auth/login`, { email, password });
}

export async function registerWithEmail(
  email: string,
  password: string,
  name: string
): Promise<{ ok: boolean; error?: string; session?: { user: GoogleUser; token: string } }> {
  return authPost(`${getBaseServerUrl()}/auth/register`, { email, password, name });
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const token = await getStoredToken();
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(`${getBaseServerUrl()}/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        ...(token ? { 'X-Auth-Token': token } : {}),
      },
      body: JSON.stringify({ currentPassword, newPassword }),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
      return { ok: false, error: json?.error || 'Gagal mengganti password.' };
    }
    if (json.token) {
      await AsyncStorage.setItem(AUTH_TOKEN_KEY, json.token);
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Tidak dapat menghubungi server.' };
  }
}

async function authPost(url: string, payload: any): Promise<any> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok || !json.token || !json.user) {
      return { ok: false, error: json?.error || 'Terjadi kesalahan. Coba lagi.' };
    }
    await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(json.user));
    await AsyncStorage.setItem(AUTH_TOKEN_KEY, json.token);
    return { ok: true, session: { user: json.user as GoogleUser, token: json.token as string } };
  } catch {
    return { ok: false, error: 'Tidak dapat menghubungi server. Periksa koneksi.' };
  }
}
