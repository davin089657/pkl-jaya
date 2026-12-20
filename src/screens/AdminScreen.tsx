import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  Pressable,
  FlatList,
  Modal,
  ScrollView,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { Text, Card, Button } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import { getStoredToken } from '../lib/auth';
import { getServerUrl, GeofenceZone } from '../lib/sync';
import { getLocationPositionSafe, todayISO } from '../lib/geofence';
import { showAlert } from '../lib/alert';
import { GeofenceMapPreview } from '../components/GeofenceMapPreview';
import {
  fetchAdminLateNotifications,
  fetchAdminSecurityAlerts,
  formatLateDuration,
  LateNotificationItem,
  markAdminNotificationsRead,
  markAdminSecurityAlertsRead,
  notifyAdminOfNewLateArrivals,
  SecurityAlertItem,
} from '../lib/adminNotifications';

const MONTHS = [
  { key: '1', label: 'Jan' },
  { key: '2', label: 'Feb' },
  { key: '3', label: 'Mar' },
  { key: '4', label: 'Apr' },
  { key: '5', label: 'Mei' },
  { key: '6', label: 'Jun' },
  { key: '7', label: 'Jul' },
  { key: '8', label: 'Ags' },
  { key: '9', label: 'Sep' },
  { key: '10', label: 'Okt' },
  { key: '11', label: 'Nov' },
  { key: '12', label: 'Des' },
];

const STATUS_OPTIONS = ['masuk', 'sekolah', 'izin', 'sakit', 'alpha', 'libur', 'custom'];
const RADIUS_PRESETS = ['30', '50', '100', '150', '300', '500'];
const PRIORITY_OPTIONS = ['Tinggi', 'Sedang', 'Rendah'];

/** Ekstrak latitude & longitude dari link Google Maps atau teks koordinat bebas */
function parseCoordsFromText(raw: string): { lat: number; lng: number } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const patterns = [
    /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&](?:q|ll|query)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
    /(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = parseFloat(m[1]);
      const lng = parseFloat(m[2]);
      if (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }
  }
  return null;
}
const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

function isValidCalendarISO(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function offsetDaysISO(offset: number): string {
  const base = todayISO();
  const [y, m, d] = base.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d + offset);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function getDefaultScheduleTimes(iso: string): { masuk: string; keluar: string } {
  if (!iso || !iso.includes('-')) return { masuk: '07:30', keluar: '16:30' };
  const [y, m, d] = iso.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  if (day === 5) return { masuk: '07:30', keluar: '15:30' };
  return { masuk: '07:30', keluar: '16:30' };
}

function formatDate(iso?: string): string {
  if (!iso || !iso.includes('-')) return iso || '-';
  const [y, m, d] = iso.split('-');
  const idx = parseInt(m, 10) - 1;
  return `${d} ${['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'][idx] || m} ${y}`;
}

interface AdminUser {
  sub: string;
  name: string;
  email: string | null;
  username: string | null;
  role: string;
  provider?: string;
  lastLoginAt: string | null;
  attendanceCount: number;
  reportCount: number;
  faceEnrolled?: boolean;
  faceEnrolledAt?: string | null;
  facePhotoUrl?: string | null;
}

interface AdminEntry {
  id: string;
  date: string;
  status: string;
  customStatus?: string;
  jamStatikMasuk: string;
  jamRealtimeMasuk: string;
  jamKeluar: string;
  kegiatan: string;
  keterangan: string;
  faceVerified?: boolean;
  faceVerifiedTime?: string;
}

interface AdminReport {
  id: string | number;
  title: string;
  from?: string;
  sender?: string;
  date: string;
  priority?: string;
  desc?: string;
  image?: string | null;
}

interface EditableGeoZone {
  id: string;
  name: string;
  lat: string;
  lng: string;
  radius: string;
}

const DEFAULT_GEO_LAT = '-0.146200';
const DEFAULT_GEO_LNG = '109.403800';

export default function AdminScreen() {
  const navigation = useNavigation<{ goBack: () => void }>();
  const { theme, isDark } = useThemeMode();
  const { horizontalPadding, contentMaxWidth } = useResponsive();

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [tab, setTab] = useState<'absensi' | 'kegiatan'>('absensi');
  const [userData, setUserData] = useState<{ absensiEntries?: AdminEntry[]; reports?: AdminReport[] } | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [month, setMonth] = useState<string>(`${new Date().getMonth() + 1}`);
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const selectUserSeqRef = useRef(0);

  const [geoZones, setGeoZones] = useState<EditableGeoZone[]>([
    { id: 'loc_1', name: 'Kantor Utama', lat: '', lng: '', radius: '50' },
  ]);
  const [activeZoneId, setActiveZoneId] = useState<string>('loc_1');
  const [mapDragging, setMapDragging] = useState(false);
  const [savingGeo, setSavingGeo] = useState(false);
  const [locatingGeo, setLocatingGeo] = useState(false);
  const [geoMsg, setGeoMsg] = useState('');
  const [geoLinkInput, setGeoLinkInput] = useState('');
  const [placeQuery, setPlaceQuery] = useState('');
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [placeResults, setPlaceResults] = useState<{ label: string; lat: string; lon: string }[]>([]);

  const activeZone = useMemo(
    () => geoZones.find((z) => z.id === activeZoneId) || geoZones[0],
    [geoZones, activeZoneId]
  );

  const updateActiveZone = useCallback(
    (patch: Partial<EditableGeoZone>) => {
      setGeoZones((prev) =>
        prev.map((z) => (z.id === (activeZone?.id || activeZoneId) ? { ...z, ...patch } : z))
      );
    },
    [activeZone?.id, activeZoneId]
  );

  const parsedAllZones = useMemo<GeofenceZone[]>(
    () =>
      geoZones
        .map((z) => ({
          id: z.id,
          name: z.name.trim() || 'Lokasi Magang',
          lat: parseFloat(z.lat),
          lng: parseFloat(z.lng),
          radius: parseFloat(z.radius) || 100,
        }))
        .filter((z) => Number.isFinite(z.lat) && Number.isFinite(z.lng)),
    [geoZones]
  );

  const [entryModal, setEntryModal] = useState(false);
  const [entryTargetUser, setEntryTargetUser] = useState<AdminUser | null>(null);
  const [editEntryId, setEditEntryId] = useState<string | null>(null);
  const [eDate, setEDate] = useState('');
  const [eStatus, setEStatus] = useState('masuk');
  const [eCustom, setECustom] = useState('');
  const [eStatik, setEStatik] = useState('');
  const [eRealtime, setERealtime] = useState('');
  const [eKeluar, setEKeluar] = useState('');
  const [eKegiatan, setEKegiatan] = useState('');
  const [eKet, setEKet] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);

  const [createUserModal, setCreateUserModal] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);

  const [reportModal, setReportModal] = useState(false);
  const [editReportId, setEditReportId] = useState<string | null>(null);
  const [rTitle, setRTitle] = useState('');
  const [rDate, setRDate] = useState('');
  const [rFrom, setRFrom] = useState('');
  const [rPriority, setRPriority] = useState('Sedang');
  const [rDesc, setRDesc] = useState('');
  const [savingReport, setSavingReport] = useState(false);

  const [lateNotifications, setLateNotifications] = useState<LateNotificationItem[]>([]);
  const [lateCutoff, setLateCutoff] = useState('08:00');
  const [lateUnreadCount, setLateUnreadCount] = useState(0);
  const [lateTodayCount, setLateTodayCount] = useState(0);
  const [lateFilter, setLateFilter] = useState<'today' | 'unread' | 'all'>('today');
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertItem[]>([]);
  const [securityUnreadCount, setSecurityUnreadCount] = useState(0);
  const [resettingFaceSub, setResettingFaceSub] = useState<string | null>(null);

  const api = useCallback(async (path: string, method = 'GET', body?: any) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const [base, token] = await Promise.all([getServerUrl(), getStoredToken()]);
      if (!base) return { ok: false, json: null };
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'text/plain;charset=utf-8', 'X-Auth-Token': token || '' },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const json = await res.json().catch(() => null);
      return { ok: res.ok && json && json.ok !== false, json };
    } catch {
      return { ok: false, json: null };
    } finally {
      clearTimeout(timer);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    const res = await api('/admin/users');
    if (res.ok && Array.isArray(res.json.users)) setUsers(res.json.users);
    setLoadingUsers(false);
  }, [api]);

  const loadSettings = useCallback(async () => {
    const res = await api('/settings');
    if (res.ok) {
      const rawList = Array.isArray(res.json?.geofences) && res.json.geofences.length > 0
        ? res.json.geofences
        : res.json?.geofence
          ? [res.json.geofence]
          : [];
      if (rawList.length > 0) {
        const mapped: EditableGeoZone[] = rawList.map((g: any, idx: number) => ({
          id: typeof g?.id === 'string' && g.id.trim() ? g.id.trim() : `loc_${idx + 1}`,
          name:
            typeof g?.name === 'string' && g.name.trim()
              ? g.name.trim()
              : idx === 0
                ? 'Kantor Utama'
                : `Lokasi ${idx + 1}`,
          lat: g?.lat != null ? String(g.lat) : '',
          lng: g?.lng != null ? String(g.lng) : '',
          radius: g?.radius != null ? String(g.radius) : idx === 0 ? '50' : '100',
        }));
        setGeoZones(mapped);
        setActiveZoneId(mapped[0].id);
      }
    }
  }, [api]);

  const loadLateNotifications = useCallback(async () => {
    const [res, sec] = await Promise.all([
      fetchAdminLateNotifications(),
      fetchAdminSecurityAlerts(),
    ]);
    if (res) {
      setLateNotifications(res.notifications);
      setLateCutoff(res.cutoff);
      setLateUnreadCount(res.unreadCount);
      setLateTodayCount(res.todayLateCount);
      notifyAdminOfNewLateArrivals(res.notifications).catch(() => {});
    }
    if (sec) {
      setSecurityAlerts(sec.alerts);
      setSecurityUnreadCount(sec.unreadCount);
    }
  }, []);

  const handleMarkSecurityAllRead = async () => {
    const updated = await markAdminSecurityAlertsRead({ all: true });
    if (updated) {
      setSecurityAlerts(updated.alerts);
      setSecurityUnreadCount(updated.unreadCount);
    }
  };

  const handleResetUserFace = (u: AdminUser) => {
    showAlert(
      'Reset Verifikasi Wajah?',
      `Wajah terdaftar milik ${u.name || u.email} akan dihapus sehingga peserta diminta mendaftarkan wajah baru saat login berikutnya.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Reset Wajah',
          style: 'destructive',
          onPress: async () => {
            setResettingFaceSub(u.sub);
            const res = await api('/admin/reset-face', 'POST', { sub: u.sub });
            setResettingFaceSub(null);
            if (!res.ok) {
              showAlert('Gagal', res.json?.error || 'Tidak dapat mereset wajah peserta.');
              return;
            }
            setUsers((prev) =>
              prev.map((x) => (x.sub === u.sub ? { ...x, faceEnrolled: false, faceEnrolledAt: null } : x))
            );
            if (selected && selected.sub === u.sub) {
              setSelected({ ...selected, faceEnrolled: false, faceEnrolledAt: null });
            }
            showAlert('Berhasil', `Data wajah ${u.name || u.email} telah direset.`);
          },
        },
      ]
    );
  };

  const handleMarkLateRead = async (item: LateNotificationItem) => {
    if (!item.read) {
      const updated = await markAdminNotificationsRead({ id: item.id });
      if (updated) {
        setLateNotifications(updated.notifications);
        setLateUnreadCount(updated.unreadCount);
        setLateTodayCount(updated.todayLateCount);
      }
    }
    const targetUser = users.find((u) => u.sub === item.sub);
    if (targetUser) {
      if (item.date && item.date.includes('-')) {
        const [yStr, mStr] = item.date.split('-');
        const yNum = parseInt(yStr, 10);
        const mNum = parseInt(mStr, 10);
        if (!isNaN(yNum)) setYear(yNum);
        if (!isNaN(mNum)) setMonth(String(mNum));
      }
      setTab('absensi');
      selectUser(targetUser);
    }
  };

  const handleMarkAllLateRead = async () => {
    setMarkingAllRead(true);
    const updated = await markAdminNotificationsRead({ all: true });
    setMarkingAllRead(false);
    if (updated) {
      setLateNotifications(updated.notifications);
      setLateUnreadCount(updated.unreadCount);
      setLateTodayCount(updated.todayLateCount);
    }
  };

  useEffect(() => {
    loadUsers();
    loadSettings();
    loadLateNotifications();
    const timer = setInterval(loadLateNotifications, 30000);
    return () => clearInterval(timer);
  }, [loadUsers, loadSettings, loadLateNotifications]);

  const todayLateBySub = useMemo(() => {
    const map = new Map<string, LateNotificationItem>();
    for (const item of lateNotifications) {
      if (item.isToday) map.set(item.sub, item);
    }
    return map;
  }, [lateNotifications]);

  const visibleLateNotifications = useMemo(() => {
    if (lateFilter === 'today') return lateNotifications.filter((n) => n.isToday);
    if (lateFilter === 'unread') return lateNotifications.filter((n) => !n.read);
    return lateNotifications.slice(0, 30);
  }, [lateNotifications, lateFilter]);

  const selectUser = async (u: AdminUser) => {
    const seq = ++selectUserSeqRef.current;
    setSelected(u);
    setUserData(null);
    setLoadingData(true);
    const res = await api(`/admin/user-data?sub=${encodeURIComponent(u.sub)}`);
    if (selectUserSeqRef.current !== seq) return;
    if (res.ok) {
      setUserData({ absensiEntries: res.json.absensiEntries || [], reports: res.json.reports || [] });
    }
    setLoadingData(false);
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q)
    );
  }, [users, search]);

  const monthEntries = useMemo(() => {
    const list = userData?.absensiEntries || [];
    return list
      .filter((e) => {
        if (!e?.date || !e.date.includes('-')) return false;
        const [y, m] = e.date.split('-').map((x) => parseInt(x, 10));
        return y === year && m === parseInt(month, 10);
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [userData, month, year]);

  const handleAddGeoZone = () => {
    if (geoZones.length >= 20) {
      setGeoMsg('Maksimal 20 lokasi geofence.');
      return;
    }
    const baseLat = parseFloat(activeZone?.lat || '');
    const baseLng = parseFloat(activeZone?.lng || '');
    const nextIdx = geoZones.length + 1;
    const newId = `loc_${Date.now().toString(36)}_${nextIdx}`;
    const defaultName = nextIdx === 2 ? 'Terminal Bandara' : `Lokasi ${nextIdx}`;
    const nextLat = Number.isFinite(baseLat) ? (baseLat + 0.0012).toFixed(6) : DEFAULT_GEO_LAT;
    const nextLng = Number.isFinite(baseLng) ? (baseLng + 0.0012).toFixed(6) : DEFAULT_GEO_LNG;
    const newZone: EditableGeoZone = {
      id: newId,
      name: defaultName,
      lat: nextLat,
      lng: nextLng,
      radius: nextIdx === 2 ? '100' : '100',
    };
    setGeoZones((prev) => [...prev, newZone]);
    setActiveZoneId(newId);
    setGeoLinkInput('');
    setGeoMsg(`Titik baru "${defaultName}" ditambahkan. Geser peta ke lokasi tujuan lalu klik Simpan Semua Lokasi.`);
  };

  const handleRemoveActiveZone = () => {
    if (geoZones.length <= 1 || !activeZone) return;
    const remaining = geoZones.filter((z) => z.id !== activeZone.id);
    setGeoZones(remaining);
    setActiveZoneId(remaining[0].id);
    setGeoMsg(`Lokasi "${activeZone.name}" dihapus dari daftar. Klik Simpan Semua Lokasi untuk menerapkan.`);
  };

  const saveGeofence = async () => {
    const payloadZones: GeofenceZone[] = [];
    for (let i = 0; i < geoZones.length; i++) {
      const z = geoZones[i];
      const lat = parseFloat(z.lat);
      const lng = parseFloat(z.lng);
      const radius = parseFloat(z.radius);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        setActiveZoneId(z.id);
        setGeoMsg(`Koordinat untuk "${z.name || `Lokasi ${i + 1}`}" tidak valid (lat -90..90, lng -180..180).`);
        return;
      }
      payloadZones.push({
        id: z.id,
        name: z.name.trim() || (i === 0 ? 'Kantor Utama' : `Lokasi ${i + 1}`),
        lat,
        lng,
        radius: Number.isFinite(radius) && radius > 0 ? Math.min(5000, Math.max(10, Math.round(radius))) : 100,
      });
    }
    setSavingGeo(true);
    const res = await api('/admin/settings', 'POST', {
      geofence: payloadZones[0],
      geofences: payloadZones,
    });
    setSavingGeo(false);
    if (res.ok && Array.isArray(res.json?.geofences)) {
      const synced: EditableGeoZone[] = res.json.geofences.map((g: any, idx: number) => ({
        id: g.id || `loc_${idx + 1}`,
        name: g.name || `Lokasi ${idx + 1}`,
        lat: String(g.lat),
        lng: String(g.lng),
        radius: String(g.radius),
      }));
      setGeoZones(synced);
      if (!synced.some((s) => s.id === activeZoneId) && synced[0]) {
        setActiveZoneId(synced[0].id);
      }
      setGeoMsg(`Berhasil menyimpan ${synced.length} lokasi geofence aktif.`);
    } else {
      setGeoMsg(res.json?.error || 'Gagal menyimpan lokasi geofence.');
    }
  };

  const handleUseCurrentLocation = async () => {
    setLocatingGeo(true);
    setGeoMsg('Mengambil lokasi GPS perangkat Anda...');
    try {
      const loc = await getLocationPositionSafe(true);
      if (!loc.ok) {
        setGeoMsg(
          loc.reason === 'denied'
            ? 'Izin lokasi ditolak. Aktifkan izin lokasi di browser/HP Anda.'
            : loc.reason === 'services_off'
              ? 'GPS / Lokasi perangkat belum aktif. Nyalakan GPS terlebih dahulu.'
              : 'Gagal mengambil GPS. Anda bisa geser peta, cari nama tempat, atau tempel link Google Maps.'
        );
        return;
      }
      updateActiveZone({
        lat: loc.latitude.toFixed(6),
        lng: loc.longitude.toFixed(6),
      });
      setGeoMsg(`GPS perangkat dipasang ke "${activeZone?.name || 'Lokasi'}". Geser peta jika perlu lalu klik Simpan.`);
    } catch {
      setGeoMsg('Gagal mengambil GPS. Anda bisa geser peta, cari nama tempat, atau tempel link Google Maps.');
    } finally {
      setLocatingGeo(false);
    }
  };

  const handleSmartPaste = (text: string) => {
    setGeoLinkInput(text);
    const parsed = parseCoordsFromText(text);
    if (parsed) {
      updateActiveZone({
        lat: parsed.lat.toFixed(6),
        lng: parsed.lng.toFixed(6),
      });
      setGeoMsg(`Koordinat otomatis dipasang ke "${activeZone?.name || 'Lokasi'}" (${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}).`);
    }
  };

  const handleSearchPlace = async () => {
    const q = placeQuery.trim();
    if (!q) return;
    setSearchingPlace(true);
    setPlaceResults([]);
    setGeoMsg('');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=4&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'id',
          ...(Platform.OS !== 'web' ? { 'User-Agent': 'PKLJayaApp/1.3.8 (https://pkljaya.my.id)' } : {}),
        },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        setGeoMsg('Layanan pencarian peta sedang sibuk. Coba lagi sebentar atau tempel link Google Maps.');
        return;
      }
      const data = await res.json().catch(() => null);
      if (Array.isArray(data) && data.length > 0) {
        setPlaceResults(
          data.map((d: any) => ({
            label: String(d.display_name || q),
            lat: String(d.lat),
            lon: String(d.lon),
          }))
        );
      } else {
        setGeoMsg('Tempat tidak ditemukan. Coba kata kunci lebih spesifik atau tempel link Google Maps.');
      }
    } catch {
      setGeoMsg('Gagal mencari tempat (periksa koneksi internet). Anda bisa tempel link Google Maps.');
    } finally {
      clearTimeout(timer);
      setSearchingPlace(false);
    }
  };

  const openGoogleMapsPreview = () => {
    const lat = parseFloat(activeZone?.lat || '');
    const lng = parseFloat(activeZone?.lng || '');
    if (!isFinite(lat) || !isFinite(lng)) return;
    const url = `https://www.google.com/maps?q=${lat},${lng}`;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank');
    } else {
      Linking.openURL(url).catch(() => {});
    }
  };

  const openAddEntry = (target: AdminUser) => {
    const iso = todayISO();
    const times = getDefaultScheduleTimes(iso);
    setEntryTargetUser(target);
    setEditEntryId(null);
    setEDate(iso);
    setEStatus('masuk');
    setECustom('');
    setEStatik(times.masuk);
    setERealtime(times.masuk);
    setEKeluar(times.keluar);
    setEKegiatan('');
    setEKet('Diinputkan oleh admin');
    setEntryModal(true);
  };

  const openEntry = (e: AdminEntry) => {
    setEntryTargetUser(selected);
    setEditEntryId(String(e.id));
    setEDate(e.date || '');
    setEStatus(e.status || 'masuk');
    setECustom(e.customStatus || '');
    setEStatik(e.jamStatikMasuk || '');
    setERealtime(e.jamRealtimeMasuk || '');
    setEKeluar(e.jamKeluar || '');
    setEKegiatan(e.kegiatan || '');
    setEKet(e.keterangan || '');
    setEntryModal(true);
  };

  const saveEntry = async () => {
    const target = entryTargetUser || selected;
    if (!target) return;
    const cleanDate = eDate.trim();
    if (!isValidCalendarISO(cleanDate)) {
      return showAlert('Tanggal tidak valid', 'Gunakan tanggal kalender valid format YYYY-MM-DD (contoh: 2026-12-01).');
    }
    setSavingEntry(true);
    const payloadEntry: AdminEntry = {
      id: editEntryId || '',
      date: cleanDate,
      status: eStatus,
      customStatus: eStatus === 'custom' ? eCustom.trim() : undefined,
      jamStatikMasuk: eStatus === 'masuk' ? eStatik.trim() : '',
      jamRealtimeMasuk: eStatus === 'masuk' ? eRealtime.trim() : '',
      jamKeluar: eStatus === 'masuk' ? eKeluar.trim() : '',
      kegiatan: eKegiatan.trim(),
      keterangan: eKet.trim(),
    };
    const res = await api('/admin/add-attendance', 'POST', {
      sub: target.sub,
      entry: payloadEntry,
    });
    setSavingEntry(false);
    if (!res.ok) {
      return showAlert('Gagal', res.json?.error || 'Tidak dapat menyimpan absensi.');
    }
    const nextEntries: AdminEntry[] = Array.isArray(res.json?.entries) ? res.json.entries : [];
    if (selected && selected.sub === target.sub) {
      setUserData((prev) => ({ ...(prev || {}), absensiEntries: nextEntries }));
      const [yStr, mStr] = cleanDate.split('-');
      const yNum = parseInt(yStr, 10);
      const mNum = parseInt(mStr, 10);
      if (!isNaN(yNum)) setYear(yNum);
      if (!isNaN(mNum)) setMonth(String(mNum));
    }
    setUsers((prev) =>
      prev.map((u) => (u.sub === target.sub ? { ...u, attendanceCount: nextEntries.length } : u))
    );
    loadLateNotifications();
    setEntryModal(false);
    showAlert(
      editEntryId ? 'Absensi Diperbarui' : 'Absensi Berhasil Dibuat',
      `Absensi tanggal ${formatDate(cleanDate)} untuk ${target.name || target.email || 'peserta'} sudah tersimpan dan langsung masuk ke laporan absensinya.`
    );
  };

  const deleteEntry = () => {
    const target = entryTargetUser || selected;
    if (!target || !editEntryId || !userData) return;
    showAlert(
      'Hapus Absensi?',
      `Hapus catatan absensi tanggal ${formatDate(eDate)} milik ${target.name || target.email || 'peserta'}?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            setSavingEntry(true);
            const remaining = (userData.absensiEntries || []).filter((e) => String(e.id) !== String(editEntryId));
            const res = await api('/admin/update-attendance', 'POST', { sub: target.sub, entries: remaining });
            setSavingEntry(false);
            if (!res.ok) return showAlert('Gagal', 'Tidak dapat menghapus absensi.');
            setUserData({ ...userData, absensiEntries: remaining });
            setUsers((prev) =>
              prev.map((u) => (u.sub === target.sub ? { ...u, attendanceCount: remaining.length } : u))
            );
            loadLateNotifications();
            setEntryModal(false);
          },
        },
      ]
    );
  };

  const handleCreateUser = async (openAbsenAfter = true) => {
    const cleanName = newUserName.trim();
    const cleanEmail = newUserEmail.trim().toLowerCase();
    if (!cleanName) return showAlert('Nama wajib diisi', 'Masukkan nama lengkap peserta.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return showAlert('Email tidak valid', 'Masukkan alamat email Google / email peserta yang benar.');
    }
    setCreatingUser(true);
    const res = await api('/admin/create-user', 'POST', { name: cleanName, email: cleanEmail });
    setCreatingUser(false);
    if (!res.ok || !res.json?.user) {
      return showAlert('Gagal', res.json?.error || 'Tidak dapat menambahkan peserta.');
    }
    const created: AdminUser = res.json.user;
    setUsers((prev) => [...prev, created].sort((a, b) => (a.name || '').localeCompare(b.name || '')));
    setNewUserName('');
    setNewUserEmail('');
    setCreateUserModal(false);
    if (openAbsenAfter) {
      openAddEntry(created);
    } else {
      showAlert('Peserta Ditambahkan', `${created.name} berhasil ditambahkan. Anda sudah bisa membuatkan absensinya.`);
    }
  };

  const openReport = (r: AdminReport) => {
    setEditReportId(String(r.id));
    setRTitle(r.title || '');
    setRDate(r.date || '');
    setRFrom(r.from || r.sender || '');
    setRPriority(r.priority || 'Sedang');
    setRDesc(r.desc || '');
    setReportModal(true);
  };

  const saveReport = async () => {
    if (!selected || !userData) return;
    if (!rTitle.trim()) return showAlert('Judul wajib diisi', 'Isi judul kegiatan terlebih dahulu.');
    setSavingReport(true);
    const reports = (userData.reports || []).map((r) =>
      String(r.id) === String(editReportId)
        ? { ...r, title: rTitle.trim(), date: rDate.trim(), from: rFrom.trim(), priority: rPriority, desc: rDesc.trim() }
        : r
    );
    const res = await api('/admin/update-reports', 'POST', { sub: selected.sub, reports });
    setSavingReport(false);
    if (!res.ok) return showAlert('Gagal', 'Tidak dapat menyimpan perubahan kegiatan.');
    setUserData({ ...userData, reports });
    setReportModal(false);
  };

  const renderUser = ({ item }: { item: AdminUser }) => {
    const initial = (item.name || item.email || item.username || '?').trim().charAt(0).toUpperCase();
    const isPrecreated = item.provider === 'admin_precreated';
    return (
      <View style={{ paddingHorizontal: horizontalPadding, maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }}>
        <Card style={[styles.userCard, { backgroundColor: theme.card }]}>
          <Card.Content style={styles.userRow}>
            <Pressable onPress={() => selectUser(item)} style={styles.userMainPress}>
              <View style={[styles.avatar, { backgroundColor: theme.primary + '22' }]}>
                <Text style={[styles.avatarText, { color: theme.primary }]}>{initial}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.userNameRow}>
                  <Text style={[styles.userName, { color: theme.text }]} numberOfLines={1}>{item.name || '(tanpa nama)'}</Text>
                  {item.role === 'admin' && (
                    <View style={[styles.roleBadge, { backgroundColor: '#7C3AED22', borderColor: '#7C3AED66' }]}>
                      <Text style={{ color: '#7C3AED', fontSize: 9.5, fontWeight: '700' }}>ADMIN</Text>
                    </View>
                  )}
                  {isPrecreated && (
                    <View style={[styles.roleBadge, { backgroundColor: '#F59E0B22', borderColor: '#F59E0B66' }]}>
                      <Text style={{ color: '#B45309', fontSize: 9.5, fontWeight: '700' }}>BELUM LOGIN</Text>
                    </View>
                  )}
                  {todayLateBySub.has(item.sub) && (
                    <View style={[styles.roleBadge, { backgroundColor: '#EF444422', borderColor: '#EF444466' }]}>
                      <Text style={{ color: '#DC2626', fontSize: 9.5, fontWeight: '700' }}>
                        TELAT {todayLateBySub.get(item.sub)?.jamRealtimeMasuk}
                      </Text>
                    </View>
                  )}
                  {item.role !== 'admin' && item.faceEnrolled && (
                    <View style={[styles.roleBadge, { backgroundColor: '#10B98120', borderColor: '#10B98155' }]}>
                      <Text style={{ color: '#059669', fontSize: 9.5, fontWeight: '700' }}>WAJAH OK</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.userSub, { color: theme.textSecondary }]} numberOfLines={1}>
                  {item.email || (item.username ? '@' + item.username : item.sub)}
                </Text>
                <Text style={[styles.countText, { color: theme.textMuted, marginTop: 2 }]}>
                  {item.attendanceCount} absen • {item.reportCount} kegiatan
                </Text>
              </View>
            </Pressable>
            <Pressable
              onPress={() => openAddEntry(item)}
              style={({ pressed }) => [
                styles.quickAbsenBtn,
                { backgroundColor: theme.primary, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Ionicons name="add-circle-outline" size={14} color="#fff" />
              <Text style={styles.quickAbsenText}>Absen</Text>
            </Pressable>
            <Pressable onPress={() => selectUser(item)} hitSlop={8}>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </Pressable>
          </Card.Content>
        </Card>
      </View>
    );
  };

  const headerTitle = selected ? selected.name || 'Peserta' : 'Kelola Pengguna';

  if (selected) {
    const entries = monthEntries;
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
        <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <Pressable
            onPress={() => {
              selectUserSeqRef.current += 1;
              setSelected(null);
            }}
            hitSlop={8}
            style={styles.backButton}
          >
            <Ionicons name="arrow-back" size={22} color={theme.primary} />
          </Pressable>
          <Ionicons name="shield-checkmark" size={20} color={theme.primary} />
          <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>{headerTitle}</Text>
          {selected.role !== 'admin' && selected.faceEnrolled && (
            <Pressable
              onPress={() => handleResetUserFace(selected)}
              disabled={resettingFaceSub === selected.sub}
              style={[styles.resetFaceHeaderBtn, { borderColor: '#F59E0B88' }]}
            >
              <Ionicons name="scan-outline" size={13} color="#D97706" />
              <Text style={{ color: '#D97706', fontSize: 11, fontWeight: '700' }}>
                {resettingFaceSub === selected.sub ? 'Reset...' : 'Reset Wajah'}
              </Text>
            </Pressable>
          )}
        </View>

        <View style={[styles.tabRow, { paddingHorizontal: horizontalPadding }]}>
          {(['absensi', 'kegiatan'] as const).map((t) => {
            const active = tab === t;
            return (
              <Pressable
                key={t}
                onPress={() => setTab(t)}
                style={[styles.tabBtn, { backgroundColor: active ? theme.primary : theme.card, borderColor: active ? theme.primary : theme.border }]}
              >
                <Text style={{ color: active ? '#fff' : theme.textSecondary, fontWeight: '700', fontSize: 12 }}>
                  {t === 'absensi' ? 'Absensi' : 'Kegiatan Harian'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {loadingData ? (
          <View style={styles.center}><ActivityIndicator color={theme.primary} /></View>
        ) : tab === 'absensi' ? (
          <>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                paddingHorizontal: horizontalPadding,
                marginBottom: 6,
              }}
            >
              <Pressable
                onPress={() => setYear((y) => y - 1)}
                style={{
                  borderWidth: 1,
                  borderColor: theme.border,
                  backgroundColor: theme.card,
                  borderRadius: 8,
                  padding: 4,
                }}
              >
                <Ionicons name="chevron-back" size={15} color={theme.primary} />
              </Pressable>
              <Text style={{ fontSize: 13.5, fontWeight: '700', color: theme.text }}>{year}</Text>
              <Pressable
                onPress={() => setYear((y) => y + 1)}
                style={{
                  borderWidth: 1,
                  borderColor: theme.border,
                  backgroundColor: theme.card,
                  borderRadius: 8,
                  padding: 4,
                }}
              >
                <Ionicons name="chevron-forward" size={15} color={theme.primary} />
              </Pressable>
            </View>
            <View style={[styles.monthWrap, { paddingHorizontal: horizontalPadding }]}>
              {MONTHS.map((m) => {
                const active = month === m.key;
                return (
                  <Pressable
                    key={m.key}
                    onPress={() => setMonth(m.key)}
                    style={[styles.monthPill, { backgroundColor: active ? theme.primary : theme.card, borderColor: active ? theme.primary : theme.border }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '600', color: active ? '#fff' : theme.textSecondary }}>{m.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ paddingHorizontal: horizontalPadding, marginBottom: 6 }}>
              <Button
                mode="contained"
                icon="calendar-plus"
                onPress={() => openAddEntry(selected)}
                buttonColor={theme.primary}
                style={{ borderRadius: 11 }}
              >
                Buat Absensi untuk {selected.name || 'Peserta'}
              </Button>
            </View>
            <FlatList
              data={entries}
              keyExtractor={(e) => String(e.id)}
              contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 40, paddingTop: 4 }}
              ListEmptyComponent={<Text style={[styles.emptyText, { color: theme.textMuted }]}>Belum ada absensi di bulan ini.</Text>}
              renderItem={({ item }) => (
                <Card style={[styles.entryCard, { backgroundColor: theme.card }]}>
                  <Card.Content>
                    <View style={styles.entryHeader}>
                      <Text style={[styles.entryDate, { color: theme.text }]}>{formatDate(item.date)}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        {(!item.status || item.status === 'masuk') && (
                          <View
                            style={[
                              styles.statusChip,
                              item.faceVerified
                                ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                                : { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
                            ]}
                          >
                            <Text
                              style={{
                                fontSize: 9.5,
                                fontWeight: '800',
                                color: item.faceVerified ? '#15803D' : '#B45309',
                              }}
                            >
                              {item.faceVerified
                                ? `WAJAH ✓${item.faceVerifiedTime ? ` ${item.faceVerifiedTime}` : ''}`
                                : 'BELUM VERIF WAJAH'}
                            </Text>
                          </View>
                        )}
                        <View style={[styles.statusChip, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: theme.primary }}>{(item.status || 'masuk').toUpperCase()}</Text>
                        </View>
                      </View>
                    </View>
                    <Text style={[styles.entryMeta, { color: theme.textSecondary }]}>
                      Masuk {item.jamStatikMasuk || '-'} • Realtime {item.jamRealtimeMasuk || '-'} • Keluar {item.jamKeluar || '-'}
                    </Text>
                    <Text style={[styles.entryKegiatan, { color: theme.text }]} numberOfLines={2}>{item.kegiatan || '-'}</Text>
                    {!!item.keterangan && (
                      <Text style={[styles.entryMeta, { color: theme.textMuted }]}>Ket: {item.keterangan}</Text>
                    )}
                    <Pressable onPress={() => openEntry(item)} style={[styles.editBtn, { borderColor: theme.primary }]}>
                      <Ionicons name="pencil" size={13} color={theme.primary} />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primary }}>Edit Absensi</Text>
                    </Pressable>
                  </Card.Content>
                </Card>
              )}
            />
          </>
        ) : (
          <FlatList
            data={userData?.reports || []}
            keyExtractor={(r) => String(r.id)}
            contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 40, paddingTop: 4 }}
            ListEmptyComponent={<Text style={[styles.emptyText, { color: theme.textMuted }]}>Belum ada kegiatan harian yang dikirim.</Text>}
            renderItem={({ item }) => (
              <Card style={[styles.entryCard, { backgroundColor: theme.card }]}>
                <Card.Content>
                  <View style={styles.entryHeader}>
                    <Text style={[styles.entryDate, { color: theme.text }]} numberOfLines={1}>{item.title || '(tanpa judul)'}</Text>
                    {!!item.priority && (
                      <View style={[styles.statusChip, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                        <Text style={{ fontSize: 10, fontWeight: '700', color: theme.primary }}>{String(item.priority).toUpperCase()}</Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.entryMeta, { color: theme.textSecondary }]}>
                    {formatDate(item.date)} • {item.from || item.sender || '-'}
                  </Text>
                  {!!item.desc && (
                    <Text style={[styles.entryKegiatan, { color: theme.text }]} numberOfLines={3}>{item.desc}</Text>
                  )}
                  <Pressable onPress={() => openReport(item)} style={[styles.editBtn, { borderColor: theme.primary }]}>
                    <Ionicons name="pencil" size={13} color={theme.primary} />
                    <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primary }}>Edit Kegiatan</Text>
                  </Pressable>
                </Card.Content>
              </Card>
            )}
          />
        )}

        <EditEntryModal
          visible={entryModal}
          onClose={() => setEntryModal(false)}
          theme={theme}
          isDark={isDark}
          saving={savingEntry}
          isCreate={!editEntryId}
          targetName={entryTargetUser?.name || entryTargetUser?.email || selected.name || 'Peserta'}
          values={{ eDate, eStatus, eCustom, eStatik, eRealtime, eKeluar, eKegiatan, eKet }}
          setters={{ setEDate, setEStatus, setECustom, setEStatik, setERealtime, setEKeluar, setEKegiatan, setEKet }}
          onSave={saveEntry}
          onDelete={editEntryId ? deleteEntry : undefined}
        />
        <EditReportModal
          visible={reportModal}
          onClose={() => setReportModal(false)}
          theme={theme}
          isDark={isDark}
          saving={savingReport}
          values={{ rTitle, rDate, rFrom, rPriority, rDesc }}
          setters={{ setRTitle, setRDate, setRFrom, setRPriority, setRDesc }}
          onSave={saveReport}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="shield-checkmark" size={20} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Kelola Pengguna</Text>
        <Pressable
          onPress={() => {
            loadUsers();
            loadLateNotifications();
          }}
          hitSlop={8}
          style={styles.refreshBtn}
        >
          <Ionicons name="refresh" size={20} color={theme.primary} />
        </Pressable>
      </View>

      <ScrollView
        scrollEnabled={!mapDragging}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 40 }}
      >
      <View style={{ paddingHorizontal: horizontalPadding, maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }}>
        <View style={[styles.searchBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Ionicons name="search" size={16} color={theme.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            value={search}
            onChangeText={setSearch}
            placeholder="Cari nama, email, atau username..."
            placeholderTextColor={theme.textMuted}
          />
        </View>

        {/* Notifikasi Siswa Telat Masuk (> 08:00 WIB) */}
        <Card
          style={[
            styles.geoCard,
            {
              backgroundColor: theme.card,
              borderWidth: lateUnreadCount > 0 ? 1 : 0,
              borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
            },
          ]}
        >
          <Card.Content>
            <View style={styles.geoHeaderRow}>
              <View
                style={[
                  styles.geoIconBadge,
                  { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2' },
                ]}
              >
                <Ionicons name="notifications" size={18} color="#DC2626" />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={[styles.geoTitle, { color: theme.text }]}>
                    Notifikasi Siswa Telat (&gt; {lateCutoff} WIB)
                  </Text>
                  {lateUnreadCount > 0 && (
                    <View style={styles.lateCountPill}>
                      <Text style={styles.lateCountPillText}>{lateUnreadCount} baru</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.geoHint, { color: theme.textSecondary, marginBottom: 0 }]}>
                  Otomatis mendeteksi siswa yang absen masuk lewat dari pukul {lateCutoff} WIB.
                </Text>
              </View>
            </View>

            <View style={styles.lateFilterRow}>
              {(
                [
                  { key: 'today', label: `Hari Ini (${lateTodayCount})` },
                  { key: 'unread', label: `Belum Dibaca (${lateUnreadCount})` },
                  { key: 'all', label: `Semua (${lateNotifications.length})` },
                ] as const
              ).map((f) => {
                const active = lateFilter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => setLateFilter(f.key)}
                    style={[
                      styles.lateFilterChip,
                      {
                        backgroundColor: active ? '#DC2626' : theme.inputBg,
                        borderColor: active ? '#DC2626' : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? '#fff' : theme.textSecondary,
                        fontSize: 11,
                        fontWeight: '700',
                      }}
                    >
                      {f.label}
                    </Text>
                  </Pressable>
                );
              })}
              {lateUnreadCount > 0 && (
                <Pressable
                  onPress={handleMarkAllLateRead}
                  disabled={markingAllRead}
                  style={[styles.lateMarkAllBtn, { borderColor: theme.border }]}
                >
                  <Ionicons name="checkmark-done" size={13} color={theme.primary} />
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primary }}>
                    {markingAllRead ? 'Menyimpan...' : 'Tandai Dibaca'}
                  </Text>
                </Pressable>
              )}
            </View>

            {visibleLateNotifications.length === 0 ? (
              <View style={[styles.lateEmptyBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                <Ionicons name="checkmark-circle" size={18} color={theme.success} />
                <Text style={{ fontSize: 12, color: theme.textSecondary, flex: 1 }}>
                  {lateFilter === 'today'
                    ? `Belum ada siswa yang telat lewat jam ${lateCutoff} WIB hari ini.`
                    : lateFilter === 'unread'
                      ? 'Semua notifikasi keterlambatan sudah dibaca.'
                      : `Belum ada catatan siswa telat lewat jam ${lateCutoff} WIB.`}
                </Text>
              </View>
            ) : (
              <View style={{ gap: 8, marginTop: 8 }}>
                {visibleLateNotifications.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => handleMarkLateRead(item)}
                    style={({ pressed }) => [
                      styles.lateNotifRow,
                      {
                        backgroundColor: !item.read
                          ? isDark
                            ? 'rgba(127, 29, 29, 0.28)'
                            : '#FEF2F2'
                          : theme.background,
                        borderColor: !item.read
                          ? isDark
                            ? 'rgba(248, 113, 113, 0.4)'
                            : '#FECACA'
                          : theme.border,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}
                  >
                    <View style={styles.lateDotWrap}>
                      {!item.read ? (
                        <View style={styles.lateUnreadDot} />
                      ) : (
                        <Ionicons name="time-outline" size={14} color={theme.textMuted} />
                      )}
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={[styles.lateUserName, { color: theme.text }]} numberOfLines={1}>
                          {item.userName}
                        </Text>
                        <View style={styles.lateTimeBadge}>
                          <Text style={styles.lateTimeBadgeText}>
                            Masuk {item.jamRealtimeMasuk} • Telat {formatLateDuration(item.lateMinutes)}
                          </Text>
                        </View>
                      </View>
                      <Text style={{ fontSize: 11, color: theme.textSecondary, marginTop: 2 }}>
                        {formatDate(item.date)}
                        {item.isToday ? ' (Hari Ini)' : ''}
                        {item.kegiatan ? ` • ${item.kegiatan}` : ''}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                  </Pressable>
                ))}
              </View>
            )}
          </Card.Content>
        </Card>

        {/* Peringatan Keamanan Verifikasi Wajah (Anti-Titip Absen) */}
        {securityAlerts.length > 0 && (
          <Card
            style={[
              styles.geoCard,
              {
                backgroundColor: theme.card,
                borderWidth: securityUnreadCount > 0 ? 1 : 0,
                borderColor: isDark ? 'rgba(245, 158, 11, 0.5)' : '#FDE68A',
              },
            ]}
          >
            <Card.Content>
              <View style={styles.geoHeaderRow}>
                <View
                  style={[
                    styles.geoIconBadge,
                    { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7' },
                  ]}
                >
                  <Ionicons name="warning" size={18} color="#D97706" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Text style={[styles.geoTitle, { color: theme.text }]}>
                      Peringatan Verifikasi Wajah
                    </Text>
                    {securityUnreadCount > 0 && (
                      <View style={[styles.lateCountPill, { backgroundColor: '#D97706' }]}>
                        <Text style={styles.lateCountPillText}>{securityUnreadCount} baru</Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.geoHint, { color: theme.textSecondary, marginBottom: 0 }]}>
                    Catatan percobaan login wajah tidak cocok atau pendaftaran wajah ganda.
                  </Text>
                </View>
                {securityUnreadCount > 0 && (
                  <Pressable onPress={handleMarkSecurityAllRead} style={[styles.lateMarkAllBtn, { borderColor: theme.border }]}>
                    <Ionicons name="checkmark-done" size={13} color={theme.primary} />
                    <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primary }}>Dibaca</Text>
                  </Pressable>
                )}
              </View>
              <View style={{ gap: 8 }}>
                {securityAlerts.slice(0, 8).map((al) => (
                  <View
                    key={al.id}
                    style={[
                      styles.lateNotifRow,
                      {
                        backgroundColor: !al.read
                          ? isDark
                            ? 'rgba(120, 53, 15, 0.28)'
                            : '#FFFBEB'
                          : theme.background,
                        borderColor: !al.read
                          ? isDark
                            ? 'rgba(251, 191, 36, 0.4)'
                            : '#FDE68A'
                          : theme.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={al.type === 'duplicate_face_enroll' ? 'people-circle' : 'person-remove'}
                      size={18}
                      color="#D97706"
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }}>
                        {al.type === 'duplicate_face_enroll'
                          ? `Wajah Ganda — ${al.userName}`
                          : al.type === 'attendance_face_mismatch'
                            ? `Absen Wajah Tidak Cocok — ${al.userName}`
                            : `Wajah Tidak Cocok — ${al.userName}`}
                      </Text>
                      <Text style={{ fontSize: 11, color: theme.textSecondary, marginTop: 2 }}>
                        {al.message}
                      </Text>
                      <Text style={{ fontSize: 10.5, color: theme.textMuted, marginTop: 2 }}>
                        {formatDate(al.date)}
                        {typeof al.similarity === 'number' ? ` • Kemiripan ${al.similarity}%` : ''}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </Card.Content>
          </Card>
        )}

        <Card style={[styles.geoCard, { backgroundColor: theme.card }]}>
          <Card.Content>
            <View style={styles.geoHeaderRow}>
              <View style={[styles.geoIconBadge, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="location" size={18} color={theme.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoTitle, { color: theme.text }]}>
                  Lokasi Geofence Magang ({geoZones.length} Titik)
                </Text>
                <Text style={[styles.geoHint, { color: theme.textSecondary, marginBottom: 0 }]}>
                  Bisa atur banyak lokasi (mis. Kantor 50m &amp; Terminal 100m). Cukup geser peta untuk memindahkan titik.
                </Text>
              </View>
            </View>

            {/* Pemilih Multi-Lokasi Geofence + Tombol Tambah Titik */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10, marginBottom: 4 }}>
              {geoZones.map((z, idx) => {
                const isSelected = z.id === activeZone?.id;
                const radTxt = z.radius.trim() || '100';
                return (
                  <Pressable
                    key={z.id}
                    onPress={() => {
                      setActiveZoneId(z.id);
                      setGeoLinkInput('');
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 999,
                      borderWidth: 1.2,
                      backgroundColor: isSelected ? theme.primary : theme.background,
                      borderColor: isSelected ? theme.primary : theme.border,
                    }}
                  >
                    <Ionicons
                      name="location"
                      size={12}
                      color={isSelected ? '#FFFFFF' : '#10B981'}
                    />
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: '700',
                        color: isSelected ? '#FFFFFF' : theme.text,
                      }}
                    >
                      {z.name.trim() || `Lokasi ${idx + 1}`} ({radTxt}m)
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={handleAddGeoZone}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  borderWidth: 1.2,
                  borderStyle: 'dashed',
                  borderColor: theme.primary,
                  backgroundColor: theme.primarySoft,
                }}
              >
                <Ionicons name="add-circle-outline" size={13} color={theme.primary} />
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primary }}>
                  Tambah Lokasi
                </Text>
              </Pressable>
            </View>

            {/* Peta Interaktif Geser-Pin Langsung (Menampilkan Semua Lokasi Sekaligus) */}
            <GeofenceMapPreview
              lat={
                Number.isFinite(parseFloat(activeZone?.lat || ''))
                  ? parseFloat(activeZone!.lat)
                  : parseFloat(DEFAULT_GEO_LAT)
              }
              lng={
                Number.isFinite(parseFloat(activeZone?.lng || ''))
                  ? parseFloat(activeZone!.lng)
                  : parseFloat(DEFAULT_GEO_LNG)
              }
              radius={parseFloat(activeZone?.radius || '') || 100}
              locationName={activeZone?.name?.trim() || 'Lokasi'}
              activeZoneId={activeZone?.id}
              zones={parsedAllZones}
              borderColor={theme.border}
              onDragStateChange={setMapDragging}
              onSelectZone={(id) => {
                setActiveZoneId(id);
                const found = geoZones.find((z) => z.id === id);
                if (found) setGeoMsg(`Berpindah mengedit lokasi "${found.name}".`);
              }}
              onPickLocation={(newLat, newLng) => {
                updateActiveZone({
                  lat: newLat.toFixed(6),
                  lng: newLng.toFixed(6),
                });
                setGeoMsg(
                  `Titik "${activeZone?.name || 'Lokasi'}" digeser ke (${newLat.toFixed(5)}, ${newLng.toFixed(5)}). Klik Simpan Semua Lokasi.`
                );
              }}
            />

            {/* Nama Lokasi & Radius (Berbeda-beda Tiap Titik!) */}
            <View style={[styles.geoRow, { marginTop: 10, alignItems: 'flex-end' }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Nama Lokasi Aktif</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={activeZone?.name || ''}
                  onChangeText={(txt) => updateActiveZone({ name: txt })}
                  placeholder="cth: Kantor Utama / Terminal Bandara"
                  placeholderTextColor={theme.textMuted}
                />
              </View>
              <View style={{ width: 88 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Radius (m)</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={activeZone?.radius || ''}
                  onChangeText={(txt) => updateActiveZone({ radius: txt })}
                  placeholder="100"
                  placeholderTextColor={theme.textMuted}
                  keyboardType={Platform.OS === 'web' ? 'default' : 'numeric'}
                />
              </View>
              {geoZones.length > 1 && (
                <Pressable
                  onPress={handleRemoveActiveZone}
                  accessibilityLabel="Hapus lokasi ini"
                  style={{
                    height: 38,
                    width: 38,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: '#FCA5A5',
                    backgroundColor: isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="trash-outline" size={16} color="#DC2626" />
                </Pressable>
              )}
            </View>

            {/* Preset Radius Cepat */}
            <View style={styles.radiusPresetRow}>
              <Text style={{ fontSize: 11, color: theme.textSecondary, marginRight: 4 }}>Radius cepat:</Text>
              {RADIUS_PRESETS.map((r) => {
                const active = (activeZone?.radius || '').trim() === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => updateActiveZone({ radius: r })}
                    style={[
                      styles.radiusChip,
                      {
                        backgroundColor: active ? theme.primary : theme.background,
                        borderColor: active ? theme.primary : theme.border,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: active ? '#fff' : theme.textSecondary }}>
                      {r}m
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 1-Klik GPS & Cek Google Maps */}
            <View style={[styles.geoQuickBtnRow, { marginTop: 10 }]}>
              <Button
                mode="contained-tonal"
                compact
                icon="crosshairs-gps"
                onPress={handleUseCurrentLocation}
                loading={locatingGeo}
                disabled={locatingGeo}
                style={{ flex: 1, borderRadius: 10 }}
              >
                Pakai GPS Saya
              </Button>
              {isFinite(parseFloat(activeZone?.lat || '')) && isFinite(parseFloat(activeZone?.lng || '')) && (
                <Button
                  mode="outlined"
                  compact
                  icon="map-marker-radius"
                  onPress={openGoogleMapsPreview}
                  style={{ borderRadius: 10, borderColor: theme.primary }}
                  textColor={theme.primary}
                >
                  Google Maps
                </Button>
              )}
            </View>

            {/* Cari Nama Tempat / Alamat */}
            <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Cari Nama Tempat / Alamat</Text>
            <View style={styles.geoSearchRow}>
              <TextInput
                style={[styles.geoInput, { flex: 1, backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                value={placeQuery}
                onChangeText={setPlaceQuery}
                onSubmitEditing={handleSearchPlace}
                placeholder="cth: Bandara Supadio Pontianak"
                placeholderTextColor={theme.textMuted}
              />
              <Button
                mode="contained"
                compact
                onPress={handleSearchPlace}
                loading={searchingPlace}
                disabled={searchingPlace || !placeQuery.trim()}
                buttonColor={theme.primary}
                style={{ borderRadius: 10, justifyContent: 'center' }}
              >
                Cari
              </Button>
            </View>
            {placeResults.length > 0 && (
              <View style={[styles.placeResultsBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                {placeResults.map((p, idx) => (
                  <Pressable
                    key={`${p.lat}_${p.lon}_${idx}`}
                    onPress={() => {
                      updateActiveZone({
                        lat: parseFloat(p.lat).toFixed(6),
                        lng: parseFloat(p.lon).toFixed(6),
                      });
                      setPlaceResults([]);
                      setGeoMsg(`Lokasi "${activeZone?.name || 'Lokasi'}" dipindah ke ${p.label.split(',').slice(0, 2).join(', ')}.`);
                    }}
                    style={[
                      styles.placeResultRow,
                      idx > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                    ]}
                  >
                    <Ionicons name="pin" size={14} color={theme.primary} />
                    <Text style={{ flex: 1, fontSize: 11.5, color: theme.text }} numberOfLines={2}>
                      {p.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}

            {/* Smart Paste Link Google Maps / Koordinat (Opsional untuk kemudahan) */}
            <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Tempel Link Google Maps / Koordinat (Opsional)</Text>
            <TextInput
              style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
              value={geoLinkInput}
              onChangeText={handleSmartPaste}
              placeholder="Tempel link Google Maps atau ketik -0.1462, 109.4038"
              placeholderTextColor={theme.textMuted}
            />

            {/* Koordinat Presisi (Tetap tersedia & ikut bergeser otomatis saat peta digeser) */}
            <View style={[styles.geoRow, { marginTop: 6 }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Latitude</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={activeZone?.lat || ''}
                  onChangeText={(txt) => updateActiveZone({ lat: txt })}
                  placeholder="-0.146200"
                  placeholderTextColor={theme.textMuted}
                  keyboardType={Platform.OS === 'web' ? 'default' : 'decimal-pad'}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Longitude</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={activeZone?.lng || ''}
                  onChangeText={(txt) => updateActiveZone({ lng: txt })}
                  placeholder="109.403800"
                  placeholderTextColor={theme.textMuted}
                  keyboardType={Platform.OS === 'web' ? 'default' : 'decimal-pad'}
                />
              </View>
            </View>

            <Button
              mode="contained"
              compact
              icon="content-save"
              onPress={saveGeofence}
              loading={savingGeo}
              disabled={savingGeo}
              style={{ marginTop: 12, borderRadius: 10, backgroundColor: theme.primary }}
            >
              {geoZones.length > 1 ? `Simpan Semua Lokasi (${geoZones.length} Titik)` : 'Simpan Lokasi Geofence'}
            </Button>
            {!!geoMsg && <Text style={[styles.geoMsg, { color: theme.primary }]}>{geoMsg}</Text>}
          </Card.Content>
        </Card>
      </View>

      <View style={[styles.sectionHeaderRow, { paddingHorizontal: horizontalPadding, maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.sectionHeaderTitle, { color: theme.text }]}>
            Daftar Peserta ({filteredUsers.length})
          </Text>
          <Text style={[styles.sectionHeaderSub, { color: theme.textSecondary }]}>
            Ketuk tombol "+ Absen" untuk langsung membuatkan absensi peserta.
          </Text>
        </View>
        <Pressable
          onPress={() => setCreateUserModal(true)}
          style={({ pressed }) => [
            styles.addUserBtn,
            { backgroundColor: theme.primarySoft, borderColor: theme.primary, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Ionicons name="person-add-outline" size={14} color={theme.primary} />
          <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primary }}>Tambah Peserta</Text>
        </Pressable>
      </View>

      {loadingUsers ? (
        <View style={[styles.center, { paddingVertical: 40 }]}><ActivityIndicator color={theme.primary} /></View>
      ) : filteredUsers.length === 0 ? (
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>Tidak ada pengguna.</Text>
      ) : (
        <View style={{ paddingTop: 4 }}>
          {filteredUsers.map((u) => (
            <React.Fragment key={u.sub}>{renderUser({ item: u })}</React.Fragment>
          ))}
        </View>
      )}
      </ScrollView>

      <EditEntryModal
        visible={entryModal}
        onClose={() => setEntryModal(false)}
        theme={theme}
        isDark={isDark}
        saving={savingEntry}
        isCreate={!editEntryId}
        targetName={entryTargetUser?.name || entryTargetUser?.email || 'Peserta'}
        values={{ eDate, eStatus, eCustom, eStatik, eRealtime, eKeluar, eKegiatan, eKet }}
        setters={{ setEDate, setEStatus, setECustom, setEStatik, setERealtime, setEKeluar, setEKegiatan, setEKet }}
        onSave={saveEntry}
      />

      <CreateUserModal
        visible={createUserModal}
        onClose={() => setCreateUserModal(false)}
        theme={theme}
        creating={creatingUser}
        name={newUserName}
        email={newUserEmail}
        onChangeName={setNewUserName}
        onChangeEmail={setNewUserEmail}
        onCreateAndAbsen={() => handleCreateUser(true)}
        onCreateOnly={() => handleCreateUser(false)}
      />
    </SafeAreaView>
  );
}

function EditEntryModal({
  visible,
  onClose,
  theme,
  isDark,
  saving,
  isCreate,
  targetName,
  values,
  setters,
  onSave,
  onDelete,
}: any) {
  const applyDateQuick = (iso: string) => {
    setters.setEDate(iso);
    if (values.eStatus === 'masuk') {
      const t = getDefaultScheduleTimes(iso);
      setters.setEStatik(t.masuk);
      setters.setEKeluar(t.keluar);
    }
  };
  const applyStatus = (s: string) => {
    setters.setEStatus(s);
    if (s === 'masuk') {
      const t = getDefaultScheduleTimes(values.eDate || todayISO());
      if (!values.eStatik) setters.setEStatik(t.masuk);
      if (!values.eRealtime) setters.setERealtime(t.masuk);
      if (!values.eKeluar) setters.setEKeluar(t.keluar);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {isCreate ? 'Buat Absensi Peserta' : 'Edit Absensi'}
              </Text>
              {!!targetName && (
                <Text style={{ fontSize: 12, color: theme.primary, fontWeight: '600', marginTop: 2 }} numberOfLines={1}>
                  Untuk: {targetName}
                </Text>
              )}
            </View>
            <Pressable onPress={onClose} hitSlop={8}><Ionicons name="close" size={22} color={theme.textMuted} /></Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={styles.dateLabelRow}>
              <Text style={[styles.geoLabel, { color: theme.text, marginTop: 4 }]}>Tanggal (YYYY-MM-DD)</Text>
              <View style={styles.quickDateRow}>
                <Pressable
                  onPress={() => applyDateQuick(todayISO())}
                  style={[styles.quickDateChip, { borderColor: theme.primary, backgroundColor: values.eDate === todayISO() ? theme.primary : 'transparent' }]}
                >
                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: values.eDate === todayISO() ? '#fff' : theme.primary }}>Hari Ini</Text>
                </Pressable>
                <Pressable
                  onPress={() => applyDateQuick(offsetDaysISO(-1))}
                  style={[styles.quickDateChip, { borderColor: theme.primary, backgroundColor: values.eDate === offsetDaysISO(-1) ? theme.primary : 'transparent' }]}
                >
                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: values.eDate === offsetDaysISO(-1) ? '#fff' : theme.primary }}>Kemarin</Text>
                </Pressable>
              </View>
            </View>
            <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eDate} onChangeText={setters.setEDate} placeholder="2026-12-01" placeholderTextColor={theme.textMuted} />
            <Text style={[styles.geoLabel, { color: theme.text }]}>Status Kehadiran</Text>
            <View style={styles.statusWrap}>
              {STATUS_OPTIONS.map((s) => {
                const active = values.eStatus === s;
                return (
                  <Pressable key={s} onPress={() => applyStatus(s)} style={[styles.statusOpt, { borderColor: theme.primary, backgroundColor: active ? theme.primary : 'transparent' }]}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: active ? '#fff' : theme.primary }}>{s}</Text>
                  </Pressable>
                );
              })}
            </View>
            {values.eStatus === 'custom' && (
              <>
                <Text style={[styles.geoLabel, { color: theme.text }]}>Keterangan Status Custom</Text>
                <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eCustom} onChangeText={setters.setECustom} placeholder="cth: Dinas luar" placeholderTextColor={theme.textMuted} />
              </>
            )}
            {values.eStatus === 'masuk' && (
              <View style={styles.timeRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.geoLabel, { color: theme.text }]}>Jam Statik Masuk</Text>
                  <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eStatik} onChangeText={setters.setEStatik} placeholder="07:30" placeholderTextColor={theme.textMuted} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.geoLabel, { color: theme.text }]}>Jam Realtime Masuk</Text>
                  <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eRealtime} onChangeText={setters.setERealtime} placeholder="07:45" placeholderTextColor={theme.textMuted} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.geoLabel, { color: theme.text }]}>Jam Keluar</Text>
                  <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eKeluar} onChangeText={setters.setEKeluar} placeholder="16:30" placeholderTextColor={theme.textMuted} />
                </View>
              </View>
            )}
            <Text style={[styles.geoLabel, { color: theme.text }]}>Kegiatan</Text>
            <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eKegiatan} onChangeText={setters.setEKegiatan} placeholder="Kegiatan hari ini (opsional)" placeholderTextColor={theme.textMuted} />
            <Text style={[styles.geoLabel, { color: theme.text }]}>Keterangan</Text>
            <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.eKet} onChangeText={setters.setEKet} placeholder="Opsional" placeholderTextColor={theme.textMuted} />
            <Button mode="contained" onPress={onSave} loading={saving} disabled={saving} style={{ marginTop: 16, borderRadius: 10, backgroundColor: theme.primary }}>
              {isCreate ? 'Simpan & Masukkan ke Laporan Absen' : 'Simpan Perubahan'}
            </Button>
            {!isCreate && onDelete && (
              <Button
                mode="outlined"
                onPress={onDelete}
                disabled={saving}
                textColor="#EF4444"
                style={{ marginTop: 8, borderRadius: 10, borderColor: '#EF4444' }}
              >
                Hapus Absensi Ini
              </Button>
            )}
            <View style={{ height: 12 }} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function CreateUserModal({
  visible,
  onClose,
  theme,
  creating,
  name,
  email,
  onChangeName,
  onChangeEmail,
  onCreateAndAbsen,
  onCreateOnly,
}: any) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Tambah Peserta Baru</Text>
            <Pressable onPress={onClose} hitSlop={8}><Ionicons name="close" size={22} color={theme.textMuted} /></Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={{ fontSize: 12, lineHeight: 17, color: theme.textSecondary, marginBottom: 6 }}>
              Untuk peserta yang belum sempat download/login. Masukkan email Google mereka agar saat mereka login nanti, absensi yang Anda buat otomatis langsung masuk ke laporan absensinya.
            </Text>
            <Text style={[styles.geoLabel, { color: theme.text }]}>Nama Lengkap Peserta</Text>
            <TextInput
              style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
              value={name}
              onChangeText={onChangeName}
              placeholder="cth: Budi Santoso"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="words"
            />
            <Text style={[styles.geoLabel, { color: theme.text }]}>Email Google / Akun Peserta</Text>
            <TextInput
              style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
              value={email}
              onChangeText={onChangeEmail}
              placeholder="cth: budi@gmail.com"
              placeholderTextColor={theme.textMuted}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Button
              mode="contained"
              icon="calendar-plus"
              onPress={onCreateAndAbsen}
              loading={creating}
              disabled={creating}
              style={{ marginTop: 16, borderRadius: 10, backgroundColor: theme.primary }}
            >
              Simpan & Langsung Buat Absen
            </Button>
            <Button
              mode="outlined"
              onPress={onCreateOnly}
              disabled={creating}
              textColor={theme.primary}
              style={{ marginTop: 8, borderRadius: 10, borderColor: theme.primary }}
            >
              Simpan Peserta Saja
            </Button>
            <View style={{ height: 10 }} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function EditReportModal({
  visible,
  onClose,
  theme,
  saving,
  values,
  setters,
  onSave,
}: any) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Edit Kegiatan</Text>
            <Pressable onPress={onClose} hitSlop={8}><Ionicons name="close" size={22} color={theme.textMuted} /></Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={[styles.geoLabel, { color: theme.text }]}>Judul</Text>
            <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.rTitle} onChangeText={setters.setRTitle} placeholder="Judul kegiatan" placeholderTextColor={theme.textMuted} />
            <View style={styles.timeRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.text }]}>Tanggal</Text>
                <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.rDate} onChangeText={setters.setRDate} placeholder="01 Jul 2026" placeholderTextColor={theme.textMuted} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.text }]}>Dari</Text>
                <TextInput style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]} value={values.rFrom} onChangeText={setters.setRFrom} placeholder="Bagian/Unit" placeholderTextColor={theme.textMuted} />
              </View>
            </View>
            <Text style={[styles.geoLabel, { color: theme.text }]}>Prioritas</Text>
            <View style={styles.statusWrap}>
              {PRIORITY_OPTIONS.map((p) => {
                const active = values.rPriority === p;
                return (
                  <Pressable key={p} onPress={() => setters.setRPriority(p)} style={[styles.statusOpt, { borderColor: theme.primary, backgroundColor: active ? theme.primary : 'transparent' }]}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: active ? '#fff' : theme.primary }}>{p}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[styles.geoLabel, { color: theme.text }]}>Deskripsi</Text>
            <TextInput
              style={[styles.geoInput, styles.inputMultiline, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
              value={values.rDesc}
              onChangeText={setters.setRDesc}
              placeholder="Deskripsi kegiatan"
              placeholderTextColor={theme.textMuted}
              multiline
            />
            <Button mode="contained" onPress={onSave} loading={saving} disabled={saving} style={{ marginTop: 16, borderRadius: 10, backgroundColor: theme.primary }}>
              Simpan Perubahan
            </Button>
            <View style={{ height: 12 }} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headerBar: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, elevation: 2 },
  headerTitle: { fontSize: 17, fontWeight: 'bold', marginLeft: 10, flex: 1 },
  backButton: { marginRight: 6 },
  refreshBtn: { padding: 4 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 40, marginTop: 10 },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  userCard: { borderRadius: 14, marginTop: 10, elevation: 1 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  userMainPress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  userNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  quickAbsenBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 6 },
  quickAbsenText: { color: '#fff', fontSize: 11.5, fontWeight: '700' },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, marginBottom: 2 },
  sectionHeaderTitle: { fontSize: 14.5, fontWeight: '800' },
  sectionHeaderSub: { fontSize: 11, marginTop: 2 },
  addUserBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  dateLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, marginBottom: 4 },
  quickDateRow: { flexDirection: 'row', gap: 6 },
  quickDateChip: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  avatar: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800' },
  userName: { fontSize: 14, fontWeight: '700' },
  userSub: { fontSize: 11, marginTop: 1 },
  roleBadge: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  counts: { alignItems: 'flex-end' },
  countText: { fontSize: 9.5 },
  geoCard: { borderRadius: 14, marginTop: 10, elevation: 1 },
  geoHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  geoIconBadge: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  geoQuickBtnRow: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  geoSearchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  placeResultsBox: { borderWidth: 1, borderRadius: 10, marginTop: 6, overflow: 'hidden' },
  placeResultRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 9 },
  radiusPresetRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  radiusChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  mapPreviewWrap: { borderWidth: 1, borderRadius: 12, overflow: 'hidden', marginTop: 10 },
  geoTitle: { fontSize: 13.5, fontWeight: '800' },
  geoHint: { fontSize: 10.5, marginTop: 2, marginBottom: 8 },
  geoRow: { flexDirection: 'row', gap: 8 },
  geoLabel: { fontSize: 11, fontWeight: '700', marginBottom: 4, marginTop: 8 },
  geoInput: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12.5 },
  geoMsg: { fontSize: 11, marginTop: 8, fontWeight: '600' },
  inputMultiline: { minHeight: 80, textAlignVertical: 'top' },
  tabRow: { flexDirection: 'row', gap: 8, paddingTop: 10 },
  tabBtn: { flex: 1, borderWidth: 1, borderRadius: 10, alignItems: 'center', paddingVertical: 8 },
  monthWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 8 },
  monthPill: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, height: 28, justifyContent: 'center' },
  entryCard: { borderRadius: 14, marginTop: 8, elevation: 1 },
  entryHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  entryDate: { fontSize: 13.5, fontWeight: '800', flex: 1 },
  entryMeta: { fontSize: 11, marginTop: 3 },
  entryKegiatan: { fontSize: 12.5, marginTop: 5 },
  statusChip: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start', marginTop: 10 },
  emptyText: { textAlign: 'center', marginTop: 30, fontSize: 12.5 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  modalCard: { borderRadius: 16, padding: 16, maxHeight: '85%', width: '100%', maxWidth: 520, alignSelf: 'center' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  modalTitle: { fontSize: 16, fontWeight: '800' },
  statusWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  statusOpt: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 6 },
  timeRow: { flexDirection: 'row', gap: 8 },
  lateCountPill: { backgroundColor: '#DC2626', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  lateCountPillText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  lateFilterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4, alignItems: 'center' },
  lateFilterChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  lateMarkAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginLeft: 'auto',
  },
  lateEmptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginTop: 8,
  },
  lateNotifRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  lateDotWrap: { width: 16, alignItems: 'center', justifyContent: 'center' },
  lateUnreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#DC2626' },
  lateUserName: { fontSize: 13, fontWeight: '700' },
  lateTimeBadge: { backgroundColor: '#DC262620', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  lateTimeBadgeText: { color: '#DC2626', fontSize: 10.5, fontWeight: '700' },
  resetFaceHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
});
