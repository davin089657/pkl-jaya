import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import { fetchGeofenceSettings, fetchAppData, pushAppData, GeofenceSettings } from './sync';
import { getStoredUser } from './auth';

const ENTRIES_KEY = 'absensi_excel_entries';
export const GEOFENCE_DONE_DATE_KEY = 'geofence_recorded_date';
export const GEOFENCE_TASK_NAME = 'PKL_JAYA_BACKGROUND_GEOFENCE';
const GEOFENCE_REGION_KEY = 'geofence_registered_region';

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

export type GeoCheckStatus = 'idle' | 'checking' | 'inside' | 'outside' | 'denied' | 'services_off' | 'error';
export type BgGeofenceState = 'unsupported' | 'active' | 'permission_needed' | 'no_config' | 'admin' | 'error';

export type LocationPositionResult =
  | { ok: true; latitude: number; longitude: number }
  | { ok: false; reason: 'denied' | 'services_off' | 'error'; canAskAgain?: boolean };

/**
 * Ambil posisi GPS secara aman di Web maupun Android/iOS APK:
 * - Web: langsung memakai navigator.geolocation (menghindari bug navigator.permissions.query di Safari/WebView)
 *   serta fallback akurasi standar jika highAccuracy timeout di dalam ruangan.
 * - Native: cek status GPS HP (hasServicesEnabledAsync), minta izin foreground dengan info canAskAgain,
 *   serta fallback ke getLastKnownPositionAsync jika getCurrentPositionAsync timeout.
 */
export async function getLocationPositionSafe(): Promise<LocationPositionResult> {
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return { ok: false, reason: 'services_off', canAskAgain: false };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            ok: true,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          }),
        (err) => {
          if (err && err.code === 1) {
            resolve({ ok: false, reason: 'denied', canAskAgain: false });
            return;
          }
          // Fallback akurasi standar untuk perangkat indoor / laptop
          navigator.geolocation.getCurrentPosition(
            (pos2) =>
              resolve({
                ok: true,
                latitude: pos2.coords.latitude,
                longitude: pos2.coords.longitude,
              }),
            (err2) => {
              resolve({
                ok: false,
                reason: err2 && err2.code === 1 ? 'denied' : 'error',
                canAskAgain: false,
              });
            },
            { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
          );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
      );
    });
  }

  try {
    const servicesOn = await Location.hasServicesEnabledAsync().catch(() => true);
    if (!servicesOn) {
      return { ok: false, reason: 'services_off', canAskAgain: true };
    }
    const currentPerm = await Location.getForegroundPermissionsAsync();
    let finalPerm = currentPerm;
    if (currentPerm.status !== 'granted') {
      finalPerm = await Location.requestForegroundPermissionsAsync();
    }
    if (finalPerm.status !== 'granted') {
      return {
        ok: false,
        reason: 'denied',
        canAskAgain: finalPerm.canAskAgain,
      };
    }
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      return { ok: true, latitude: pos.coords.latitude, longitude: pos.coords.longitude };
    } catch {
      const last = await Location.getLastKnownPositionAsync({ maxAge: 120000 }).catch(() => null);
      if (last) {
        return { ok: true, latitude: last.coords.latitude, longitude: last.coords.longitude };
      }
      return { ok: false, reason: 'error', canAskAgain: true };
    }
  } catch {
    return { ok: false, reason: 'error', canAskAgain: true };
  }
}

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isWeekendISO(iso: string): boolean {
  if (!iso || !iso.includes('-')) return false;
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  if (isNaN(y) || isNaN(m) || isNaN(d)) return false;
  const day = new Date(y, m - 1, d).getDay();
  return day === 0 || day === 6;
}

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Jam statik: Senin-Kamis masuk 07:30 keluar 16:30, Jum'at keluar 15:30
export function getStaticTimes(iso: string): { masuk: string; keluar: string } {
  if (!iso || !iso.includes('-')) return { masuk: '07:30', keluar: '16:30' };
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  if (day >= 1 && day <= 4) return { masuk: '07:30', keluar: '16:30' };
  if (day === 5) return { masuk: '07:30', keluar: '15:30' };
  return { masuk: '07:30', keluar: '16:30' };
}

/**
 * Catat kehadiran realtime hari ini (maksimal 1 kali per hari, tetap berjalan meski profil belum diisi).
 */
async function recordPresenceOnceToday(notifyUser: boolean): Promise<{
  updated: boolean;
  hhmm?: string;
  entries?: any[];
  rev?: number;
}> {
  const user = await getStoredUser();
  if (!user || user.role === 'admin') {
    return { updated: false };
  }

  const iso = todayISO();
  // Sabtu & Minggu otomatis libur — tidak mencatat absensi geofence
  if (isWeekendISO(iso)) {
    return { updated: false };
  }
  const [doneDate, rawEntries] = await Promise.all([
    AsyncStorage.getItem(GEOFENCE_DONE_DATE_KEY),
    AsyncStorage.getItem(ENTRIES_KEY),
  ]);
  let list: any[] = rawEntries ? JSON.parse(rawEntries) : [];
  // Jika cache lokal masih kosong (mis. baru login di perangkat/browser baru), tarik data server dulu agar tidak pernah menimpa riwayat lama
  if (list.length === 0) {
    const remote = await fetchAppData().catch(() => null);
    if (remote && Array.isArray(remote.absensiEntries) && remote.absensiEntries.length > 0) {
      list = remote.absensiEntries;
      await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(list)).catch(() => {});
    }
  }
  const existing = list.find((e) => e.date === iso);
  const alreadyDoneToday =
    doneDate === iso ||
    (existing && ((existing.status ?? 'masuk') !== 'masuk' || Boolean(existing.jamRealtimeMasuk)));

  if (alreadyDoneToday) {
    if (doneDate !== iso && existing?.jamRealtimeMasuk) {
      await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
    }
    return { updated: false };
  }

  const nowTime = new Date();
  const hhmm = `${pad(nowTime.getHours())}:${pad(nowTime.getMinutes())}`;

  let nextList: any[] | null = null;
  if (existing) {
    const status = existing.status ?? 'masuk';
    if (status === 'masuk' && !existing.jamRealtimeMasuk) {
      nextList = list.map((e) => (e.id === existing.id ? { ...e, jamRealtimeMasuk: hhmm } : e));
    }
  } else {
    const times = getStaticTimes(iso);
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: iso,
      status: 'masuk',
      jamStatikMasuk: times.masuk,
      jamRealtimeMasuk: hhmm,
      jamKeluar: times.keluar,
      kegiatan: '',
      keterangan: '',
    };
    nextList = [entry, ...list];
  }

  if (!nextList) {
    await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
    return { updated: false };
  }

  await Promise.all([
    AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(nextList)),
    AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso),
  ]);

  const res = await pushAppData({ absensiEntries: nextList }).catch(() => null);
  const finalList =
    res && Array.isArray(res.absensiEntries) && res.absensiEntries.length > 0 ? res.absensiEntries : nextList;
  if (finalList !== nextList) {
    await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(finalList)).catch(() => {});
  }

  if (notifyUser && Platform.OS !== 'web') {
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Absensi Magang Tercatat Otomatis',
          body: `Jam kedatangan realtime Anda (${hhmm} WIB) sudah tercatat di lokasi magang.`,
          sound: true,
        },
        trigger: null,
      });
    } catch {}
  }

  return {
    updated: true,
    hhmm,
    entries: finalList,
    rev: res && typeof res.rev === 'number' ? res.rev : undefined,
  };
}

// Daftarkan Background Geofencing Task di top-level (Android & iOS APK/Native)
if (Platform.OS !== 'web') {
  try {
    if (!TaskManager.isTaskDefined(GEOFENCE_TASK_NAME)) {
      TaskManager.defineTask(GEOFENCE_TASK_NAME, async ({ data, error }) => {
        if (error || !data) return;
        const { eventType } = data as {
          eventType: Location.GeofencingEventType;
          region: Location.LocationRegion;
        };
        if (eventType === Location.GeofencingEventType.Enter) {
          await recordPresenceOnceToday(true).catch(() => {});
        }
      });
    }
  } catch {}
}

/**
 * Daftarkan/perbarui area background geofencing OS (Android/iOS) agar absen tetap tercatat
 * otomatis saat peserta masuk area magang meskipun aplikasi sedang tertutup.
 */
export async function syncBackgroundGeofenceRegistration(
  requestInteractivePermission = false
): Promise<{ state: BgGeofenceState; radius?: number }> {
  if (Platform.OS === 'web') {
    return { state: 'unsupported' };
  }
  try {
    const user = await getStoredUser();
    if (!user || user.role === 'admin') {
      const running = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false);
      if (running) {
        await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
      }
      return { state: 'admin' };
    }

    const cfg = await fetchGeofenceSettings();
    if (!cfg || !Number.isFinite(cfg.lat) || !Number.isFinite(cfg.lng)) {
      return { state: 'no_config' };
    }

    const fg = requestInteractivePermission
      ? await Location.requestForegroundPermissionsAsync()
      : await Location.getForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      return { state: 'permission_needed' };
    }

    const bg = requestInteractivePermission
      ? await Location.requestBackgroundPermissionsAsync()
      : await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') {
      return { state: 'permission_needed' };
    }

    // Android Geofencing API merekomendasikan radius minimal ~50m agar stabil di latar belakang
    const effectiveRadius = Math.max(50, Math.round(cfg.radius || 150));
    const regionSignature = `${cfg.lat.toFixed(6)},${cfg.lng.toFixed(6)},${effectiveRadius}`;
    const [alreadyStarted, lastSignature] = await Promise.all([
      Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false),
      AsyncStorage.getItem(GEOFENCE_REGION_KEY).catch(() => null),
    ]);

    if (!alreadyStarted || lastSignature !== regionSignature) {
      if (alreadyStarted) {
        await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
      }
      await Location.startGeofencingAsync(GEOFENCE_TASK_NAME, [
        {
          identifier: 'pkl-jaya-office',
          latitude: cfg.lat,
          longitude: cfg.lng,
          radius: effectiveRadius,
          notifyOnEnter: true,
          notifyOnExit: false,
        },
      ]);
      await AsyncStorage.setItem(GEOFENCE_REGION_KEY, regionSignature).catch(() => {});
    }

    return { state: 'active', radius: effectiveRadius };
  } catch {
    return { state: 'error' };
  }
}

let inFlightCheck: Promise<{ status: GeoCheckStatus; updated: boolean; entries?: any[]; rev?: number }> | null = null;

/**
 * Deteksi lokasi geofence foreground (saat membuka Web/APK) & catat jam realtime 1x per hari.
 */
export async function checkAndRecordGeofencePresence(
  geofenceOverride?: GeofenceSettings | null
): Promise<{ status: GeoCheckStatus; updated: boolean; entries?: any[]; rev?: number }> {
  if (inFlightCheck) return inFlightCheck;

  inFlightCheck = (async () => {
    try {
      const user = await getStoredUser();
      if (!user || user.role === 'admin') {
        return { status: 'idle' as GeoCheckStatus, updated: false };
      }

      // Geofence sehari cukup 1 kali; Sabtu & Minggu otomatis libur tanpa cek GPS
      const iso = todayISO();
      if (isWeekendISO(iso)) {
        return { status: 'idle' as GeoCheckStatus, updated: false };
      }
      const [doneDate, rawEntries] = await Promise.all([
        AsyncStorage.getItem(GEOFENCE_DONE_DATE_KEY),
        AsyncStorage.getItem(ENTRIES_KEY),
      ]);
      const list: any[] = rawEntries ? JSON.parse(rawEntries) : [];
      const existing = list.find((e) => e.date === iso);
      const alreadyDoneToday =
        doneDate === iso ||
        (existing && ((existing.status ?? 'masuk') !== 'masuk' || Boolean(existing.jamRealtimeMasuk)));
      if (alreadyDoneToday) {
        if (doneDate !== iso && existing?.jamRealtimeMasuk) {
          await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        }
        return { status: 'inside' as GeoCheckStatus, updated: false };
      }

      const cfg = geofenceOverride ?? (await fetchGeofenceSettings());
      if (!cfg) {
        return { status: 'idle' as GeoCheckStatus, updated: false };
      }

      const loc = await getLocationPositionSafe();
      if (!loc.ok) {
        return { status: loc.reason as GeoCheckStatus, updated: false };
      }

      const dist = distanceMeters(loc.latitude, loc.longitude, cfg.lat, cfg.lng);
      const inside = dist <= cfg.radius;
      if (!inside) {
        return { status: 'outside' as GeoCheckStatus, updated: false };
      }

      const result = await recordPresenceOnceToday(false);
      return {
        status: 'inside' as GeoCheckStatus,
        updated: result.updated,
        entries: result.entries,
        rev: result.rev,
      };
    } catch {
      return { status: 'error' as GeoCheckStatus, updated: false };
    } finally {
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
}
