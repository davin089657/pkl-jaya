import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { getStoredToken, getStoredUser } from './auth';
import { getServerUrl } from './sync';

const NOTIFIED_LATE_IDS_KEY = 'admin_notified_late_ids';
const ADMIN_NOTIF_CHANNEL_ID = 'pkl-jaya-absensi';

if (Platform.OS !== 'web') {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {}
}

let notifyInFlight: Promise<void> | null = null;

export interface LateNotificationItem {
  id: string;
  sub: string;
  userName: string;
  userEmail: string | null;
  date: string;
  jamRealtimeMasuk: string;
  cutoff: string;
  lateMinutes: number;
  kegiatan: string;
  keterangan: string;
  isToday: boolean;
  read: boolean;
}

export interface AdminLateNotificationsResponse {
  cutoff: string;
  today: string;
  unreadCount: number;
  todayLateCount: number;
  todayUnreadCount: number;
  notifications: LateNotificationItem[];
}

export interface SecurityAlertItem {
  id: string;
  type: 'face_mismatch' | 'duplicate_face_enroll' | string;
  sub: string;
  userName: string;
  userEmail: string | null;
  matchedOwnerName?: string;
  similarity?: number;
  distance?: number;
  date: string;
  createdAt: string;
  read: boolean;
  message: string;
  captureUrl?: string | null;
}

export interface AdminSecurityAlertsResponse {
  unreadCount: number;
  alerts: SecurityAlertItem[];
}

export function formatLateDuration(lateMinutes: number): string {
  const mins = Math.max(1, Math.round(lateMinutes || 0));
  if (mins < 60) return `${mins} menit`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h} jam ${rem} menit` : `${h} jam`;
}

export async function fetchAdminLateNotifications(): Promise<AdminLateNotificationsResponse | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const user = await getStoredUser();
    if (!user || user.role !== 'admin') return null;
    const [base, token] = await Promise.all([getServerUrl(), getStoredToken()]);
    if (!base || !token) return null;
    const res = await fetch(`${base}/admin/notifications`, {
      method: 'GET',
      headers: { 'X-Auth-Token': token },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || !json.ok || !Array.isArray(json.notifications)) return null;
    return {
      cutoff: String(json.cutoff || '08:00'),
      today: String(json.today || ''),
      unreadCount: Number(json.unreadCount) || 0,
      todayLateCount: Number(json.todayLateCount) || 0,
      todayUnreadCount: Number(json.todayUnreadCount) || 0,
      notifications: json.notifications as LateNotificationItem[],
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function markAdminNotificationsRead(payload: {
  id?: string;
  ids?: string[];
  all?: boolean;
}): Promise<AdminLateNotificationsResponse | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const user = await getStoredUser();
    if (!user || user.role !== 'admin') return null;
    const [base, token] = await Promise.all([getServerUrl(), getStoredToken()]);
    if (!base || !token) return null;
    const res = await fetch(`${base}/admin/notifications/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        'X-Auth-Token': token,
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || !json.ok || !Array.isArray(json.notifications)) return null;
    return {
      cutoff: String(json.cutoff || '08:00'),
      today: String(json.today || ''),
      unreadCount: Number(json.unreadCount) || 0,
      todayLateCount: Number(json.todayLateCount) || 0,
      todayUnreadCount: Number(json.todayUnreadCount) || 0,
      notifications: json.notifications as LateNotificationItem[],
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Memicu notifikasi sistem (HP Android via expo-notifications / Browser Notification di Web)
 * untuk siswa yang baru terdeteksi telat masuk lewat dari jam 08:00 WIB hari ini.
 * Mencegah duplikasi lewat mutex in-flight dan penyimpanan ID di AsyncStorage (hanya saat terkirim).
 */
export async function notifyAdminOfNewLateArrivals(items: LateNotificationItem[]): Promise<void> {
  const candidates = items.filter((it) => it.isToday && !it.read);
  if (candidates.length === 0) return;

  if (notifyInFlight) {
    return notifyInFlight;
  }

  let run: Promise<void> | null = null;
  run = (async () => {
    try {
      const raw = await AsyncStorage.getItem(NOTIFIED_LATE_IDS_KEY);
      const notifiedList: string[] = raw ? JSON.parse(raw) : [];
      const notifiedSet = new Set(Array.isArray(notifiedList) ? notifiedList.map(String) : []);
      const fresh = candidates.filter((it) => !notifiedSet.has(it.id));
      if (fresh.length === 0) return;

      const title =
        fresh.length === 1
          ? `Siswa Telat Masuk (> ${fresh[0].cutoff})`
          : `${fresh.length} Siswa Telat Masuk (> ${fresh[0].cutoff})`;
      const body =
        fresh.length === 1
          ? `${fresh[0].userName} masuk pukul ${fresh[0].jamRealtimeMasuk} WIB (telat ${formatLateDuration(fresh[0].lateMinutes)}).`
          : `${fresh
              .slice(0, 3)
              .map((f) => `${f.userName} (${f.jamRealtimeMasuk})`)
              .join(', ')}${fresh.length > 3 ? ` dan ${fresh.length - 3} lainnya` : ''}.`;

      let delivered = false;
      if (Platform.OS !== 'web') {
        try {
          const perm = await Notifications.getPermissionsAsync();
          let granted = perm.status === 'granted';
          if (!granted) {
            const req = await Notifications.requestPermissionsAsync();
            granted = req.status === 'granted';
          }
          if (granted) {
            if (Platform.OS === 'android') {
              await Notifications.setNotificationChannelAsync(ADMIN_NOTIF_CHANNEL_ID, {
                name: 'Absensi & Peringatan PKL Jaya',
                importance: Notifications.AndroidImportance.HIGH,
                sound: 'default',
              }).catch(() => {});
            }
            await Notifications.scheduleNotificationAsync({
              content: { title, body, sound: true },
              trigger: null,
            });
            delivered = true;
          }
        } catch {}
      } else if (typeof window !== 'undefined' && 'Notification' in window) {
        try {
          const WebNotif = (window as any).Notification;
          if (WebNotif && WebNotif.permission === 'granted') {
            new WebNotif(title, { body });
            delivered = true;
          }
        } catch {}
      }

      if (delivered) {
        for (const f of fresh) notifiedSet.add(f.id);
        const nextArr = Array.from(notifiedSet).slice(-500);
        await AsyncStorage.setItem(NOTIFIED_LATE_IDS_KEY, JSON.stringify(nextArr)).catch(() => {});
      }
    } catch {} finally {
      if (notifyInFlight === run) {
        notifyInFlight = null;
      }
    }
  })();

  notifyInFlight = run;
  return run;
}

export async function fetchAdminSecurityAlerts(): Promise<AdminSecurityAlertsResponse | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const user = await getStoredUser();
    if (!user || user.role !== 'admin') return null;
    const [base, token] = await Promise.all([getServerUrl(), getStoredToken()]);
    if (!base || !token) return null;
    const res = await fetch(`${base}/admin/security-alerts`, {
      method: 'GET',
      headers: { 'X-Auth-Token': token },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || !json.ok || !Array.isArray(json.alerts)) return null;
    return {
      unreadCount: Number(json.unreadCount) || 0,
      alerts: json.alerts as SecurityAlertItem[],
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function markAdminSecurityAlertsRead(payload: {
  id?: string;
  all?: boolean;
}): Promise<AdminSecurityAlertsResponse | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const user = await getStoredUser();
    if (!user || user.role !== 'admin') return null;
    const [base, token] = await Promise.all([getServerUrl(), getStoredToken()]);
    if (!base || !token) return null;
    const res = await fetch(`${base}/admin/security-alerts/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        'X-Auth-Token': token,
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || !json.ok || !Array.isArray(json.alerts)) return null;
    return {
      unreadCount: Number(json.unreadCount) || 0,
      alerts: json.alerts as SecurityAlertItem[],
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
