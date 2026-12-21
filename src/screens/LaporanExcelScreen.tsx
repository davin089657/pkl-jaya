import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  Pressable,
  Modal,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Linking,
  AppState,
} from 'react-native';
import { Text, Card, Button, FAB, HelperText, ActivityIndicator } from 'react-native-paper';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx-js-style';
import { File as FsFile, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import { showAlert } from '../lib/alert';
import { fetchAppData, pushAppData, fetchAppDataStatus, fetchGeofenceList, GeofenceZone } from '../lib/sync';
import { getStoredUser, GoogleUser } from '../lib/auth';
import FaceVerificationScreen from './FaceVerificationScreen';
import {
  GEOFENCE_DONE_DATE_KEY,
  isWeekendISO,
  getLocationPositionSafe,
  findBestGeofenceMatch,
  GeoCheckStatus,
  todayISO,
} from '../lib/geofence';
import {
  UnifiedProfile,
  DEFAULT_UNIFIED_PROFILE,
  loadLocalUnifiedProfile,
  syncUnifiedProfileFromRemote,
  isProfileComplete,
  getMissingProfileFields,
  mergeProfiles,
  normalizeProfile,
  persistUnifiedProfileLocally,
} from '../lib/profile';

const ENTRIES_KEY = 'absensi_excel_entries';
const CUSTOM_STATUS_KEY = 'absensi_custom_statuses';

const DEFAULT_CUSTOM_STATUSES = [
  'Ada kegiatan penting di luar',
  'Bimbingan / Urusan Kampus',
  'Tugas / Kegiatan Luar Kantor',
];

const MONTHS = [
  { key: '1', label: 'Januari' },
  { key: '2', label: 'Februari' },
  { key: '3', label: 'Maret' },
  { key: '4', label: 'April' },
  { key: '5', label: 'Mei' },
  { key: '6', label: 'Juni' },
  { key: '7', label: 'Juli' },
  { key: '8', label: 'Agustus' },
  { key: '9', label: 'September' },
  { key: '10', label: 'Oktober' },
  { key: '11', label: 'November' },
  { key: '12', label: 'Desember' },
];

const DAY_WORDS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

const STATUS_OPTIONS: { key: DayStatus; label: string; icon: string; color: string }[] = [
  { key: 'masuk', label: 'Masuk', icon: 'checkmark-circle', color: '#10B981' },
  { key: 'sekolah', label: 'Kegiatan Sekolah', icon: 'school', color: '#6366F1' },
  { key: 'izin', label: 'Izin', icon: 'document-text', color: '#2563EB' },
  { key: 'sakit', label: 'Sakit', icon: 'medkit', color: '#EF4444' },
  { key: 'alpha', label: 'Tanpa Keterangan', icon: 'close-circle', color: '#DC2626' },
  { key: 'libur', label: 'Libur', icon: 'calendar', color: '#F59E0B' },
  { key: 'custom', label: 'Lainnya (Custom)', icon: 'create', color: '#8D6E63' },
];

const STATUS_LABEL: Record<DayStatus, string> = {
  masuk: 'Masuk',
  sekolah: 'Kegiatan di Sekolah',
  izin: 'Izin',
  sakit: 'Sakit',
  alpha: 'Tanpa Keterangan',
  libur: 'Libur',
  custom: 'Lainnya',
};

type DayStatus = 'masuk' | 'sekolah' | 'izin' | 'sakit' | 'alpha' | 'libur' | 'custom';

interface Entry {
  id: string;
  date: string; // ISO: 2026-08-01
  status: DayStatus;
  customStatus?: string; // status/alasan kehadiran custom
  jamStatikMasuk: string; // otomatis
  jamRealtimeMasuk: string; // diisi otomatis geofence / verifikasi pertama
  jamKeluar: string; // otomatis
  kegiatan: string;
  keterangan: string;
  faceVerified?: boolean;
  faceVerifiedAt?: string;
  faceVerifiedTime?: string;
  faceVerifiedSimilarity?: number;
  faceVerifiedDistanceMeters?: number;
  faceVerifiedLocationName?: string;
}

function getEntryStatusLabel(entry: Entry, status: DayStatus): string {
  if (status === 'custom') {
    return entry.customStatus?.trim() || entry.kegiatan?.trim() || 'Lainnya';
  }
  return STATUS_LABEL[status] ?? 'Masuk';
}

type ExcelProfile = UnifiedProfile;
const DEFAULT_PROFILE: ExcelProfile = DEFAULT_UNIFIED_PROFILE;

function formatDisplayDate(iso: string): string {
  if (!iso || !iso.includes('-')) return iso;
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  if (isNaN(y) || isNaN(m) || isNaN(d)) return iso;
  return `${pad(d)} ${MONTHS[m - 1]?.label ?? ''} ${y}`;
}

function dayNameOf(iso: string): string {
  if (!iso || !iso.includes('-')) return '';
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d);
  if (isNaN(dt.getTime())) return '';
  return DAY_WORDS[dt.getDay()];
}

function isValidCalendarISO(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function formatWibHHMM(base: Date = new Date()): string {
  const wib = new Date(base.getTime() + 7 * 60 * 60 * 1000);
  return `${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}`;
}

function addDaysISO(iso: string, offsetDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return todayISO();
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d + offsetDays);
  if (isNaN(dt.getTime())) return iso;
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function expandDateRange(startIso: string, endIso: string, skipWeekends: boolean): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso)) return [];
  const end = /^\d{4}-\d{2}-\d{2}$/.test(endIso) && endIso >= startIso ? endIso : startIso;
  const [sy, sm, sd] = startIso.split('-').map((x) => parseInt(x, 10));
  const [ey, em, ed] = end.split('-').map((x) => parseInt(x, 10));
  const cur = new Date(sy, sm - 1, sd);
  const last = new Date(ey, em - 1, ed);
  if (isNaN(cur.getTime()) || isNaN(last.getTime())) return [startIso];

  const dates: string[] = [];
  let guard = 0;
  while (cur <= last && guard < 31) {
    const day = cur.getDay();
    if (!skipWeekends || (day !== 0 && day !== 6)) {
      dates.push(`${cur.getFullYear()}-${pad(cur.getMonth() + 1)}-${pad(cur.getDate())}`);
    }
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return dates;
}

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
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
function getStaticTimes(iso: string): { masuk: string; keluar: string } {
  if (!iso || !iso.includes('-')) return { masuk: '07:30', keluar: '16:30' };
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  if (day >= 1 && day <= 4) return { masuk: '07:30', keluar: '16:30' };
  if (day === 5) return { masuk: '07:30', keluar: '15:30' };
  return { masuk: '07:30', keluar: '16:30' };
}

export default function LaporanExcelScreen() {
  const navigation = useNavigation();
  const { theme, isDark } = useThemeMode();
  const { isDesktop, contentMaxWidth, horizontalPadding } = useResponsive();

  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState<string>(`${now.getMonth() + 1}`);
  const [year, setYear] = useState<number>(now.getFullYear());
  const [currentTodayIso, setCurrentTodayIso] = useState<string>(() => todayISO());
  const [entries, setEntries] = useState<Entry[]>([]);
  const [profile, setProfile] = useState<ExcelProfile>(DEFAULT_PROFILE);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [fDate, setFDate] = useState(todayISO());
  const [fUseRange, setFUseRange] = useState(false);
  const [fEndDate, setFEndDate] = useState(todayISO());
  const [fSkipWeekends, setFSkipWeekends] = useState(true);
  const [fStatus, setFStatus] = useState<DayStatus>('masuk');
  const [fCustomStatus, setFCustomStatus] = useState('');
  const [customStatusList, setCustomStatusList] = useState<string[]>(DEFAULT_CUSTOM_STATUSES);
  const [fStatikMasuk, setFStatikMasuk] = useState('07:30');
  const [fRealtimeMasuk, setFRealtimeMasuk] = useState('');
  const [fKeluar, setFKeluar] = useState('16:30');
  const [fKegiatan, setFKegiatan] = useState('');
  const [fKeterangan, setFKeterangan] = useState('');

  const [profileGuideVisible, setProfileGuideVisible] = useState(false);

  const lastRevRef = useRef<number | null>(null);
  const applyRemoteEntriesRef = useRef<(list: Entry[]) => Promise<void>>(async () => {});
  const entriesRef = useRef<Entry[]>([]);
  const profileRef = useRef<ExcelProfile>(DEFAULT_PROFILE);
  const geofencesRef = useRef<GeofenceZone[]>([]);
  const initialGuideShownRef = useRef(false);
  const openAddSeqRef = useRef(0);

  const [isAdmin, setIsAdmin] = useState(false);
  const [currentUser, setCurrentUser] = useState<GoogleUser | null>(null);
  const [showAttendanceFaceModal, setShowAttendanceFaceModal] = useState(false);
  const [geofences, setGeofences] = useState<GeofenceZone[]>([]);
  const [geoStatus, setGeoStatus] = useState<GeoCheckStatus>('idle');
  const [geoCanAskAgain, setGeoCanAskAgain] = useState(true);
  const [geoDistanceMeters, setGeoDistanceMeters] = useState<number | null>(null);
  const [geoLocationName, setGeoLocationName] = useState<string | null>(null);

  const profileComplete = isProfileComplete(profile);
  const missingProfileFields = getMissingProfileFields(profile);

  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const goToProfilePage = useCallback(() => {
    setProfileGuideVisible(false);
    (navigation as any).navigate('HomeTabs', { screen: 'ProfilTab' });
  }, [navigation]);

  useEffect(() => {
    (async () => {
      try {
        const user = await getStoredUser();
        setCurrentUser(user);
        setIsAdmin(user?.role === 'admin');
      } catch {}
      const zones = await fetchGeofenceList();
      if (zones.length > 0) {
        geofencesRef.current = zones;
        setGeofences(zones);
      }
    })();
  }, []);

  // Sinkronisasi dua arah: tarik data absensi terbaru dari server saat revisi berubah (tanpa POST balik)
  const pullAppData = useCallback(async (force = false) => {
    try {
      const st = await fetchAppDataStatus();
      if (!st) return;
      if (!force && lastRevRef.current !== null && st.rev === lastRevRef.current) return;
      const remoteApp = await fetchAppData();
      if (!remoteApp) return;
      lastRevRef.current = st.rev;
      if (Array.isArray(remoteApp.absensiEntries)) {
        await applyRemoteEntriesRef.current(remoteApp.absensiEntries as Entry[]);
      }
      if (remoteApp.profilUser || remoteApp.absensiProfile) {
        const remoteMerged = mergeProfiles(
          normalizeProfile(remoteApp.absensiProfile),
          normalizeProfile(remoteApp.profilUser)
        );
        const mergedProf = mergeProfiles(profileRef.current, remoteMerged);
        if (
          remoteApp.profilUser &&
          Object.prototype.hasOwnProperty.call(remoteApp.profilUser, 'tanggalMasuk') &&
          String(remoteApp.profilUser.tanggalMasuk ?? '').trim() === ''
        ) {
          mergedProf.tanggalMasuk = '';
        }
        setProfile(mergedProf);
        await persistUnifiedProfileLocally(mergedProf).catch(() => {});
      }
      if (Array.isArray(remoteApp.absensiCustomStatuses)) {
        setCustomStatusList(remoteApp.absensiCustomStatuses);
        await AsyncStorage.setItem(CUSTOM_STATUS_KEY, JSON.stringify(remoteApp.absensiCustomStatuses)).catch(() => {});
      }
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [rawEntries, localProfile, rawCustomStatuses] = await Promise.all([
          AsyncStorage.getItem(ENTRIES_KEY),
          loadLocalUnifiedProfile(),
          AsyncStorage.getItem(CUSTOM_STATUS_KEY),
        ]);
        let localEntries: Entry[] = [];
        if (rawEntries) {
          localEntries = JSON.parse(rawEntries);
          setEntries(localEntries);
        }
        let resolvedProfile = localProfile;
        setProfile(resolvedProfile);
        if (rawCustomStatuses) {
          const parsed = JSON.parse(rawCustomStatuses);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setCustomStatusList(parsed);
          }
        }

        const remoteApp = await fetchAppData();
        if (remoteApp) {
          if (Array.isArray(remoteApp.absensiEntries) && remoteApp.absensiEntries.length > 0) {
            const byId = new Map<string, Entry>();
            for (const e of localEntries) byId.set(e.id, e);
            for (const r of remoteApp.absensiEntries as Entry[]) byId.set(r.id, r);
            const merged = Array.from(byId.values());
            setEntries(merged);
            await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(merged));
          } else if (localEntries.length > 0) {
            pushAppData({ absensiEntries: localEntries }).catch(() => {});
          }
          if (remoteApp.profilUser || remoteApp.absensiProfile) {
            const remoteMerged = mergeProfiles(
              normalizeProfile(remoteApp.absensiProfile),
              normalizeProfile(remoteApp.profilUser)
            );
            resolvedProfile = mergeProfiles(localProfile, remoteMerged);
            if (
              remoteApp.profilUser &&
              Object.prototype.hasOwnProperty.call(remoteApp.profilUser, 'tanggalMasuk') &&
              String(remoteApp.profilUser.tanggalMasuk ?? '').trim() === ''
            ) {
              resolvedProfile.tanggalMasuk = '';
            }
            setProfile(resolvedProfile);
            await persistUnifiedProfileLocally(resolvedProfile).catch(() => {});
          }
          if (Array.isArray(remoteApp.absensiCustomStatuses)) {
            setCustomStatusList(remoteApp.absensiCustomStatuses);
            await AsyncStorage.setItem(CUSTOM_STATUS_KEY, JSON.stringify(remoteApp.absensiCustomStatuses));
          }
        }
        const st = await fetchAppDataStatus();
        if (st) lastRevRef.current = st.rev;

        if (!isProfileComplete(resolvedProfile) && !initialGuideShownRef.current) {
          initialGuideShownRef.current = true;
          setProfileGuideVisible(true);
        }
      } catch {}
      setLoading(false);
    })();
  }, []);

  // Segarkan status profil tiap kali pengguna kembali dari halaman Profil
  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        const local = await loadLocalUnifiedProfile();
        if (!active) return;
        setProfile(local);
        if (isProfileComplete(local)) {
          setProfileGuideVisible(false);
        }
        const synced = await syncUnifiedProfileFromRemote(local);
        if (!active) return;
        setProfile(synced);
        if (isProfileComplete(synced)) {
          setProfileGuideVisible(false);
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

  // Polling ringan: tarik data absensi saat revisi server berubah (mis. diisi dari perangkat lain)
  useEffect(() => {
    const t = setInterval(() => pullAppData(), 10000);
    return () => clearInterval(t);
  }, [pullAppData]);

  const saveCustomStatuses = useCallback(async (list: string[]) => {
    setCustomStatusList(list);
    try {
      await AsyncStorage.setItem(CUSTOM_STATUS_KEY, JSON.stringify(list));
    } catch {}
    const res = await pushAppData({ absensiCustomStatuses: list }).catch(() => null);
    if (res && typeof res.rev === 'number') lastRevRef.current = res.rev;
  }, []);

  const handleAddCustomStatusPreset = async () => {
    const trimmed = fCustomStatus.trim();
    if (!trimmed) return;
    if (customStatusList.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
      showAlert('Sudah Ada', `"${trimmed}" sudah ada di daftar pilihan cepat.`);
      return;
    }
    const next = [trimmed, ...customStatusList];
    await saveCustomStatuses(next);
  };

  const handleRemoveCustomStatusPreset = async (label: string) => {
    const next = customStatusList.filter((s) => s !== label);
    await saveCustomStatuses(next);
  };

  const applyRemoteEntriesLocally = useCallback(async (list: Entry[]) => {
    setEntries(list);
    entriesRef.current = list;
    try {
      await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(list));
    } catch {}
  }, []);
  applyRemoteEntriesRef.current = applyRemoteEntriesLocally;

  const saveEntries = useCallback(async (list: Entry[], deletedIds?: string[]) => {
    setEntries(list);
    entriesRef.current = list;
    try {
      await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(list));
    } catch {}
    const payload = deletedIds && deletedIds.length > 0
      ? { absensiEntries: list, deletedAbsensiIds: deletedIds }
      : { absensiEntries: list };
    const res = await pushAppData(payload).catch(() => null);
    if (res && Array.isArray(res.absensiEntries)) {
      setEntries(res.absensiEntries as Entry[]);
      entriesRef.current = res.absensiEntries as Entry[];
      await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify(res.absensiEntries)).catch(() => {});
    }
    if (res && typeof res.rev === 'number') lastRevRef.current = res.rev;
  }, []);

  const checkGeofence = useCallback(async (interactive = true): Promise<Date | null> => {
    const zones = geofencesRef.current;
    if (!zones || zones.length === 0) {
      setGeoStatus('idle');
      setGeoDistanceMeters(null);
      setGeoLocationName(null);
      return null;
    }
    try {
      setGeoStatus('checking');
      const loc = await getLocationPositionSafe(interactive);
      if (!loc.ok) {
        setGeoStatus(loc.reason);
        setGeoCanAskAgain(loc.canAskAgain !== false);
        setGeoDistanceMeters(null);
        return null;
      }
      const match = findBestGeofenceMatch(loc.latitude, loc.longitude, zones, loc.accuracy);
      setGeoDistanceMeters(match.inside ? match.distanceMeters : match.nearestDistanceMeters);
      setGeoLocationName(match.inside ? match.matchedZone?.name || null : match.nearestZone?.name || null);
      setGeoCanAskAgain(true);
      setGeoStatus(match.inside ? 'inside' : 'outside');
      return match.inside ? new Date() : null;
    } catch {
      setGeoStatus('error');
      setGeoDistanceMeters(null);
      return null;
    }
  }, []);

  const openLocationSettings = useCallback(() => {
    if (Platform.OS !== 'web') {
      Linking.openSettings().catch(() => {
        showAlert(
          'Buka Pengaturan HP',
          'Buka Pengaturan HP → Aplikasi → PKL JAYA → Izin → Lokasi → pilih "Izinkan saat aplikasi digunakan".'
        );
      });
      return;
    }
    showAlert(
      'Cara Mengaktifkan Lokasi di Browser',
      '1. Ketuk ikon gembok / setelan (🔒 atau ⓘ) di sebelah alamat pkljaya.my.id.\n2. Pilih "Izin" (Permissions) → "Lokasi" (Location) → pilih "Izinkan" (Allow).\n3. Ketuk tombol "Cek Lagi" atau muat ulang halaman.\n\nJika masih terkendala, Anda tetap bisa menekan "Isi Jam Sekarang (Tanpa GPS)" di form absensi.'
    );
  }, []);

  const useManualRealtimeFallback = useCallback(() => {
    const hhmm = formatWibHHMM();
    setFRealtimeMasuk(hhmm);
    const reasonTag =
      geoStatus === 'services_off'
        ? 'Absen manual (GPS HP tidak aktif)'
        : geoStatus === 'denied'
          ? 'Absen manual (izin lokasi ditolak)'
          : 'Absen manual (GPS tidak terbaca)';
    setFKeterangan((prev) => (prev.trim() ? prev : reasonTag));
  }, [geoStatus]);

  const applyRealtimePresence = useCallback(async (interactive = false) => {
    // Geofence sehari cukup 1 kali; Sabtu & Minggu otomatis libur tanpa cek GPS
    const iso = todayISO();
    if (isWeekendISO(iso)) {
      return;
    }
    const initialList = entriesRef.current;
    const initialExisting = initialList.find((e) => e && e.date === iso);
    try {
      if (initialExisting && (initialExisting.status ?? 'masuk') !== 'masuk') {
        await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        setGeoStatus('idle');
        return;
      }
      if (initialExisting && Boolean(initialExisting.jamRealtimeMasuk)) {
        await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        setGeoStatus('inside');
        return;
      }
      // Bersihkan flag usang (mis. sisa ganti akun) jika entri hari ini belum tercatat
      await AsyncStorage.removeItem(GEOFENCE_DONE_DATE_KEY).catch(() => {});
    } catch {}

    const nowTime = await checkGeofence(interactive);
    if (!nowTime) return;
    const hhmm = formatWibHHMM(nowTime);
    // Baca ulang entriesRef terbaru sesudah await GPS agar tidak menimpa edit yang baru terjadi
    const latestList = entriesRef.current;
    const existing = latestList.find((e) => e && e.date === iso);
    if (existing) {
      const status = existing.status ?? 'masuk';
      if (status !== 'masuk' || existing.jamRealtimeMasuk) {
        await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
        return;
      }
      await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
      await saveEntries(latestList.map((e) => (e.id === existing.id ? { ...e, jamRealtimeMasuk: hhmm } : e)));
      return;
    }
    const times = getStaticTimes(iso);
    const entry: Entry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: iso,
      status: 'masuk',
      jamStatikMasuk: times.masuk,
      jamRealtimeMasuk: hhmm,
      jamKeluar: times.keluar,
      kegiatan: '',
      keterangan: '',
    };
    await AsyncStorage.setItem(GEOFENCE_DONE_DATE_KEY, iso).catch(() => {});
    await saveEntries([entry, ...latestList]);
  }, [checkGeofence, saveEntries]);

  // User biasa: geofence tetap aktif & mencatat jam realtime otomatis saat tiba di lokasi,
  // meskipun data profil belum diisi (profil hanya wajib saat mengisi kegiatan / ekspor).
  useEffect(() => {
    if (isAdmin || geofences.length === 0 || loading) return;
    applyRealtimePresence(true);
    const t = setInterval(() => applyRealtimePresence(false), 60000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        applyRealtimePresence(false);
      }
    });
    const onVisChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        applyRealtimePresence(false);
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisChange);
    }
    return () => {
      clearInterval(t);
      sub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisChange);
      }
    };
  }, [isAdmin, geofences.length, loading, applyRealtimePresence]);

  // Perbarui tanggal hari ini secara otomatis jika melewati tengah malam (00:00)
  // agar tanggal baru (termasuk Sabtu/Minggu Libur Otomatis) langsung muncul di posisi paling atas.
  useEffect(() => {
    const syncToday = () => {
      const latest = todayISO();
      setCurrentTodayIso((prev) => (prev === latest ? prev : latest));
    };
    const iv = setInterval(syncToday, 30000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncToday();
    });
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') syncToday();
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      clearInterval(iv);
      sub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, []);

  const requireCompletedProfile = (): boolean => {
    if (!isProfileComplete(profileRef.current)) {
      setProfileGuideVisible(true);
      return false;
    }
    return true;
  };

  const openAdd = async (iso?: string, initialStatus?: DayStatus) => {
    if (!requireCompletedProfile()) return;
    const today = todayISO();
    const defaultDate = iso && iso.includes('-') ? iso : today;
    if (isWeekendISO(defaultDate)) {
      showAlert(
        'Sabtu & Minggu Libur Otomatis',
        `Hari ${dayNameOf(defaultDate)} (${formatDisplayDate(defaultDate)}) otomatis tercatat Libur dan tidak perlu diisi lagi.`
      );
      return;
    }
    const isNonTodayUser = !isAdmin && defaultDate !== today;
    const resolvedStatus: DayStatus =
      initialStatus && (!isNonTodayUser || initialStatus !== 'masuk')
        ? initialStatus
        : isNonTodayUser
          ? 'sakit'
          : 'masuk';
    const times = getStaticTimes(defaultDate);
    const seq = ++openAddSeqRef.current;
    setEditing(null);
    setFDate(defaultDate);
    setFUseRange(false);
    setFEndDate(defaultDate);
    setFSkipWeekends(true);
    setFStatus(resolvedStatus);
    setFCustomStatus('');
    setFStatikMasuk(times.masuk);
    setFRealtimeMasuk('');
    setFKeluar(times.keluar);
    setFKegiatan('');
    setFKeterangan('');
    setModalVisible(true);
    if (!isAdmin && defaultDate === today && resolvedStatus === 'masuk') {
      const nowTime = geoStatus === 'inside' ? new Date() : await checkGeofence(true);
      if (nowTime && openAddSeqRef.current === seq) {
        setFRealtimeMasuk(formatWibHHMM(nowTime));
      }
    }
  };

  const onDateChange = (iso: string) => {
    setFDate(iso);
    const times = getStaticTimes(iso);
    setFStatikMasuk(times.masuk);
    setFKeluar(times.keluar);
  };

  const setRealtimeToNow = () => {
    setFRealtimeMasuk(formatWibHHMM());
  };

  const openEdit = (item: Entry) => {
    if (!requireCompletedProfile()) return;
    openAddSeqRef.current += 1;
    setEditing(item);
    setFDate(item.date);
    setFUseRange(false);
    setFEndDate(item.date);
    const st: DayStatus = item.status ?? 'masuk';
    setFStatus(st);
    setFCustomStatus(st === 'custom' ? (item.customStatus ?? item.kegiatan ?? '') : '');
    setFStatikMasuk(item.jamStatikMasuk);
    setFRealtimeMasuk(item.jamRealtimeMasuk);
    setFKeluar(item.jamKeluar);
    setFKegiatan(item.kegiatan);
    setFKeterangan(item.keterangan);
    setModalVisible(true);
  };

  const closeModal = () => {
    openAddSeqRef.current += 1;
    setModalVisible(false);
    setEditing(null);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const lockedVerifiedMasuk =
      !isAdmin && Boolean(editing && editing.faceVerified && (editing.status ?? 'masuk') === 'masuk');
    const effectiveStatus: DayStatus = lockedVerifiedMasuk ? 'masuk' : fStatus;
    const isMasuk = effectiveStatus === 'masuk';
    const isCustom = effectiveStatus === 'custom';
    // Untuk status non-masuk (Kegiatan Sekolah, Izin, Sakit, Tanpa Keterangan, Libur, Custom),
    // peserta boleh menentukan tanggal / rentang tanggal (mis. kegiatan sekolah 1 minggu).
    const canPickDates = !lockedVerifiedMasuk && (isAdmin || !isMasuk);
    const finalDate = canPickDates ? fDate.trim() : editing?.date ?? todayISO();
    if (!finalDate || !isValidCalendarISO(finalDate)) {
      showAlert('Tanggal Tidak Valid', 'Gunakan tanggal kalender valid dengan format YYYY-MM-DD, contoh: 2026-08-10');
      return;
    }
    if (
      !isAdmin &&
      isMasuk &&
      finalDate !== todayISO() &&
      !(editing && editing.status === 'masuk' && editing.date === finalDate)
    ) {
      showAlert(
        'Status Masuk Hanya Hari Ini',
        'Untuk tanggal selain hari ini, Anda hanya dapat mengisi status Sakit, Izin, Kegiatan Sekolah, Libur, atau Lainnya.'
      );
      return;
    }
    if (isMasuk && !fKegiatan.trim()) {
      showAlert('Kegiatan Wajib Diisi', 'Tulis kegiatan yang dikerjakan hari ini terlebih dahulu sebelum menyimpan.');
      return;
    }
    if (isCustom && !fCustomStatus.trim()) {
      showAlert('Status Custom Wajib Diisi', 'Tulis keterangan status kehadiran custom terlebih dahulu.');
      return;
    }

    const customText = isCustom ? fCustomStatus.trim() : '';
    const buildEntryForDate = (dateIso: string, existing?: Entry | null): Entry => {
      const staticTimes = getStaticTimes(dateIso);
      // Metadata verifikasi wajah hanya valid jika status tetap 'masuk'
      const preservedFaceMeta =
        isMasuk && existing?.faceVerified
          ? {
              faceVerified: true,
              faceVerifiedAt: existing.faceVerifiedAt,
              faceVerifiedTime: existing.faceVerifiedTime,
              faceVerifiedSimilarity: existing.faceVerifiedSimilarity,
              faceVerifiedDistanceMeters: existing.faceVerifiedDistanceMeters,
              faceVerifiedLocationName: existing.faceVerifiedLocationName,
            }
          : {};
      return {
        id: existing?.id ?? `${Date.now()}_${dateIso}_${Math.random().toString(36).slice(2, 6)}`,
        date: dateIso,
        status: effectiveStatus,
        customStatus: isCustom ? customText : undefined,
        jamStatikMasuk: isMasuk ? staticTimes.masuk : '',
        jamRealtimeMasuk: isMasuk
          ? (!isAdmin && existing?.jamRealtimeMasuk ? existing.jamRealtimeMasuk : fRealtimeMasuk.trim())
          : '',
        jamKeluar: isMasuk ? staticTimes.keluar : '',
        kegiatan: isMasuk ? fKegiatan.trim() : isCustom ? customText : STATUS_LABEL[effectiveStatus],
        keterangan: fKeterangan.trim(),
        ...preservedFaceMeta,
      };
    };

    setSubmitting(true);
    try {
      if (editing) {
        if (isWeekendISO(finalDate)) {
          showAlert(
            'Sabtu & Minggu Libur Otomatis',
            `Tanggal ${formatDisplayDate(finalDate)} (${dayNameOf(finalDate)}) otomatis tercatat Libur dan tidak perlu diisi lagi.`
          );
          return;
        }
        const duplicate = entries.find((e) => e.date === finalDate && e.id !== editing.id);
        if (duplicate) {
          showAlert(
            'Tanggal Sudah Ada',
            `Sudah ada catatan absensi pada tanggal ${formatDisplayDate(finalDate)}. Edit entri tanggal tersebut secara langsung.`
          );
          return;
        }
        const item = buildEntryForDate(finalDate, editing);
        const list = entries.map((e) => (e.id === editing.id ? item : e));
        await saveEntries(list);
        closeModal();
        return;
      }

      if (!isMasuk && fUseRange) {
        const endIso = fEndDate.trim();
        if (!isValidCalendarISO(endIso) || endIso < finalDate) {
          showAlert('Rentang Tanggal Tidak Valid', 'Tanggal selesai harus tanggal kalender valid yang sama atau setelah tanggal mulai (YYYY-MM-DD).');
          return;
        }
        // Sabtu & Minggu otomatis Libur, jadi selalu dilewati saat isi rentang multi-hari
        const dates = expandDateRange(finalDate, endIso, true);
        if (dates.length === 0) {
          showAlert('Hanya Akhir Pekan', 'Rentang tanggal hanya berisi hari Sabtu & Minggu yang sudah otomatis Libur.');
          return;
        }
        const byDate = new Map<string, Entry>();
        for (const e of entries) byDate.set(e.date, e);
        for (const d of dates) {
          const prev = byDate.get(d);
          byDate.set(d, buildEntryForDate(d, prev));
        }
        const list = Array.from(byDate.values());
        await saveEntries(list);
        closeModal();
        showAlert(
          'Tersimpan Multi-Hari',
          `${dates.length} hari kerja dengan status "${isCustom ? customText : STATUS_LABEL[fStatus]}" berhasil dicatat (Sabtu & Minggu otomatis Libur).`
        );
        return;
      }

      if (isWeekendISO(finalDate)) {
        showAlert(
          'Sabtu & Minggu Libur Otomatis',
          `Tanggal ${formatDisplayDate(finalDate)} (${dayNameOf(finalDate)}) otomatis tercatat Libur dan tidak perlu diisi lagi.`
        );
        return;
      }

      const existingSameDate = entries.find((e) => e.date === finalDate);
      const item = buildEntryForDate(finalDate, existingSameDate);
      const list = existingSameDate
        ? entries.map((e) => (e.id === existingSameDate.id ? item : e))
        : [item, ...entries];
      await saveEntries(list);
      closeModal();
    } finally {
      setSubmitting(false);
    }
  };

  const deleteEntry = (item: Entry) => {
    showAlert('Hapus Data', `Hapus absensi tanggal ${formatDisplayDate(item.date)}?`, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Hapus',
        style: 'destructive',
        onPress: () => saveEntries(entries.filter((e) => e.id !== item.id), [item.id]),
      },
    ]);
  };

  const monthEntries = entries
    .filter((e) => {
      if (!e || typeof e.date !== 'string' || !e.date.includes('-')) return false;
      const [y, m] = e.date.split('-').map((x) => parseInt(x, 10));
      return y === year && m === parseInt(selectedMonth, 10);
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  // Daftar tanggal untuk ekspor Excel resmi tetap urut kronologis 1..akhir bulan.
  // Daftar tampilan di layar (displayRows):
  // 1) Tanggal masa depan (> hari ini) belum ditampilkan sampai harinya tiba (kecuali jika sudah ada entri tersimpan),
  //    dan begitu hari Sabtu/Minggu tiba, otomatis muncul bertuliskan Libur Otomatis.
  // 2) Diurutkan terbalik: tanggal paling baru (mis. tgl 20 atau tgl 30/31) di paling atas, tanggal 1 di paling bawah.
  const monthNum = parseInt(selectedMonth, 10);
  const daysInMonth = new Date(year, monthNum, 0).getDate();
  const entryByDate = new Map(monthEntries.map((e) => [e.date, e]));
  const exportRows = Array.from({ length: daysInMonth }, (_, i) => {
    const date = `${year}-${pad(monthNum)}-${pad(i + 1)}`;
    const isWeekend = isWeekendISO(date);
    const entry = entryByDate.get(date) ?? null;
    const beforeJoin = !!profile.tanggalMasuk && date < profile.tanggalMasuk;
    return { date, entry, beforeJoin, isWeekend };
  });
  const displayRows = exportRows
    .filter((row) => row.date <= currentTodayIso || !!row.entry)
    .sort((a, b) => b.date.localeCompare(a.date));
  const monthHasJoinDate = !!profile.tanggalMasuk && profile.tanggalMasuk.startsWith(`${year}-${pad(monthNum)}-`);

  const handleExport = async () => {
    if (!requireCompletedProfile()) return;
    if (monthEntries.length === 0 && !monthHasJoinDate) {
      showAlert('Belum Ada Data', 'Tambahkan minimal satu data absensi untuk bulan ini.');
      return;
    }
    setExporting(true);
    try {
      const monthLabel = MONTHS[parseInt(selectedMonth, 10) - 1]?.label ?? '';
      const BLANK = '';
      const COLS = 7;

      const thin = { style: 'thin', color: { rgb: '000000' } };
      const border = { top: thin, bottom: thin, left: thin, right: thin };
      const HEADER_FILL = { patternType: 'solid', fgColor: { rgb: 'EBF1DE' } };
      const STATUS_FILL: Record<DayStatus, any> = {
        masuk: { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } },
        sekolah: { patternType: 'solid', fgColor: { rgb: 'E8EAF6' } },
        izin: { patternType: 'solid', fgColor: { rgb: 'DDEBF7' } },
        sakit: { patternType: 'solid', fgColor: { rgb: 'FCE4EC' } },
        alpha: { patternType: 'solid', fgColor: { rgb: 'FFEBEE' } },
        libur: { patternType: 'solid', fgColor: { rgb: 'EBF1DE' } },
        custom: { patternType: 'solid', fgColor: { rgb: 'EFEBE9' } },
      };
      const STATUS_FONT: Record<DayStatus, any> = {
        masuk: { sz: 11 },
        sekolah: { sz: 11, bold: true, color: { rgb: '283593' } },
        izin: { sz: 11, bold: true, color: { rgb: '1F4E79' } },
        sakit: { sz: 11, bold: true, color: { rgb: '9C0006' } },
        alpha: { sz: 11, bold: true, color: { rgb: 'B71C1C' } },
        libur: { sz: 11, bold: true, color: { rgb: '375623' } },
        custom: { sz: 11, bold: true, color: { rgb: '5D4037' } },
      };

      const titleStyle = {
        font: { bold: true, sz: 12 },
        alignment: { horizontal: 'center', vertical: 'center' },
      };
      const infoLabelStyle = {
        font: { bold: true, sz: 11 },
        alignment: { horizontal: 'left' as const },
      };
      const infoValueStyle = { alignment: { horizontal: 'left' as const } };
      const headStyle = {
        font: { bold: true, sz: 11 },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border,
        fill: HEADER_FILL,
      };
      const dateCellStyle = {
        alignment: { horizontal: 'center', vertical: 'center' },
        border,
      };
      const timeCellStyle = {
        numFmt: 'h:mm',
        alignment: { horizontal: 'center', vertical: 'center' },
        border,
      };
      const textCellStyle = {
        alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        border,
      };
      const aoa: any[][] = [];
      const styleAt: (any | null)[][] = [];

      const pushRow = (values: any[], styles: (any | null)[]) => {
        aoa.push(values);
        styleAt.push(styles);
      };

      pushRow(['DAFTAR KEHADIRAN PESERTA MAGANG/PKL', ...Array(COLS - 1).fill(BLANK)], Array(COLS).fill(titleStyle));
      pushRow(['PT ANGKASA PURA INDONESIA (Persero) KC BANDARA SUPADIO', ...Array(COLS - 1).fill(BLANK)], Array(COLS).fill(titleStyle));
      pushRow([`BULAN / TAHUN : ${monthLabel.toUpperCase()} / ${year}`, ...Array(COLS - 1).fill(BLANK)], Array(COLS).fill(titleStyle));
      pushRow(Array(COLS).fill(BLANK), Array(COLS).fill(null));
      pushRow([BLANK, 'NAMA', BLANK, `: ${profile.nama}`, BLANK, BLANK, BLANK], [null, infoLabelStyle, null, infoValueStyle, null, null, null]);
      pushRow([BLANK, 'ASAL UNIVERSITAS/SEKOLAH', BLANK, `: ${profile.asal}`, BLANK, BLANK, BLANK], [null, infoLabelStyle, null, infoValueStyle, null, null, null]);
      pushRow([BLANK, 'JURUSAN', BLANK, `: ${profile.jurusan}`, BLANK, BLANK, BLANK], [null, infoLabelStyle, null, infoValueStyle, null, null, null]);
      pushRow([BLANK, 'UNIT PENEMPATAN', BLANK, `: ${profile.unit}`, BLANK, BLANK, BLANK], [null, infoLabelStyle, null, infoValueStyle, null, null, null]);
      pushRow([BLANK, 'PERIODE MAGANG', BLANK, `: ${profile.periode}`, BLANK, BLANK, BLANK], [null, infoLabelStyle, null, infoValueStyle, null, null, null]);
      pushRow([BLANK, 'TANGGAL', 'JAM', BLANK, BLANK, 'KEGIATAN', 'KETERANGAN'], [null, headStyle, headStyle, headStyle, headStyle, headStyle, headStyle]);
      pushRow([BLANK, BLANK, 'MASUK', 'KELUAR', 'Real-time', BLANK, BLANK], [null, headStyle, headStyle, headStyle, headStyle, headStyle, headStyle]);

      const merges: any[] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } },
        { s: { r: 2, c: 0 }, e: { r: 2, c: 6 } },
        { s: { r: 4, c: 1 }, e: { r: 4, c: 2 } },
        { s: { r: 5, c: 1 }, e: { r: 5, c: 2 } },
        { s: { r: 6, c: 1 }, e: { r: 6, c: 2 } },
        { s: { r: 7, c: 1 }, e: { r: 7, c: 2 } },
        { s: { r: 8, c: 1 }, e: { r: 8, c: 2 } },
        { s: { r: 9, c: 1 }, e: { r: 10, c: 1 } },
        { s: { r: 9, c: 2 }, e: { r: 9, c: 4 } },
        { s: { r: 9, c: 5 }, e: { r: 10, c: 5 } },
        { s: { r: 9, c: 6 }, e: { r: 10, c: 6 } },
      ];

      const timeToFraction = (hhmm: string): number | null => {
        if (!hhmm || !hhmm.includes(':')) return null;
        const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10));
        if (isNaN(h) || isNaN(m)) return null;
        return (h * 60 + m) / (24 * 60);
      };

      for (const row of exportRows) {
        if (row.isWeekend && !row.beforeJoin) {
          // Sabtu & Minggu otomatis tercatat Libur di Excel tanpa perlu diisi manual
          const rIndex = aoa.length;
          const liburMergedStyle = {
            alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
            border,
            fill: STATUS_FILL.libur,
            font: STATUS_FONT.libur,
          };
          const liburCellStyle = {
            alignment: { horizontal: 'center', vertical: 'center' },
            border,
            fill: STATUS_FILL.libur,
          };
          pushRow(
            [BLANK, row.date, 'Libur', BLANK, BLANK, BLANK, BLANK],
            [null, dateCellStyle, liburMergedStyle, liburCellStyle, liburCellStyle, liburCellStyle, liburCellStyle]
          );
          merges.push({ s: { r: rIndex, c: 2 }, e: { r: rIndex, c: 6 } });
          continue;
        }
        if (!row.entry) {
          // Tanggal tanpa isi: tetap tampilkan tanggalnya, sel lain dikosongkan.
          const rIndex = aoa.length;
          const emptyStyle = {
            alignment: { horizontal: 'center', vertical: 'center' },
            border,
          };
          pushRow(
            [BLANK, row.date, BLANK, BLANK, BLANK, BLANK, BLANK],
            [null, dateCellStyle, emptyStyle, emptyStyle, emptyStyle, emptyStyle, emptyStyle]
          );
          merges.push({ s: { r: rIndex, c: 2 }, e: { r: rIndex, c: 6 } });
          continue;
        }
        const e = row.entry;
        const status: DayStatus = e.status ?? ((e.kegiatan || '').toLowerCase() === 'libur' ? 'libur' : 'masuk');
        const rIndex = aoa.length;
        if (status === 'masuk') {
          const masukFrac = timeToFraction(e.jamStatikMasuk);
          const keluarFrac = timeToFraction(e.jamKeluar);
          const realtimeFrac = timeToFraction(e.jamRealtimeMasuk);
          pushRow(
            [
              BLANK,
              e.date,
              masukFrac === null ? e.jamStatikMasuk : masukFrac,
              keluarFrac === null ? e.jamKeluar : keluarFrac,
              realtimeFrac === null ? e.jamRealtimeMasuk : realtimeFrac,
              e.kegiatan,
              e.keterangan,
            ],
            [null, dateCellStyle, timeCellStyle, timeCellStyle, timeCellStyle, textCellStyle, textCellStyle]
          );
        } else {
          const statusFill = STATUS_FILL[status] ?? STATUS_FILL.custom;
          const statusFont = STATUS_FONT[status] ?? STATUS_FONT.custom;
          const statusMergedStyle = {
            alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
            border,
            fill: statusFill,
            font: statusFont,
          };
          const statusCellStyle = {
            alignment: { horizontal: 'center', vertical: 'center' },
            border,
            fill: statusFill,
          };
          const baseLabel = getEntryStatusLabel(e, status);
          const mergedText = e.keterangan?.trim() ? `${baseLabel} (${e.keterangan.trim()})` : baseLabel;
          pushRow(
            [BLANK, e.date, mergedText, BLANK, BLANK, BLANK, BLANK],
            [null, dateCellStyle, statusMergedStyle, statusCellStyle, statusCellStyle, statusCellStyle, statusCellStyle]
          );
          merges.push({ s: { r: rIndex, c: 2 }, e: { r: rIndex, c: 6 } });
        }
      }

      const todayParts = currentTodayIso.split('-').map((x) => parseInt(x, 10));
      const isCurrentExportMonth = todayParts[0] === year && todayParts[1] === monthNum;
      const sigDay = isCurrentExportMonth ? Math.min(todayParts[2] || daysInMonth, daysInMonth) : daysInMonth;
      pushRow(Array(COLS).fill(BLANK), Array(COLS).fill(null));
      pushRow([BLANK, BLANK, BLANK, BLANK, `Pontianak, ${pad(sigDay)} ${monthLabel} ${year}`, BLANK, BLANK], Array(COLS).fill(infoValueStyle));
      pushRow(Array(COLS).fill(BLANK), Array(COLS).fill(null));
      pushRow([BLANK, 'Menyetujui, ', BLANK, BLANK, 'Membuat,', BLANK, BLANK], [null, infoValueStyle, null, null, infoValueStyle, null, null]);
      pushRow([BLANK, 'Pembimbing', BLANK, BLANK, 'Peserta', BLANK, BLANK], [null, infoValueStyle, null, null, infoValueStyle, null, null]);
      pushRow(Array(COLS).fill(BLANK), Array(COLS).fill(null));
      pushRow(Array(COLS).fill(BLANK), Array(COLS).fill(null));
      pushRow([BLANK, '(                    )', BLANK, BLANK, `( ${profile.nama} )`, BLANK, BLANK], [null, infoValueStyle, null, null, infoValueStyle, null, null]);

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!merges'] = merges;
      ws['!cols'] = [
        { wch: 3 },
        { wch: 14 },
        { wch: 10 },
        { wch: 10 },
        { wch: 11 },
        { wch: 52 },
        { wch: 42 },
      ];
      ws['!rows'] = [{ hpt: 20 }, { hpt: 20 }, { hpt: 20 }];

      Object.keys(ws).forEach((ref) => {
        if (ref.startsWith('!')) return;
        const addr = XLSX.utils.decode_cell(ref);
        const st = styleAt[addr.r]?.[addr.c];
        if (st) ws[ref].s = st;
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Absensi');

      const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx', cellStyles: true });
      const filename = `Absensi_Magang_${monthLabel}_${year}.xlsx`;

      if (Platform.OS === 'web') {
        const byteChars = atob(base64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) {
          byteNumbers[i] = byteChars.charCodeAt(i);
        }
        const blob = new Blob([new Uint8Array(byteNumbers)], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showAlert('Sukses', `File Excel "${filename}" berhasil diunduh.`);
        return;
      }

      const file = new FsFile(Paths.document, filename);
      file.write(base64, { encoding: 'base64' });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          dialogTitle: 'Simpan / Bagikan File Excel Absensi',
          UTI: 'com.microsoft.excel.xlsx',
        });
      } else {
        showAlert('Sukses', `File Excel dibuat: ${filename}`);
      }
    } catch (err: any) {
      console.warn('Export excel error:', err);
      showAlert('Gagal Ekspor', `Terjadi kesalahan: ${err?.message ?? err}`);
    } finally {
      setExporting(false);
    }
  };

  const totalEntries = monthEntries.length;
  const hadirCount = monthEntries.filter(
    (e) => (e.status ?? ((e.kegiatan || '').toLowerCase() === 'libur' ? 'libur' : 'masuk')) === 'masuk'
  ).length;

  const isVerifiedMasukEdit =
    !isAdmin && Boolean(editing && editing.faceVerified && (editing.status ?? 'masuk') === 'masuk');

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
        <View style={styles.center}>
          <ActivityIndicator color={theme.primary} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: theme.text }]}>Laporan Absensi</Text>
        <Pressable style={styles.headerAction} onPress={goToProfilePage} hitSlop={8}>
          <Ionicons
            name="person-circle-outline"
            size={23}
            color={profileComplete ? theme.primary : theme.warning}
          />
        </Pressable>
      </View>

      <View style={[styles.pageContainer, { maxWidth: contentMaxWidth }]}>
        {!profileComplete && (
          <View
            style={[
              styles.profileAlertBanner,
              {
                marginHorizontal: horizontalPadding,
                backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFBEB',
                borderColor: isDark ? 'rgba(251, 191, 36, 0.38)' : '#FCD34D',
              },
            ]}
          >
            <View style={[styles.profileAlertIconBox, { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FEF3C7' }]}>
              <Ionicons name="warning" size={18} color={isDark ? '#FBBF24' : '#D97706'} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.profileAlertTitle, { color: isDark ? '#FDE68A' : '#92400E' }]}>
                Profil Belum Lengkap — Isi Kegiatan Terkunci
              </Text>
              <Text style={[styles.profileAlertDesc, { color: isDark ? '#FCD34D' : '#B45309' }]}>
                Jam kehadiran GPS tetap tercatat otomatis di lokasi. Lengkapi profil di halaman Profil untuk mengisi kegiatan.
              </Text>
            </View>
            <Pressable
              onPress={goToProfilePage}
              style={[styles.profileAlertBtn, { backgroundColor: isDark ? '#D97706' : '#F59E0B' }]}
            >
              <Text style={styles.profileAlertBtnText}>Isi Profil</Text>
              <Ionicons name="arrow-forward" size={12} color="#fff" />
            </Pressable>
          </View>
        )}
        {!isAdmin && geofences.length > 0 && (geoStatus === 'denied' || geoStatus === 'services_off') && (
          <View
            style={[
              styles.profileAlertBanner,
              {
                marginHorizontal: horizontalPadding,
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
                borderColor: isDark ? 'rgba(248, 113, 113, 0.38)' : '#FECACA',
              },
            ]}
          >
            <View style={[styles.profileAlertIconBox, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.22)' : '#FEE2E2' }]}>
              <Ionicons
                name={geoStatus === 'services_off' ? 'navigate-outline' : 'lock-closed'}
                size={18}
                color={isDark ? '#FCA5A5' : '#DC2626'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.profileAlertTitle, { color: isDark ? '#FECACA' : '#991B1B' }]}>
                {geoStatus === 'services_off' ? 'GPS / Lokasi HP Tidak Aktif' : 'Izin Akses Lokasi Ditolak'}
              </Text>
              <Text style={[styles.profileAlertDesc, { color: isDark ? '#FCA5A5' : '#B91C1C' }]}>
                {geoStatus === 'services_off'
                  ? 'Nyalakan GPS di HP lalu ketuk Cek Lagi, atau tetap isi absen manual di tanggal hari ini.'
                  : Platform.OS === 'web'
                    ? 'Aktifkan izin Lokasi di pengaturan situs browser lalu ketuk Cek Lagi, atau gunakan opsi manual di form absen.'
                    : 'Aktifkan izin Lokasi untuk PKL JAYA di Pengaturan HP, atau gunakan opsi isi jam manual di form absen.'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                <Pressable
                  onPress={openLocationSettings}
                  style={[styles.profileAlertBtn, { backgroundColor: '#DC2626' }]}
                >
                  <Ionicons name="settings-outline" size={12} color="#fff" />
                  <Text style={styles.profileAlertBtnText}>
                    {Platform.OS === 'web' ? 'Cara Izinkan' : 'Buka Pengaturan'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => applyRealtimePresence(true)}
                  style={[
                    styles.profileAlertBtn,
                    {
                      backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : '#fff',
                      borderWidth: 1,
                      borderColor: isDark ? 'rgba(248,113,113,0.4)' : '#FCA5A5',
                    },
                  ]}
                >
                  <Ionicons name="refresh" size={12} color={isDark ? '#FECACA' : '#B91C1C'} />
                  <Text style={[styles.profileAlertBtnText, { color: isDark ? '#FECACA' : '#B91C1C' }]}>
                    Cek Lagi
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
        <View style={styles.yearRow}>
          <Pressable
            style={[styles.yearBtn, { borderColor: theme.border, backgroundColor: theme.card }]}
            onPress={() => setYear((y) => y - 1)}
          >
            <Ionicons name="chevron-back" size={16} color={theme.primary} />
          </Pressable>
          <Text style={[styles.yearText, { color: theme.text }]}>{year}</Text>
          <Pressable
            style={[styles.yearBtn, { borderColor: theme.border, backgroundColor: theme.card }]}
            onPress={() => setYear((y) => y + 1)}
          >
            <Ionicons name="chevron-forward" size={16} color={theme.primary} />
          </Pressable>
        </View>

        <View style={[styles.chipWrap, { paddingHorizontal: horizontalPadding }]}>
          {MONTHS.map((m) => {
            const active = selectedMonth === m.key;
          return (
              <Pressable
                key={m.key}
                onPress={() => setSelectedMonth(m.key)}
                style={[
                  styles.monthPill,
                  {
                    backgroundColor: active ? theme.primary : theme.card,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}
              >
                <Text style={[styles.monthPillText, { color: active ? '#fff' : theme.textSecondary }]}>
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.statsRow, { paddingHorizontal: horizontalPadding }]}>
          <Card style={[styles.statCard, { backgroundColor: theme.card }]}>
            <Card.Content style={styles.statContent}>
              <Ionicons name="list" size={16} color={theme.primary} />
              <Text style={[styles.statNumber, { color: theme.text }]}>{totalEntries}</Text>
              <Text style={[styles.statLabel, { color: theme.textSecondary }]}>Total Hari</Text>
            </Card.Content>
          </Card>
          <Card style={[styles.statCard, { backgroundColor: theme.card }]}>
            <Card.Content style={styles.statContent}>
              <Ionicons name="checkmark-done" size={16} color={theme.success} />
              <Text style={[styles.statNumber, { color: theme.text }]}>{hadirCount}</Text>
              <Text style={[styles.statLabel, { color: theme.textSecondary }]}>Hadir</Text>
            </Card.Content>
          </Card>
          <Pressable style={styles.statCardWrap} onPress={goToProfilePage}>
            <Card style={[styles.statCard, { backgroundColor: theme.card }]}>
              <Card.Content style={styles.statContent}>
                <Ionicons
                  name={profileComplete ? 'person' : 'alert-circle'}
                  size={16}
                  color={profileComplete ? theme.primary : theme.warning}
                />
                <Text
                  style={[
                    styles.statNumber,
                    { color: profileComplete ? theme.text : theme.warning },
                  ]}
                  numberOfLines={1}
                >
                  {profileComplete ? profile.nama.split(' ')[0] : 'Isi Dulu'}
                </Text>
                <Text style={[styles.statLabel, { color: theme.textSecondary }]}>
                  {profileComplete ? 'Profil' : 'Buka Profil'}
                </Text>
              </Card.Content>
            </Card>
          </Pressable>
        </View>

        <View style={[styles.actionRow, { paddingHorizontal: horizontalPadding }]}>
          <Button
            mode="contained"
            icon="file-excel"
            onPress={handleExport}
            loading={exporting}
            disabled={exporting || (totalEntries === 0 && !monthHasJoinDate)}
            style={[styles.exportBtn, { backgroundColor: '#1D6F42' }]}
            contentStyle={{ paddingVertical: 4 }}
          >
            Ekspor Excel
          </Button>
        </View>

        <FlatList
          key={isDesktop ? 'excel-grid-2' : 'excel-grid-1'}
          numColumns={isDesktop ? 2 : 1}
          columnWrapperStyle={isDesktop ? { gap: 14 } : undefined}
          data={displayRows}
          keyExtractor={(row) => row.date}
          contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 90, paddingTop: 4 }}
          ListEmptyComponent={
            <Card style={[styles.itemCard, { backgroundColor: theme.card, marginTop: 8 }]}>
              <Card.Content style={{ alignItems: 'center', paddingVertical: 26, gap: 6 }}>
                <Ionicons name="calendar-outline" size={28} color={theme.textMuted} />
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: theme.text, textAlign: 'center' }}>
                  Belum Ada Tanggal Absensi
                </Text>
                <Text style={{ fontSize: 12, color: theme.textSecondary, textAlign: 'center', lineHeight: 17 }}>
                  Tanggal absensi (termasuk Libur Sabtu/Minggu) akan muncul otomatis sesuai hari berjalan.
                </Text>
              </Card.Content>
            </Card>
          }
          renderItem={({ item: row }) => {
            if (row.isWeekend && !row.beforeJoin) {
              const liburAccent = '#F59E0B';
              return (
                <Card
                  style={[
                    styles.itemCard,
                    { backgroundColor: theme.card, opacity: 0.92 },
                    isDesktop && { flex: 1, maxWidth: '49%' },
                  ]}
                >
                  <View style={[styles.itemAccent, { backgroundColor: liburAccent }]} />
                  <Card.Content style={styles.itemContent}>
                    <View style={styles.itemHeader}>
                      <View style={[styles.dateBubble, { backgroundColor: liburAccent + '1A' }]}>
                        <Text style={[styles.dateBubbleDay, { color: liburAccent }]}>
                          {row.date.split('-')[2] || '--'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.itemDate, { color: theme.text }]} numberOfLines={1}>
                          {formatDisplayDate(row.date)}
                        </Text>
                        <Text style={[styles.itemDay, { color: liburAccent, fontWeight: '600' }]}>
                          {dayNameOf(row.date)}
                        </Text>
                      </View>
                      <View style={[styles.statusBadge, { backgroundColor: liburAccent + '1A', borderColor: liburAccent + '55', maxWidth: '48%' }]}>
                        <Ionicons name="calendar" size={11} color={liburAccent} />
                        <Text style={[styles.statusBadgeText, { color: liburAccent }]} numberOfLines={1}>
                          Libur Otomatis
                        </Text>
                      </View>
                    </View>
                    <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 6 }}>
                      Akhir pekan (Sabtu/Minggu) otomatis libur — tidak perlu diisi.
                    </Text>
                  </Card.Content>
                </Card>
              );
            }
            if (!row.entry) {
              const isToday = row.date === currentTodayIso;
              const isNonTodayUser = !isAdmin && !isToday;
              const canFill = !row.beforeJoin;
              return (
                <Card
                  style={[
                    styles.itemCard,
                    { backgroundColor: theme.card },
                    isDesktop && { flex: 1, maxWidth: '49%' },
                    row.beforeJoin && { opacity: 0.55 },
                  ]}
                >
                  <View style={[styles.itemAccent, { backgroundColor: theme.border }]} />
                  <Card.Content style={styles.itemContent}>
                    <View style={styles.itemHeader}>
                      <View style={[styles.dateBubble, { backgroundColor: theme.border + '33' }]}>
                        <Text style={[styles.dateBubbleDay, { color: theme.textMuted }]}>
                          {row.date.split('-')[2] || '--'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.itemDate, { color: theme.text }]} numberOfLines={1}>
                          {formatDisplayDate(row.date)}
                        </Text>
                        <Text style={[styles.itemDay, { color: theme.textMuted }]}>{dayNameOf(row.date)}</Text>
                      </View>
                      <View style={[styles.statusBadge, { backgroundColor: theme.border + '22', borderColor: theme.border, maxWidth: '48%' }]}>
                        <Ionicons name={row.beforeJoin ? 'lock-closed-outline' : 'ellipse-outline'} size={11} color={theme.textMuted} />
                        <Text style={[styles.statusBadgeText, { color: theme.textMuted }]} numberOfLines={1}>
                          {row.beforeJoin ? 'Belum bergabung' : 'Belum diisi'}
                        </Text>
                      </View>
                    </View>
                    {canFill && (
                      <View style={{ gap: 6 }}>
                        {isToday && !isAdmin && currentUser && (
                          <Pressable
                            onPress={() => setShowAttendanceFaceModal(true)}
                            style={[
                              styles.fillBlankBtn,
                              {
                                backgroundColor: '#2563EB',
                                borderColor: '#2563EB',
                              },
                            ]}
                          >
                            <Ionicons name="scan" size={14} color="#FFFFFF" />
                            <Text style={[styles.actionBtnText, { color: '#FFFFFF' }]}>
                              Verifikasi Wajah &amp; Lokasi di Kantor
                            </Text>
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => openAdd(row.date, isNonTodayUser ? 'sakit' : 'masuk')}
                          style={[
                            styles.fillBlankBtn,
                            {
                              borderColor: !profileComplete
                                ? theme.warning
                                : isNonTodayUser
                                  ? '#EF4444'
                                  : theme.primary,
                            },
                          ]}
                        >
                          <Ionicons
                            name={
                              !profileComplete
                                ? 'lock-closed-outline'
                                : isNonTodayUser
                                  ? 'medkit-outline'
                                  : 'add-circle-outline'
                            }
                            size={14}
                            color={
                              !profileComplete
                                ? theme.warning
                                : isNonTodayUser
                                  ? '#EF4444'
                                  : theme.primary
                            }
                          />
                          <Text
                            style={[
                              styles.actionBtnText,
                              {
                                color: !profileComplete
                                  ? theme.warning
                                  : isNonTodayUser
                                    ? '#EF4444'
                                    : theme.primary,
                              },
                            ]}
                          >
                            {!profileComplete
                              ? 'Lengkapi profil dulu untuk isi absensi'
                              : isNonTodayUser
                                ? 'Isi Sakit / Izin / Ket. Tidak Masuk'
                                : 'Isi absensi tanggal ini'}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </Card.Content>
                </Card>
              );
            }
            const item = row.entry;
            const status: DayStatus = item.status ?? ((item.kegiatan || '').toLowerCase() === 'libur' ? 'libur' : 'masuk');
            const opt = STATUS_OPTIONS.find((o) => o.key === status);
            const isMasuk = status === 'masuk';
            const accent = opt?.color ?? theme.primary;
            const displayStatusLabel = getEntryStatusLabel(item, status);
            return (
            <Card style={[styles.itemCard, { backgroundColor: theme.card }, isDesktop && { flex: 1, maxWidth: '49%' }]}>
            <View style={[styles.itemAccent, { backgroundColor: accent }]} />
            <Card.Content style={styles.itemContent}>
              <View style={styles.itemHeader}>
                <View style={[styles.dateBubble, { backgroundColor: accent + '1A' }]}>
                  <Text style={[styles.dateBubbleDay, { color: accent }]}>
                    {item.date.split('-')[2] || '--'}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.itemDate, { color: theme.text }]} numberOfLines={1}>
                    {formatDisplayDate(item.date)}
                  </Text>
                  <Text style={[styles.itemDay, { color: theme.textMuted }]}>
                    {dayNameOf(item.date)}
                  </Text>
                </View>
                <View style={[styles.statusBadge, { backgroundColor: accent + '1A', borderColor: accent + '55', maxWidth: '48%' }]}>
                  <Ionicons name={(opt?.icon ?? 'help-circle') as any} size={11} color={accent} />
                  <Text style={[styles.statusBadgeText, { color: accent }]} numberOfLines={1}>
                    {displayStatusLabel}
                  </Text>
                </View>
              </View>

              {isMasuk ? (
                <>
                  <View style={styles.timeChipRow}>
                    <View style={[styles.timeChip, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                      <Ionicons name="log-in-outline" size={12} color={theme.textSecondary} />
                      <View>
                        <Text style={[styles.timeChipLabel, { color: theme.textMuted }]}>Masuk</Text>
                        <Text style={[styles.timeChipValue, { color: theme.text }]}>{item.jamStatikMasuk || '-'}</Text>
                      </View>
                    </View>
                    <View style={[styles.timeChip, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                      <Ionicons name="log-out-outline" size={12} color={theme.textSecondary} />
                      <View>
                        <Text style={[styles.timeChipLabel, { color: theme.textMuted }]}>Keluar</Text>
                        <Text style={[styles.timeChipValue, { color: theme.text }]}>{item.jamKeluar || '-'}</Text>
                      </View>
                    </View>
                    <View style={[styles.timeChip, { backgroundColor: theme.primary + '18', borderColor: theme.primary + '55' }]}>
                      <Ionicons name="time-outline" size={12} color={theme.primary} />
                      <View>
                        <Text style={[styles.timeChipLabel, { color: theme.primary }]}>Realtime</Text>
                        <Text style={[styles.timeChipValue, { color: theme.primary }]}>{item.jamRealtimeMasuk || '-'}</Text>
                      </View>
                    </View>
                  </View>
                  <View style={[styles.kegiatanBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                    <Ionicons name="document-text-outline" size={13} color={theme.textMuted} />
                    <Text
                      style={[
                        styles.kegiatanText,
                        { color: item.kegiatan?.trim() ? theme.text : theme.textMuted },
                        !item.kegiatan?.trim() && { fontStyle: 'italic' },
                      ]}
                    >
                      {item.kegiatan?.trim() || 'Hadir di lokasi (kegiatan belum diisi — ketuk Edit setelah melengkapi profil)'}
                    </Text>
                  </View>
                  {item.faceVerified ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        marginTop: 7,
                        paddingHorizontal: 9,
                        paddingVertical: 5,
                        borderRadius: 9,
                        backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(52, 211, 153, 0.35)' : '#A7F3D0',
                      }}
                    >
                      <Ionicons name="shield-checkmark" size={13} color="#10B981" />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: isDark ? '#6EE7B7' : '#047857', flex: 1 }}>
                        Wajah &amp; lokasi terverifikasi
                        {item.faceVerifiedLocationName ? ` (${item.faceVerifiedLocationName})` : ''}
                        {item.faceVerifiedTime ? ` pukul ${item.faceVerifiedTime} WIB` : ''}
                      </Text>
                    </View>
                  ) : item.date === currentTodayIso && !isAdmin && currentUser ? (
                    <Pressable
                      onPress={() => setShowAttendanceFaceModal(true)}
                      style={[
                        styles.fillBlankBtn,
                        {
                          marginTop: 7,
                          backgroundColor: '#0284C7',
                          borderColor: '#0284C7',
                        },
                      ]}
                    >
                      <Ionicons name="scan" size={14} color="#FFFFFF" />
                      <Text style={[styles.actionBtnText, { color: '#FFFFFF' }]}>
                        Verifikasi Wajah Absensi (Jam {item.jamRealtimeMasuk || 'datang'} tetap)
                      </Text>
                    </Pressable>
                  ) : null}
                  {item.keterangan ? (
                    <Text style={[styles.itemKet, { color: theme.textSecondary }]}>Ket: {item.keterangan}</Text>
                  ) : null}
                </>
              ) : (
                <>
                  <View style={[styles.statusRowMerged, { backgroundColor: accent + '18', borderColor: accent + '55' }]}>
                    <Ionicons name={(opt?.icon ?? 'help-circle') as any} size={16} color={accent} />
                    <Text style={[styles.statusMergedText, { color: accent }]}>
                      {displayStatusLabel}
                    </Text>
                  </View>
                  {item.keterangan ? (
                    <Text style={[styles.itemKet, { color: theme.textSecondary }]}>Ket: {item.keterangan}</Text>
                  ) : null}
                </>
              )}

              <View style={styles.cardActionRow}>
                <Pressable onPress={() => openEdit(item)} hitSlop={6} style={[styles.actionBtn, { borderColor: theme.primary }]}>
                  <Ionicons name="pencil" size={13} color={theme.primary} />
                  <Text style={[styles.actionBtnText, { color: theme.primary }]}>
                    {!isAdmin && isMasuk && item.faceVerified
                      ? item.kegiatan?.trim()
                        ? 'Edit Kegiatan'
                        : 'Isi Kegiatan'
                      : 'Edit'}
                  </Text>
                </Pressable>
                <Pressable onPress={() => deleteEntry(item)} hitSlop={6} style={[styles.actionBtn, { borderColor: theme.danger }]}>
                  <Ionicons name="trash" size={13} color={theme.danger} />
                  <Text style={[styles.actionBtnText, { color: theme.danger }]}>Hapus</Text>
                </Pressable>
              </View>
            </Card.Content>
          </Card>
          );
        }}
        />
      </View>

      <FAB icon="plus" style={[styles.fab, { backgroundColor: theme.primary }]} onPress={() => openAdd()} />

      {/* Modal Tambah/Edit Absensi */}
      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={closeModal}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeModal} />
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {isVerifiedMasukEdit
                  ? editing?.kegiatan?.trim()
                    ? 'Edit Kegiatan & Keterangan'
                    : 'Isi Kegiatan & Keterangan'
                  : editing
                    ? 'Edit Data Absensi'
                    : 'Tambah Data Absensi'}
              </Text>
              <Pressable onPress={closeModal} hitSlop={8}>
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {isVerifiedMasukEdit ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    borderRadius: 12,
                    marginBottom: 10,
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.14)' : '#ECFDF5',
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(52, 211, 153, 0.35)' : '#A7F3D0',
                  }}
                >
                  <Ionicons name="shield-checkmark" size={20} color="#10B981" />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: isDark ? '#6EE7B7' : '#047857' }}>
                      Masuk • Wajah Terverifikasi
                    </Text>
                    <Text style={{ fontSize: 11.5, color: theme.textSecondary, marginTop: 2 }}>
                      {dayNameOf(fDate)}, {formatDisplayDate(fDate)}
                      {editing?.jamRealtimeMasuk ? ` • Datang ${editing.jamRealtimeMasuk} WIB` : ''}
                    </Text>
                  </View>
                </View>
              ) : (
                <>
              <Text style={[styles.label, { color: theme.text }]}>
                {!editing && fStatus !== 'masuk' && fUseRange ? 'Tanggal Mulai' : 'Tanggal'}
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.inputBg,
                    color: theme.text,
                    borderColor: theme.border,
                    opacity: isAdmin || fStatus !== 'masuk' ? 1 : 0.75,
                  },
                ]}
                value={fDate}
                onChangeText={onDateChange}
                editable={isAdmin || fStatus !== 'masuk'}
                placeholder="YYYY-MM-DD (cth: 2026-08-01)"
                placeholderTextColor={theme.textMuted}
              />
              {!isAdmin && fStatus === 'masuk' && (
                <Text style={[styles.modeHint, { color: theme.textSecondary }]}>
                  Untuk status Masuk, tanggal otomatis hari ini. Pilih status lain (Kegiatan Sekolah/Izin/Sakit) jika ingin mengisi rentang beberapa hari.
                </Text>
              )}

              <Text style={[styles.label, { color: theme.text }]}>Status Kehadiran</Text>
              <View style={styles.statusRow}>
                {STATUS_OPTIONS.map((opt) => {
                  const active = fStatus === opt.key;
                  const masukLockedForPastDate =
                    opt.key === 'masuk' &&
                    !isAdmin &&
                    !(editing && editing.status === 'masuk' && editing.date === fDate.trim()) &&
                    fDate.trim() !== todayISO();
                  return (
                    <Pressable
                      key={opt.key}
                      style={[
                        styles.statusOption,
                        { borderColor: masukLockedForPastDate ? theme.border : opt.color },
                        active && !masukLockedForPastDate && { backgroundColor: opt.color },
                        masukLockedForPastDate && { opacity: 0.45 },
                      ]}
                      onPress={() => {
                        if (masukLockedForPastDate) {
                          showAlert(
                            'Status Masuk Khusus Hari Ini',
                            'Untuk tanggal selain hari ini, status Masuk dikunci. Anda tetap bisa memilih Sakit, Izin, Kegiatan Sekolah, Libur, atau Lainnya.'
                          );
                          return;
                        }
                        setFStatus(opt.key);
                        if (opt.key === 'masuk') {
                          setFUseRange(false);
                          if (!isAdmin && !editing) onDateChange(todayISO());
                        }
                      }}
                    >
                      <Ionicons
                        name={(masukLockedForPastDate ? 'lock-closed-outline' : opt.icon) as any}
                        size={15}
                        color={masukLockedForPastDate ? theme.textMuted : active ? '#fff' : opt.color}
                      />
                      <Text
                        style={[
                          styles.statusOptionText,
                          { color: masukLockedForPastDate ? theme.textMuted : active ? '#fff' : opt.color },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {!isAdmin && fDate.trim() !== todayISO() && !(editing && editing.status === 'masuk') && (
                <Text style={[styles.modeHint, { color: theme.textSecondary, marginTop: 4 }]}>
                  Untuk tanggal selain hari ini, status Masuk dikunci — Anda dapat langsung mencatat Sakit, Izin, Kegiatan Sekolah, atau keterangan tidak masuk lainnya.
                </Text>
              )}

              {/* Pilihan Rentang Multi-Hari (mis. Kegiatan Sekolah 1 Minggu / Izin / Sakit beberapa hari) */}
              {!editing && fStatus !== 'masuk' && (
                <View style={[styles.rangeBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                  <View style={styles.rangeHeaderRow}>
                    <Ionicons name="calendar-outline" size={16} color={theme.primary} />
                    <Text style={[styles.rangeTitle, { color: theme.text }]}>Durasi / Rentang Hari</Text>
                  </View>
                  <View style={styles.rangePresetRow}>
                    {[
                      { label: '1 Hari', days: 1 },
                      { label: '3 Hari', days: 3 },
                      { label: '5 Hari Kerja', days: 5 },
                      { label: '1 Minggu', days: 7 },
                    ].map((p) => {
                      const targetEnd =
                        p.days === 1
                          ? fDate
                          : p.days === 5
                            ? addDaysISO(fDate, 6)
                            : addDaysISO(fDate, p.days - 1);
                      const active =
                        (p.days === 1 && !fUseRange) ||
                        (p.days > 1 && fUseRange && fEndDate === targetEnd);
                      return (
                        <Pressable
                          key={p.label}
                          onPress={() => {
                            if (p.days === 1) {
                              setFUseRange(false);
                              setFEndDate(fDate);
                            } else {
                              setFUseRange(true);
                              setFSkipWeekends(true);
                              setFEndDate(
                                p.days === 5 ? addDaysISO(fDate, 6) : addDaysISO(fDate, p.days - 1)
                              );
                            }
                          }}
                          style={[
                            styles.rangePresetChip,
                            {
                              backgroundColor: active ? theme.primary : theme.card,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '700', color: active ? '#fff' : theme.textSecondary }}>
                            {p.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {fUseRange && (
                    <>
                      <Text style={[styles.subLabel, { color: theme.textSecondary, marginTop: 8 }]}>
                        Tanggal Selesai (YYYY-MM-DD)
                      </Text>
                      <TextInput
                        style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                        value={fEndDate}
                        onChangeText={setFEndDate}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={theme.textMuted}
                      />
                      <View style={styles.skipWeekendRow}>
                        <Ionicons name="checkbox" size={18} color={theme.primary} />
                        <Text style={{ fontSize: 12, color: theme.text, flex: 1 }}>
                          Sabtu & Minggu otomatis Libur (selalu dilewati)
                        </Text>
                      </View>
                      <Text style={[styles.modeHint, { color: theme.primary, fontWeight: '600' }]}>
                        Akan mengisi {expandDateRange(fDate.trim(), fEndDate.trim(), true).length} hari kerja ({fDate} s/d {fEndDate}).
                      </Text>
                    </>
                  )}
                </View>
              )}
                </>
              )}

              {fStatus === 'masuk' ? (
                <>
                  {!isVerifiedMasukEdit && (
                    <>
                  <Text style={[styles.label, { color: theme.text }]}>Waktu (Otomatis)</Text>
                  <View style={styles.rowInputs}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.subLabel, { color: theme.textSecondary }]}>Jam Masuk Statik</Text>
                      <TextInput
                        style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border, opacity: 0.6 }]}
                        value={fStatikMasuk}
                        editable={false}
                        placeholder="07:30"
                        placeholderTextColor={theme.textMuted}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.subLabel, { color: theme.textSecondary }]}>Jam Keluar</Text>
                      <TextInput
                        style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border, opacity: 0.6 }]}
                        value={fKeluar}
                        editable={false}
                        placeholder="16:30"
                        placeholderTextColor={theme.textMuted}
                      />
                    </View>
                  </View>
                  <Text style={[styles.modeHint, { color: theme.textSecondary }]}>
                    Otomatis: Senin-Kamis masuk 07:30 keluar 16:30, Jum'at masuk 07:30 keluar 15:30.
                  </Text>

                  <Text style={[styles.label, { color: theme.text }]}>
                    {isAdmin ? 'Jam Masuk Realtime' : 'Jam Masuk Realtime (Otomatis dari Lokasi)'}
                  </Text>
                  <View style={styles.rowInputs}>
                    <TextInput
                      style={[styles.input, { flex: 1, backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.primary, borderWidth: 1.5, opacity: isAdmin ? 1 : 0.8 }]}
                      value={fRealtimeMasuk}
                      onChangeText={setFRealtimeMasuk}
                      editable={isAdmin}
                      placeholder={isAdmin ? 'cth: 07:45' : 'Menunggu deteksi lokasi...'}
                      placeholderTextColor={theme.textMuted}
                    />
                    {isAdmin && (
                      <Button
                        mode="outlined"
                        icon="clock-outline"
                        onPress={setRealtimeToNow}
                        style={{ borderRadius: 10, borderColor: theme.primary }}
                        textColor={theme.primary}
                        compact
                      >
                        Sekarang
                      </Button>
                    )}
                  </View>
                  {!isAdmin && (
                    <View
                      style={[
                        styles.noteBox,
                        {
                          flexDirection: 'column',
                          alignItems: 'stretch',
                          gap: 8,
                          backgroundColor:
                            geoStatus === 'denied' || geoStatus === 'services_off'
                              ? isDark
                                ? 'rgba(239, 68, 68, 0.14)'
                                : '#FEF2F2'
                              : theme.primarySoft,
                          borderColor:
                            geoStatus === 'denied' || geoStatus === 'services_off'
                              ? isDark
                                ? 'rgba(248, 113, 113, 0.35)'
                                : '#FECACA'
                              : theme.border,
                        },
                      ]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Ionicons
                          name={
                            geoStatus === 'inside'
                              ? 'location'
                              : geoStatus === 'outside'
                              ? 'location-outline'
                              : geoStatus === 'checking'
                              ? 'sync'
                              : geoStatus === 'denied'
                              ? 'lock-closed'
                              : geoStatus === 'services_off'
                              ? 'navigate-outline'
                              : 'information-circle'
                          }
                          size={18}
                          color={
                            geoStatus === 'inside'
                              ? theme.success
                              : geoStatus === 'denied' || geoStatus === 'services_off'
                              ? '#DC2626'
                              : theme.primary
                          }
                        />
                        <Text style={[styles.noteText, { color: theme.text, flex: 1 }]}>
                          {geoStatus === 'inside'
                            ? `Anda berada di area ${geoLocationName || 'lokasi magang'}. Jam realtime terisi otomatis.`
                            : geoStatus === 'outside'
                            ? `Anda di luar area magang${
                                geoDistanceMeters != null && geofences.length > 0
                                  ? ` (terdekat: ${geoLocationName || geofences[0].name} ~${geoDistanceMeters}m)`
                                  : ''
                              }. Jam realtime akan terisi otomatis saat tiba di kantor/terminal.`
                            : geoStatus === 'denied'
                            ? 'Izin akses lokasi ditolak. Aktifkan izin lokasi di pengaturan atau catat jam manual di bawah agar tetap bisa absen.'
                            : geoStatus === 'services_off'
                            ? 'GPS / Lokasi HP sedang mati. Nyalakan GPS lalu cek ulang, atau catat jam manual di bawah.'
                            : geoStatus === 'checking'
                            ? 'Memeriksa lokasi GPS...'
                            : geoStatus === 'error'
                            ? 'Gagal membaca sinyal GPS. Coba cek lagi atau catat jam manual di bawah.'
                            : 'Lokasi magang belum diatur admin.'}
                        </Text>
                        {geofences.length > 0 && (
                          <Pressable
                            onPress={async () => {
                              const nowTime = await checkGeofence(true);
                              if (nowTime) {
                                setFRealtimeMasuk(formatWibHHMM(nowTime));
                              }
                            }}
                            hitSlop={6}
                          >
                            <Text style={[styles.noteText, { color: theme.primary, fontWeight: '700' }]}>
                              Cek
                            </Text>
                          </Pressable>
                        )}
                      </View>
                      {(geoStatus === 'denied' || geoStatus === 'services_off' || geoStatus === 'error') && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                          {(geoStatus === 'denied' || geoStatus === 'services_off') && (
                            <Button
                              mode="outlined"
                              compact
                              icon="cog-outline"
                              onPress={async () => {
                                if (Platform.OS !== 'web' && geoStatus === 'denied' && geoCanAskAgain) {
                                  const nowTime = await checkGeofence(true);
                                  if (nowTime) setFRealtimeMasuk(formatWibHHMM(nowTime));
                                } else {
                                  openLocationSettings();
                                }
                              }}
                              textColor={isDark ? '#FCA5A5' : '#DC2626'}
                              style={{ borderRadius: 9, borderColor: isDark ? '#F87171' : '#FCA5A5' }}
                            >
                              {Platform.OS === 'web'
                                ? 'Cara Izinkan Lokasi'
                                : !geoCanAskAgain || geoStatus === 'services_off'
                                  ? 'Buka Pengaturan'
                                  : 'Izinkan Lokasi'}
                            </Button>
                          )}
                          {!fRealtimeMasuk && (
                            <Button
                              mode="contained-tonal"
                              compact
                              icon="clock-check-outline"
                              onPress={useManualRealtimeFallback}
                              style={{ borderRadius: 9 }}
                            >
                              Isi Jam Sekarang (Tanpa GPS)
                            </Button>
                          )}
                        </View>
                      )}
                    </View>
                  )}
                    </>
                  )}

                  <Text style={[styles.label, { color: theme.text }]}>Kegiatan</Text>
                  <TextInput
                    style={[styles.input, styles.inputMultiline, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                    multiline
                    value={fKegiatan}
                    onChangeText={setFKegiatan}
                    placeholder="Tulis kegiatan yang dikerjakan hari ini..."
                    placeholderTextColor={theme.textMuted}
                  />
                  {!fKegiatan.trim() && <HelperText type="error">Kegiatan wajib diisi</HelperText>}

                  <Text style={[styles.label, { color: theme.text }]}>Keterangan</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                    value={fKeterangan}
                    onChangeText={setFKeterangan}
                    placeholder="Opsional"
                    placeholderTextColor={theme.textMuted}
                  />
                </>
              ) : fStatus === 'custom' ? (
                <>
                  <Text style={[styles.label, { color: theme.text }]}>Tulis Status / Alasan Kehadiran Custom</Text>
                  <View style={styles.customStatusInputRow}>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          flex: 1,
                          backgroundColor: theme.inputBg,
                          color: theme.text,
                          borderColor: '#8D6E63',
                          borderWidth: 1.5,
                        },
                      ]}
                      value={fCustomStatus}
                      onChangeText={setFCustomStatus}
                      placeholder="cth: Ada kegiatan penting di luar..."
                      placeholderTextColor={theme.textMuted}
                    />
                    {fCustomStatus.trim().length > 0 &&
                      !customStatusList.some((s) => s.toLowerCase() === fCustomStatus.trim().toLowerCase()) && (
                        <Pressable
                          style={[styles.savePresetBtn, { backgroundColor: '#8D6E63' }]}
                          onPress={handleAddCustomStatusPreset}
                        >
                          <Ionicons name="bookmark-outline" size={14} color="#fff" />
                          <Text style={styles.savePresetBtnText}>Simpan</Text>
                        </Pressable>
                      )}
                  </View>
                  {!fCustomStatus.trim() && (
                    <HelperText type="error">Status atau alasan kehadiran wajib diisi</HelperText>
                  )}

                  <Text style={[styles.subLabel, { color: theme.textSecondary, marginTop: 10 }]}>
                    Pilihan Cepat Alasan Lainnya (Ketuk untuk memilih):
                  </Text>
                  <View style={styles.customPresetRow}>
                    {customStatusList.map((preset) => {
                      const isSelected = fCustomStatus.trim().toLowerCase() === preset.toLowerCase();
                      return (
                        <View
                          key={preset}
                          style={[
                            styles.customPresetChip,
                            {
                              backgroundColor: isSelected ? '#8D6E63' : theme.primarySoft,
                              borderColor: isSelected ? '#8D6E63' : theme.border,
                            },
                          ]}
                        >
                          <Pressable
                            style={styles.customPresetTextWrap}
                            onPress={() => setFCustomStatus(preset)}
                          >
                            <Text
                              style={[
                                styles.customPresetText,
                                { color: isSelected ? '#fff' : theme.text },
                              ]}
                            >
                              {preset}
                            </Text>
                          </Pressable>
                          <Pressable
                            hitSlop={6}
                            onPress={() => handleRemoveCustomStatusPreset(preset)}
                            style={styles.customPresetRemove}
                          >
                            <Ionicons
                              name="close-circle"
                              size={15}
                              color={isSelected ? 'rgba(255,255,255,0.85)' : theme.textMuted}
                            />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>

                  <Text style={[styles.label, { color: theme.text }]}>Keterangan Tambahan (Opsional)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                    value={fKeterangan}
                    onChangeText={setFKeterangan}
                    placeholder="Catatan tambahan jika ada (opsional)"
                    placeholderTextColor={theme.textMuted}
                  />

                  <View style={[styles.noteBox, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                    <Ionicons name="information-circle" size={18} color="#8D6E63" />
                    <Text style={[styles.noteText, { color: theme.text }]}>
                      Alasan custom "{fCustomStatus.trim() || '...'}" akan langsung tertulis pada kartu absensi dan baris laporan Excel.
                    </Text>
                  </View>
                </>
              ) : (
                <>
                  <Text style={[styles.label, { color: theme.text }]}>Keterangan / Alasan (Opsional)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                    value={fKeterangan}
                    onChangeText={setFKeterangan}
                    placeholder={
                      fStatus === 'sekolah'
                        ? 'cth: Ujian sekolah / Bimbingan / Lomba di sekolah'
                        : fStatus === 'sakit'
                          ? 'cth: Demam / Surat keterangan dokter'
                          : fStatus === 'izin'
                            ? 'cth: Urusan keluarga / Keperluan mendesak'
                            : fStatus === 'alpha'
                              ? 'cth: Tanpa konfirmasi'
                              : 'Catatan tambahan jika ada (opsional)'
                    }
                    placeholderTextColor={theme.textMuted}
                  />
                  <View style={[styles.noteBox, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                    <Ionicons name="information-circle" size={18} color={theme.primary} />
                    <Text style={[styles.noteText, { color: theme.text }]}>
                      Status "{STATUS_LABEL[fStatus]}" dipilih. Tidak perlu mengisi jam — akan otomatis tercatat sebagai {STATUS_LABEL[fStatus]}{fKeterangan.trim() ? ` (${fKeterangan.trim()})` : ''} pada laporan Excel.
                    </Text>
                  </View>
                </>
              )}

              <Button
                mode="contained"
                onPress={handleSubmit}
                loading={submitting}
                style={[styles.saveButton, { backgroundColor: theme.primary }]}
                disabled={
                  submitting ||
                  !fDate.trim() ||
                  (fStatus === 'masuk' && !fKegiatan.trim()) ||
                  (fStatus === 'custom' && !fCustomStatus.trim())
                }
              >
                {editing ? 'Simpan Perubahan' : 'Simpan Data'}
              </Button>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Alert Petunjuk: Wajib Lengkapi Profil di Halaman Profil Sebelum Isi Absensi */}
      <Modal
        visible={profileGuideVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setProfileGuideVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setProfileGuideVisible(false)} />
          <View style={[styles.guideModalCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={[styles.guideIconCircle, { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7' }]}>
              <Ionicons name="person-circle" size={34} color={isDark ? '#FBBF24' : '#D97706'} />
            </View>
            <Text style={[styles.guideTitle, { color: theme.text }]}>
              Lengkapi Profil untuk Mengisi Kegiatan
            </Text>
            <Text style={[styles.guideDesc, { color: theme.textSecondary }]}>
              Jam kedatangan realtime (GPS geofence) tetap tercatat otomatis saat Anda berada di lokasi magang. Namun, untuk mengisi kegiatan absensi, Anda wajib melengkapi data profil di halaman <Text style={{ fontWeight: '700', color: theme.text }}>Profil</Text>.
            </Text>

            {missingProfileFields.length > 0 && (
              <View
                style={[
                  styles.guideMissingBox,
                  {
                    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
                    borderColor: isDark ? 'rgba(248, 113, 113, 0.30)' : '#FECACA',
                  },
                ]}
              >
                <Text style={[styles.guideBoxHeading, { color: isDark ? '#FCA5A5' : '#B91C1C' }]}>
                  Data yang belum diisi:
                </Text>
                <Text style={[styles.guideBoxList, { color: isDark ? '#FECACA' : '#991B1B' }]}>
                  {missingProfileFields.map((f) => `• ${f}`).join('\n')}
                </Text>
              </View>
            )}

            <View
              style={[
                styles.guideStepsBox,
                {
                  backgroundColor: isDark ? 'rgba(59, 130, 246, 0.12)' : '#EFF6FF',
                  borderColor: isDark ? 'rgba(96, 165, 250, 0.28)' : '#BFDBFE',
                },
              ]}
            >
              <Text style={[styles.guideBoxHeading, { color: theme.primary }]}>
                Cara mengisi profil:
              </Text>
              <Text style={[styles.guideStepsText, { color: theme.text }]}>
                1. Ketuk tombol <Text style={{ fontWeight: '700' }}>"Buka Halaman Profil"</Text> di bawah (atau pilih tab <Text style={{ fontWeight: '700' }}>Profil</Text> di menu bawah).{'\n'}
                2. Lengkapi Nama, Asal Sekolah/Kampus, Jurusan, Unit Penempatan, dan Periode Magang.{'\n'}
                3. Ketuk <Text style={{ fontWeight: '700' }}>"Simpan Profil"</Text>, lalu kembali ke Laporan Absensi.
              </Text>
            </View>

            <View style={styles.guideBtnRow}>
              <Button
                mode="outlined"
                onPress={() => setProfileGuideVisible(false)}
                style={[styles.guideCancelBtn, { borderColor: theme.border }]}
                textColor={theme.textSecondary}
              >
                Nanti
              </Button>
              <Button
                mode="contained"
                icon="account-edit"
                onPress={goToProfilePage}
                style={[styles.guideGoBtn, { backgroundColor: theme.primary }]}
              >
                Buka Halaman Profil
              </Button>
            </View>
          </View>
        </View>
      </Modal>

      {showAttendanceFaceModal && currentUser && (
        <Modal
          visible={showAttendanceFaceModal}
          animationType="slide"
          onRequestClose={() => setShowAttendanceFaceModal(false)}
        >
          <FaceVerificationScreen
            pending={{ mode: 'attendance_verify', pendingToken: '', user: currentUser }}
            onSuccess={() => {
              setShowAttendanceFaceModal(false);
            }}
            onAttendanceVerified={(attRes) => {
              setShowAttendanceFaceModal(false);
              if (Array.isArray(attRes.absensiEntries)) {
                setEntries(attRes.absensiEntries as Entry[]);
                entriesRef.current = attRes.absensiEntries as Entry[];
              }
              fetchAppDataStatus()
                .then((st) => {
                  if (st) lastRevRef.current = st.rev;
                })
                .catch(() => {});
            }}
            onCancel={() => setShowAttendanceFaceModal(false)}
          />
        </Modal>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  pageContainer: { flex: 1, width: '100%', alignSelf: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headerBar: {
    flexDirection: 'row', alignItems: 'center', padding: 16,
    borderBottomWidth: 1, elevation: 2,
  },
  headerTitle: { fontSize: 17, fontWeight: 'bold', marginLeft: 10, flex: 1 },
  headerAction: { padding: 4 },
  backButton: { marginRight: 6 },
  yearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 10 },
  yearBtn: { borderWidth: 1, borderRadius: 8, padding: 4, backgroundColor: 'transparent' },
  yearText: { fontSize: 16, fontWeight: '700' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 6 },
  monthPill: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 30,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthPillText: { fontSize: 11.5, fontWeight: '600' },
  statsRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 10 },
  statCardWrap: { flex: 1 },
  statCard: { flex: 1, borderRadius: 14, elevation: 1, shadowColor: '#0F172A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 6 },
  statContent: { alignItems: 'center', paddingVertical: 10, gap: 2 },
  statNumber: { fontSize: 15, fontWeight: '700' },
  statLabel: { fontSize: 10 },
  actionRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 12, marginBottom: 8 },
  exportBtn: { flex: 1, borderRadius: 12 },
  itemCard: {
    borderRadius: 16, marginBottom: 12, overflow: 'hidden',
    elevation: 2, shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.07, shadowRadius: 8,
  },
  itemAccent: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  itemContent: { paddingLeft: 18 },
  itemHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dateBubble: {
    width: 38, height: 38, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
  },
  dateBubbleDay: { fontSize: 16, fontWeight: '800' },
  itemDate: { fontSize: 13, fontWeight: '700' },
  itemDay: { fontSize: 11, marginTop: 1 },
  statusBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3,
  },
  statusBadgeText: { fontSize: 10, fontWeight: '700' },
  timeChipRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  timeChip: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 6,
  },
  timeChipLabel: { fontSize: 9, fontWeight: '600' },
  timeChipValue: { fontSize: 13, fontWeight: '700', marginTop: 1 },
  kegiatanBox: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 6,
    borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 10,
  },
  kegiatanText: { flex: 1, fontSize: 12.5, lineHeight: 18 },
  cardActionRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6,
  },
  actionBtnText: { fontSize: 11, fontWeight: '700' },
  fillBlankBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    borderWidth: 1, borderStyle: 'dashed', borderRadius: 8, paddingVertical: 7, marginTop: 12,
  },
  statusRowMerged: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderWidth: 1, borderRadius: 10, paddingVertical: 10, marginTop: 12,
  },
  statusMergedText: { fontSize: 13, fontWeight: '700' },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusOption: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7,
  },
  statusOptionText: { fontSize: 12, fontWeight: '700' },
  rangeBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
  },
  rangeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  rangeTitle: { fontSize: 12.5, fontWeight: '700' },
  rangePresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  rangePresetChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  skipWeekendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  customStatusInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  savePresetBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 12, paddingVertical: 11, borderRadius: 10,
  },
  savePresetBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  customPresetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  customPresetChip: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1, borderRadius: 999, paddingLeft: 12, paddingRight: 6, paddingVertical: 5,
  },
  customPresetTextWrap: { paddingRight: 6 },
  customPresetText: { fontSize: 12, fontWeight: '600' },
  customPresetRemove: { padding: 2 },
  noteBox: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 16,
  },
  noteText: { flex: 1, fontSize: 12, lineHeight: 18 },
  iconBtn: { padding: 6, marginLeft: 2 },
  itemKegiatan: { fontSize: 13, marginTop: 8, lineHeight: 19 },
  itemKet: { fontSize: 11, marginTop: 4 },
  empty: { alignItems: 'center', marginTop: 70, gap: 8 },
  emptyText: { fontSize: 14, fontWeight: '600' },
  emptyHint: { fontSize: 12 },
  fab: { position: 'absolute', right: 20, bottom: 24, borderRadius: 16 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  modalCard: { borderRadius: 20, padding: 18, maxHeight: '88%', maxWidth: 540, width: '100%', alignSelf: 'center' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 16, fontWeight: 'bold' },
  label: { fontSize: 13, fontWeight: '600', marginTop: 12, marginBottom: 6 },
  subLabel: { fontSize: 11, fontWeight: '500', marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  inputMultiline: { minHeight: 80, textAlignVertical: 'top' },
  rowInputs: { flexDirection: 'row', gap: 10 },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 5, borderWidth: 1.5, borderRadius: 10, paddingVertical: 8,
  },
  modeText: { fontSize: 12, fontWeight: '600' },
  modeHint: { fontSize: 11, marginTop: 6, lineHeight: 16 },
  saveButton: { marginTop: 18, borderRadius: 10 },
  profileAlertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  profileAlertIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileAlertTitle: { fontSize: 12.5, fontWeight: '800' },
  profileAlertDesc: { fontSize: 11.5, marginTop: 2, lineHeight: 16 },
  profileAlertBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  profileAlertBtnText: { color: '#fff', fontSize: 11.5, fontWeight: '700' },
  guideModalCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.2,
    shadowRadius: 24,
    elevation: 8,
  },
  guideIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  guideTitle: { fontSize: 17, fontWeight: '800', textAlign: 'center' },
  guideDesc: { fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 19 },
  guideMissingBox: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    marginTop: 14,
  },
  guideStepsBox: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
  },
  guideBoxHeading: { fontSize: 12, fontWeight: '800', marginBottom: 4 },
  guideBoxList: { fontSize: 12, lineHeight: 18 },
  guideStepsText: { fontSize: 12, lineHeight: 18.5 },
  guideBtnRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginTop: 18,
  },
  guideCancelBtn: { borderRadius: 10 },
  guideGoBtn: { flex: 1, borderRadius: 10 },
});
