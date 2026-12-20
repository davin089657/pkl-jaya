import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import { fetchGeofenceList, fetchGeofenceListSafe, fetchAppData, pushAppData, GeofenceSettings, GeofenceZone } from './sync';
import { getStoredUser, onLogoutEvent } from './auth';

const ENTRIES_KEY = 'absensi_excel_entries';
export const GEOFENCE_DONE_DATE_KEY = 'geofence_recorded_date';
export const GEOFENCE_TASK_NAME = 'PKL_JAYA_BACKGROUND_GEOFENCE';
const GEOFENCE_REGION_KEY = 'geofence_registered_region';
const NOTIF_CHANNEL_ID = 'pkl-jaya-absensi';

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

async function ensureAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(NOTIF_CHANNEL_ID, {
      name: 'Absensi & Peringatan PKL Jaya',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    });
  } catch {}
}

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

export type GeoCheckStatus = 'idle' | 'checking' | 'inside' | 'outside' | 'denied' | 'services_off' | 'error';
export type BgGeofenceState = 'unsupported' | 'active' | 'permission_needed' | 'no_config' | 'admin' | 'error';

export type LocationPositionResult =
  | { ok: true; latitude: number; longitude: number; accuracy?: number }
  | { ok: false; reason: 'denied' | 'services_off' | 'error'; canAskAgain?: boolean };

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('LOCATION_TIMEOUT')), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export interface MultiGeofenceMatch {
  inside: boolean;
  matchedZone: GeofenceZone | null;
  distanceMeters: number;
  nearestZone: GeofenceZone | null;
  nearestDistanceMeters: number;
}

export function findBestGeofenceMatch(
  lat: number,
  lng: number,
  zones: GeofenceZone[],
  accuracyMeters?: number
): MultiGeofenceMatch {
  let matchedZone: GeofenceZone | null = null;
  let matchedDist = Infinity;
  let nearestZone: GeofenceZone | null = null;
  let nearestDist = Infinity;
  for (const z of zones) {
    const dist = Math.round(distanceMeters(lat, lng, z.lat, z.lng));
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestZone = z;
    }
    if (isWithinGeofence(dist, z.radius, accuracyMeters) && dist < matchedDist) {
      matchedDist = dist;
      matchedZone = z;
    }
  }
  if (matchedZone) {
    return {
      inside: true,
      matchedZone,
      distanceMeters: matchedDist,
      nearestZone,
      nearestDistanceMeters: nearestDist,
    };
  }
  return {
    inside: false,
    matchedZone: null,
    distanceMeters: Number.isFinite(nearestDist) ? nearestDist : 0,
    nearestZone,
    nearestDistanceMeters: Number.isFinite(nearestDist) ? nearestDist : 0,
  };
}

/**
 * Toleransi jitter GPS dalam ruangan (maks +30m dari setengah akurasi perangkat),
 * diselaraskan persis dengan validasi geofence di sisi server.
 */
export function isWithinGeofence(distMeters: number, radiusMeters: number, accuracyMeters?: number): boolean {
  const tolerance =
    typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0
      ? Math.min(30, Math.round(accuracyMeters * 0.5))
      : 0;
  return distMeters <= radiusMeters + tolerance;
}

/**
 * Ambil posisi GPS secara aman & anti-hang di Web maupun Android/iOS APK:
 * - Web: navigator.geolocation highAccuracy lalu fallback akurasi standar untuk indoor/laptop.
 * - Native: cek GPS aktif & izin foreground (hanya meminta popup izin bila interactive=true),
 *   lalu coba High (5.5s) -> Balanced (5s) -> Low (4s) -> fallback getLastKnownPositionAsync (hingga 10 menit).
 */
export async function getLocationPositionSafe(interactive = true): Promise<LocationPositionResult> {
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
            accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : undefined,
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
                accuracy: typeof pos2.coords.accuracy === 'number' ? pos2.coords.accuracy : undefined,
              }),
            (err2) => {
              resolve({
                ok: false,
                reason: err2 && err2.code === 1 ? 'denied' : 'error',
                canAskAgain: false,
              });
            },
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
          );
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    });
  }

  try {
    const servicesOn = await withTimeout(Location.hasServicesEnabledAsync(), 4000).catch(() => true);
    if (!servicesOn) {
      return { ok: false, reason: 'services_off', canAskAgain: true };
    }
    const currentPerm = await Location.getForegroundPermissionsAsync();
    let finalPerm = currentPerm;
    if (currentPerm.status !== 'granted' && interactive) {
      finalPerm = await Location.requestForegroundPermissionsAsync();
    }
    if (finalPerm.status !== 'granted') {
      return {
        ok: false,
        reason: 'denied',
        canAskAgain: finalPerm.canAskAgain,
      };
    }

    // Coba bertahap dengan timeout tegas agar tidak pernah macet di dalam ruangan beton/bandara
    const attempts: Array<{ accuracy: Location.Accuracy; timeoutMs: number }> = [
      { accuracy: Location.Accuracy.High, timeoutMs: 5500 },
      { accuracy: Location.Accuracy.Balanced, timeoutMs: 5000 },
      { accuracy: Location.Accuracy.Low, timeoutMs: 4000 },
    ];
    for (const attempt of attempts) {
      try {
        const pos = await withTimeout(
          Location.getCurrentPositionAsync({ accuracy: attempt.accuracy }),
          attempt.timeoutMs
        );
        if (pos?.coords) {
          return {
            ok: true,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : undefined,
          };
        }
      } catch {}
    }

    const last = await withTimeout(
      Location.getLastKnownPositionAsync({ maxAge: 600000 }),
      3000
    ).catch(() => null);
    if (last?.coords) {
      return {
        ok: true,
        latitude: last.coords.latitude,
        longitude: last.coords.longitude,
        accuracy: typeof last.coords.accuracy === 'number' ? last.coords.accuracy : undefined,
      };
    }
    return { ok: false, reason: 'error', canAskAgain: true };
  } catch {
    return { ok: false, reason: 'error', canAskAgain: true };
  }
}

function getWibDateParts(baseDate: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
} {
  // WIB selalu UTC+7 tanpa DST — konsisten dengan waktu WIB di sisi server
  const wib = new Date(baseDate.getTime() + 7 * 60 * 60 * 1000);
  return {
    year: wib.getUTCFullYear(),
    month: wib.getUTCMonth() + 1,
    day: wib.getUTCDate(),
    hours: wib.getUTCHours(),
    minutes: wib.getUTCMinutes(),
  };
}

export function todayISO(): string {
  const { year, month, day } = getWibDateParts();
  return `${year}-${pad(month)}-${pad(day)}`;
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
 * Muat daftar absensi lokal + tarik dari server jika entri hari ini belum ada di cache lokal,
 * agar perpindahan akun (mis. Admin -> Logout -> User) atau perangkat baru tidak pernah
 * menimpa riwayat lama maupun terkunci oleh flag tanggal usang.
 */
async function loadFreshEntriesForToday(iso: string): Promise<any[]> {
  let list: any[] = [];
  try {
    const rawEntries = await AsyncStorage.getItem(ENTRIES_KEY);
    const parsed = rawEntries ? JSON.parse(rawEntries) : [];
    list = Array.isArray(parsed) ? parsed : [];
  } catch {
    list = [];
  }
  const hasTodayLocally = list.some((e) => e && e.date === iso);
  if (list.length === 0 || !hasTodayLocally) {
    const remote = await fetchAppData().catch(() => null);
    if (remote && Array.isArray(remote.absensiEntries) && remote.absensiEntries.length > 0) {
      const byKey = new Map<string, any>();
      for (const e of list) {
        if (e && (e.date || e.id)) byKey.set(e.date ? `d:${e.date}` : `id:${e.id}`, e);
      }
      for (const r of remote.absensiEntries) {
        if (r && (r.date || r.id)) {
          const key = r.date ? `d:${r.date}` : `id:${r.id}`;
          const prev = byKey.get(key);
          byKey.set(key, {
            ...r,
            kegiatan: r.kegiatan || prev?.kegiatan || '',
            keterangan: r.keterangan || prev?.keterangan || '',
          });
        }
      }
      list = Array.from(byKey.values());
      await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(list)).catch(() => {});
    }
  }
  return list;
}

let recordInFlightPromise: Promise<{
  updated: boolean;
  hhmm?: string;
  entries?: any[];
  rev?: number;
}> | null = null;

/**
 * Catat kehadiran realtime hari ini (maksimal 1 kali per hari, tetap berjalan meski profil belum diisi).
 */
async function recordPresenceOnceToday(notifyUser: boolean): Promise<{
  updated: boolean;
  hhmm?: string;
  entries?: any[];
  rev?: number;
}> {
  if (recordInFlightPromise) {
    return recordInFlightPromise;
  }

  let runPromise: Promise<{
    updated: boolean;
    hhmm?: string;
    entries?: any[];
    rev?: number;
  }> | null = null;

  runPromise = (async () => {
    try {
      const user = await getStoredUser();
      if (!user || user.role === 'admin') {
        return { updated: false };
      }

      const iso = todayISO();
      // Sabtu & Minggu otomatis libur — tidak mencatat absensi geofence
      if (isWeekendISO(iso)) {
        return { updated: false };
      }
      const list = await loadFreshEntriesForToday(iso);
      const existing = list.find((e) => e && e.date === iso);
      const alreadyDoneToday = Boolean(
        existing && ((existing.status ?? 'masuk') !== 'masuk' || Boolean(existing.jamRealtimeMasuk))
      );

      if (alreadyDoneToday) {
        if ((await getStoredUser())?.sub === user.sub) {
          await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        }
        return { updated: false, entries: list };
      }

      const wib = getWibDateParts();
      const hhmm = `${pad(wib.hours)}:${pad(wib.minutes)}`;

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
        if ((await getStoredUser())?.sub === user.sub) {
          await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        }
        return { updated: false, entries: list };
      }

      // Pastikan akun tidak berpindah saat proses async berjalan
      if ((await getStoredUser())?.sub !== user.sub) {
        return { updated: false };
      }

      await Promise.all([
        AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(nextList)),
        AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso),
      ]);

      const res = await pushAppData({ absensiEntries: nextList }).catch(() => null);
      if ((await getStoredUser())?.sub !== user.sub) {
        return { updated: false };
      }
      const finalList =
        res && Array.isArray(res.absensiEntries) && res.absensiEntries.length > 0 ? res.absensiEntries : nextList;
      if (finalList !== nextList) {
        await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(finalList)).catch(() => {});
      }

      if (notifyUser && Platform.OS !== 'web') {
        try {
          const perm = await Notifications.getPermissionsAsync();
          if (perm.status === 'granted') {
            await ensureAndroidNotificationChannel();
            await Notifications.scheduleNotificationAsync({
              content: {
                title: 'Absensi Magang Tercatat Otomatis',
                body: `Jam kedatangan realtime Anda (${hhmm} WIB) sudah tercatat di lokasi magang.`,
                sound: true,
              },
              trigger: null,
            });
          }
        } catch {}
      }

      return {
        updated: true,
        hhmm,
        entries: finalList,
        rev: res && typeof res.rev === 'number' ? res.rev : undefined,
      };
    } finally {
      if (recordInFlightPromise === runPromise) {
        recordInFlightPromise = null;
      }
    }
  })();

  recordInFlightPromise = runPromise;
  return runPromise;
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
 * Daftarkan/perbarui seluruh area background geofencing OS (Android/iOS) — mis. Kantor 50m, Terminal 100m, dst.
 * agar absen tetap tercatat otomatis saat peserta masuk salah satu lokasi magang meskipun aplikasi tertutup.
 */
export async function syncBackgroundGeofenceRegistration(
  requestInteractivePermission = false
): Promise<{ state: BgGeofenceState; radius?: number; zoneCount?: number }> {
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
      await AsyncStorage.removeItem(GEOFENCE_REGION_KEY).catch(() => {});
      return { state: user?.role === 'admin' ? 'admin' : 'unsupported' };
    }

    const zonesRes = await fetchGeofenceListSafe();
    if (!zonesRes.ok) {
      return { state: 'error' };
    }
    const zones = zonesRes.zones;
    if (!zones.length) {
      const running = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false);
      if (running) {
        await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
      }
      await AsyncStorage.removeItem(GEOFENCE_REGION_KEY).catch(() => {});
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

    // Daftarkan semua zona sekaligus (maks 20 titik sesuai batas OS) dengan radius masing-masing (min 50m untuk OS)
    const regions = zones.slice(0, 20).map((z, idx) => ({
      identifier: `pkl-jaya-${z.id || idx + 1}`,
      latitude: z.lat,
      longitude: z.lng,
      radius: Math.max(50, Math.round(z.radius || 150)),
      notifyOnEnter: true,
      notifyOnExit: false,
    }));
    const regionSignature = regions
      .map((r) => `${r.identifier}:${r.latitude.toFixed(6)},${r.longitude.toFixed(6)},${r.radius}`)
      .join('|');
    const [alreadyStarted, lastSignature] = await Promise.all([
      Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false),
      AsyncStorage.getItem(GEOFENCE_REGION_KEY).catch(() => null),
    ]);

    if (!alreadyStarted || lastSignature !== regionSignature) {
      if (alreadyStarted) {
        await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
      }
      await Location.startGeofencingAsync(GEOFENCE_TASK_NAME, regions);
      await AsyncStorage.setItem(GEOFENCE_REGION_KEY, regionSignature).catch(() => {});
    }

    return { state: 'active', radius: regions[0]?.radius, zoneCount: regions.length };
  } catch {
    return { state: 'error' };
  }
}

export interface GeofenceCheckResult {
  status: GeoCheckStatus;
  updated: boolean;
  distanceMeters?: number;
  radius?: number;
  locationName?: string;
  entries?: any[];
  rev?: number;
}

let inFlightCheck: Promise<GeofenceCheckResult> | null = null;

// Pastikan perpindahan akun (Admin -> Logout -> User) langsung membersihkan state & menghentikan geofence OS lama
onLogoutEvent(() => {
  inFlightCheck = null;
  recordInFlightPromise = null;
  if (Platform.OS !== 'web') {
    Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME)
      .then((running) => {
        if (running) return Location.stopGeofencingAsync(GEOFENCE_TASK_NAME);
      })
      .catch(() => {});
  }
});

/**
 * Deteksi lokasi geofence foreground (saat membuka Web/APK) & catat jam realtime 1x per hari.
 */
export async function checkAndRecordGeofencePresence(
  geofenceOverride?: GeofenceZone[] | GeofenceSettings | null,
  interactive = true
): Promise<GeofenceCheckResult> {
  if (inFlightCheck) {
    return inFlightCheck;
  }

  let currentRun: Promise<GeofenceCheckResult> | null = null;
  currentRun = (async (): Promise<GeofenceCheckResult> => {
    try {
      const user = await getStoredUser();
      if (!user || user.role === 'admin') {
        return { status: 'idle', updated: false };
      }

      // Geofence sehari cukup 1 kali; Sabtu & Minggu otomatis libur tanpa cek GPS
      const iso = todayISO();
      if (isWeekendISO(iso)) {
        return { status: 'idle', updated: false };
      }

      const list = await loadFreshEntriesForToday(iso);
      const existing = list.find((e) => e && e.date === iso);
      const existingStatus = existing ? (existing.status ?? 'masuk') : null;
      if (existing && existingStatus !== 'masuk') {
        if ((await getStoredUser())?.sub === user.sub) {
          await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        }
        return { status: 'idle', updated: false, entries: list };
      }
      if (existing && Boolean(existing.jamRealtimeMasuk)) {
        if ((await getStoredUser())?.sub === user.sub) {
          await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        }
        return { status: 'inside', updated: false, entries: list };
      }

      // Bersihkan flag tanggal usang jika entri hari ini ternyata belum ada
      if ((await getStoredUser())?.sub === user.sub) {
        await AsyncStorage.removeItem(GEOFENCE_DONE_DATE_KEY).catch(() => {});
      }

      const zones: GeofenceZone[] = Array.isArray(geofenceOverride)
        ? geofenceOverride
        : geofenceOverride && Number.isFinite(geofenceOverride.lat) && Number.isFinite(geofenceOverride.lng)
          ? [
              {
                id: geofenceOverride.id || 'loc_1',
                name: geofenceOverride.name || 'Kantor Utama',
                lat: geofenceOverride.lat,
                lng: geofenceOverride.lng,
                radius: geofenceOverride.radius,
              },
            ]
          : await fetchGeofenceList();
      if (!zones.length) {
        return { status: 'idle', updated: false };
      }

      const loc = await getLocationPositionSafe(interactive);
      if (!loc.ok) {
        return { status: loc.reason, updated: false, radius: zones[0].radius, locationName: zones[0].name };
      }

      const match = findBestGeofenceMatch(loc.latitude, loc.longitude, zones, loc.accuracy);
      if (!match.inside || !match.matchedZone) {
        return {
          status: 'outside',
          updated: false,
          distanceMeters: match.nearestDistanceMeters,
          radius: match.nearestZone?.radius,
          locationName: match.nearestZone?.name,
        };
      }

      const result = await recordPresenceOnceToday(false);
      return {
        status: 'inside',
        updated: result.updated,
        distanceMeters: match.distanceMeters,
        radius: match.matchedZone.radius,
        locationName: match.matchedZone.name,
        entries: result.entries,
        rev: result.rev,
      };
    } catch {
      return { status: 'error', updated: false };
    } finally {
      if (inFlightCheck === currentRun) {
        inFlightCheck = null;
      }
    }
  })();

  inFlightCheck = currentRun;
  return currentRun;
}
