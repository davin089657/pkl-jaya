import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import * as Location from 'expo-location';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import { getStoredToken } from '../lib/auth';
import { getDefaultServerUrl } from '../lib/sync';
import { showAlert } from '../lib/alert';
import { GeofenceMapPreview } from '../components/GeofenceMapPreview';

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
const RADIUS_PRESETS = ['50', '100', '150', '300', '500'];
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

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function offsetDaysISO(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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

  const [geoLat, setGeoLat] = useState('');
  const [geoLng, setGeoLng] = useState('');
  const [geoRadius, setGeoRadius] = useState('150');
  const [savingGeo, setSavingGeo] = useState(false);
  const [locatingGeo, setLocatingGeo] = useState(false);
  const [geoMsg, setGeoMsg] = useState('');
  const [geoLinkInput, setGeoLinkInput] = useState('');
  const [placeQuery, setPlaceQuery] = useState('');
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [placeResults, setPlaceResults] = useState<{ label: string; lat: string; lon: string }[]>([]);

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

  const api = useCallback(async (path: string, method = 'GET', body?: any) => {
    try {
      const token = await getStoredToken();
      const res = await fetch(`${getDefaultServerUrl()}${path}`, {
        method,
        headers: { 'Content-Type': 'text/plain;charset=utf-8', 'X-Auth-Token': token || '' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => null);
      return { ok: res.ok && json && json.ok !== false, json };
    } catch {
      return { ok: false, json: null };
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
    if (res.ok && res.json.geofence) {
      const g = res.json.geofence;
      setGeoLat(g.lat != null ? String(g.lat) : '');
      setGeoLng(g.lng != null ? String(g.lng) : '');
      setGeoRadius(g.radius != null ? String(g.radius) : '150');
    }
  }, [api]);

  useEffect(() => {
    loadUsers();
    loadSettings();
  }, [loadUsers, loadSettings]);

  const selectUser = async (u: AdminUser) => {
    setSelected(u);
    setUserData(null);
    setLoadingData(true);
    const res = await api(`/admin/user-data?sub=${encodeURIComponent(u.sub)}`);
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
      .filter((e) => e.date && e.date.includes('-') && parseInt(e.date.split('-')[1], 10) === parseInt(month, 10))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [userData, month]);

  const saveGeofence = async () => {
    const lat = parseFloat(geoLat);
    const lng = parseFloat(geoLng);
    const radius = parseFloat(geoRadius);
    if (!isFinite(lat) || !isFinite(lng)) {
      setGeoMsg('Latitude dan longitude harus berupa angka.');
      return;
    }
    setSavingGeo(true);
    const res = await api('/admin/settings', 'POST', { geofence: { lat, lng, radius: isFinite(radius) && radius > 0 ? radius : 150 } });
    setSavingGeo(false);
    setGeoMsg(res.ok ? 'Lokasi geofence tersimpan.' : 'Gagal menyimpan lokasi.');
  };

  const handleUseCurrentLocation = async () => {
    setLocatingGeo(true);
    setGeoMsg('Mengambil lokasi GPS perangkat Anda...');
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setGeoMsg('Izin lokasi ditolak. Aktifkan izin lokasi di browser/HP Anda.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setGeoLat(pos.coords.latitude.toFixed(6));
      setGeoLng(pos.coords.longitude.toFixed(6));
      setGeoMsg('Lokasi GPS Anda berhasil diambil! Periksa pratinjau lalu klik Simpan Lokasi.');
    } catch {
      setGeoMsg('Gagal mengambil GPS. Anda bisa tempel link Google Maps atau cari nama tempat.');
    } finally {
      setLocatingGeo(false);
    }
  };

  const handleSmartPaste = (text: string) => {
    setGeoLinkInput(text);
    const parsed = parseCoordsFromText(text);
    if (parsed) {
      setGeoLat(parsed.lat.toFixed(6));
      setGeoLng(parsed.lng.toFixed(6));
      setGeoMsg(`Koordinat otomatis terdeteksi (${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}). Klik Simpan Lokasi.`);
    }
  };

  const handleSearchPlace = async () => {
    const q = placeQuery.trim();
    if (!q) return;
    setSearchingPlace(true);
    setPlaceResults([]);
    setGeoMsg('');
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=4&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      const data = await res.json();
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
      setSearchingPlace(false);
    }
  };

  const openGoogleMapsPreview = () => {
    const lat = parseFloat(geoLat);
    const lng = parseFloat(geoLng);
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
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return showAlert('Tanggal tidak valid', 'Gunakan format YYYY-MM-DD (contoh: 2026-12-01).');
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
      const entryMonth = String(parseInt(cleanDate.split('-')[1], 10));
      if (entryMonth && entryMonth !== 'NaN') setMonth(entryMonth);
    }
    setUsers((prev) =>
      prev.map((u) => (u.sub === target.sub ? { ...u, attendanceCount: nextEntries.length } : u))
    );
    setEntryModal(false);
    showAlert(
      editEntryId ? 'Absensi Diperbarui' : 'Absensi Berhasil Dibuat',
      `Absensi tanggal ${formatDate(cleanDate)} untuk ${target.name || target.email || 'peserta'} sudah tersimpan dan langsung masuk ke laporan absensinya.`
    );
  };

  const deleteEntry = async () => {
    const target = entryTargetUser || selected;
    if (!target || !editEntryId || !userData) return;
    setSavingEntry(true);
    const remaining = (userData.absensiEntries || []).filter((e) => String(e.id) !== String(editEntryId));
    const res = await api('/admin/update-attendance', 'POST', { sub: target.sub, entries: remaining });
    setSavingEntry(false);
    if (!res.ok) return showAlert('Gagal', 'Tidak dapat menghapus absensi.');
    setUserData({ ...userData, absensiEntries: remaining });
    setUsers((prev) =>
      prev.map((u) => (u.sub === target.sub ? { ...u, attendanceCount: remaining.length } : u))
    );
    setEntryModal(false);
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
          <Pressable onPress={() => setSelected(null)} hitSlop={8} style={styles.backButton}>
            <Ionicons name="arrow-back" size={22} color={theme.primary} />
          </Pressable>
          <Ionicons name="shield-checkmark" size={20} color={theme.primary} />
          <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>{headerTitle}</Text>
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
                      <View style={[styles.statusChip, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                        <Text style={{ fontSize: 10, fontWeight: '700', color: theme.primary }}>{(item.status || 'masuk').toUpperCase()}</Text>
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
        <Pressable onPress={loadUsers} hitSlop={8} style={styles.refreshBtn}>
          <Ionicons name="refresh" size={20} color={theme.primary} />
        </Pressable>
      </View>

      <ScrollView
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

        <Card style={[styles.geoCard, { backgroundColor: theme.card }]}>
          <Card.Content>
            <View style={styles.geoHeaderRow}>
              <View style={[styles.geoIconBadge, { backgroundColor: theme.primarySoft }]}>
                <Ionicons name="location" size={18} color={theme.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoTitle, { color: theme.text }]}>Lokasi Geofence Magang</Text>
                <Text style={[styles.geoHint, { color: theme.textSecondary, marginBottom: 0 }]}>
                  Pilih lokasi kantor lewat GPS, cari alamat, atau tempel link Google Maps.
                </Text>
              </View>
            </View>

            {/* 1-Klik GPS & Cek Google Maps */}
            <View style={styles.geoQuickBtnRow}>
              <Button
                mode="contained-tonal"
                compact
                icon="crosshairs-gps"
                onPress={handleUseCurrentLocation}
                loading={locatingGeo}
                disabled={locatingGeo}
                style={{ flex: 1, borderRadius: 10 }}
              >
                Pakai Lokasi Saya
              </Button>
              {isFinite(parseFloat(geoLat)) && isFinite(parseFloat(geoLng)) && (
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
                      setGeoLat(parseFloat(p.lat).toFixed(6));
                      setGeoLng(parseFloat(p.lon).toFixed(6));
                      setPlaceResults([]);
                      setGeoMsg(`Lokasi dipilih: ${p.label.split(',').slice(0, 2).join(', ')}. Klik Simpan Lokasi.`);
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

            {/* Smart Paste Link Google Maps / Koordinat */}
            <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Tempel Link Google Maps / Koordinat</Text>
            <TextInput
              style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
              value={geoLinkInput}
              onChangeText={handleSmartPaste}
              placeholder="Tempel link Google Maps atau ketik -0.0263, 109.3425"
              placeholderTextColor={theme.textMuted}
            />

            {/* Koordinat & Radius */}
            <View style={[styles.geoRow, { marginTop: 6 }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Latitude</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={geoLat}
                  onChangeText={setGeoLat}
                  placeholder="-0.0263"
                  placeholderTextColor={theme.textMuted}
                  keyboardType={Platform.OS === 'web' ? 'default' : 'decimal-pad'}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Longitude</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={geoLng}
                  onChangeText={setGeoLng}
                  placeholder="109.3425"
                  placeholderTextColor={theme.textMuted}
                  keyboardType={Platform.OS === 'web' ? 'default' : 'decimal-pad'}
                />
              </View>
              <View style={{ width: 84 }}>
                <Text style={[styles.geoLabel, { color: theme.textSecondary }]}>Radius (m)</Text>
                <TextInput
                  style={[styles.geoInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                  value={geoRadius}
                  onChangeText={setGeoRadius}
                  placeholder="150"
                  placeholderTextColor={theme.textMuted}
                  keyboardType={Platform.OS === 'web' ? 'default' : 'numeric'}
                />
              </View>
            </View>

            {/* Preset Radius Cepat */}
            <View style={styles.radiusPresetRow}>
              <Text style={{ fontSize: 11, color: theme.textSecondary, marginRight: 4 }}>Radius cepat:</Text>
              {RADIUS_PRESETS.map((r) => {
                const active = geoRadius.trim() === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setGeoRadius(r)}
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

            {/* Peta Interaktif dengan Lingkaran Radius Biru Transparan (Web & Mobile) */}
            {isFinite(parseFloat(geoLat)) && isFinite(parseFloat(geoLng)) && (
              <GeofenceMapPreview
                lat={parseFloat(geoLat)}
                lng={parseFloat(geoLng)}
                radius={parseFloat(geoRadius) || 150}
                borderColor={theme.border}
                onPickLocation={(newLat, newLng) => {
                  setGeoLat(newLat.toFixed(6));
                  setGeoLng(newLng.toFixed(6));
                  setGeoMsg(`Titik lokasi digeser ke (${newLat.toFixed(5)}, ${newLng.toFixed(5)}). Klik Simpan Lokasi.`);
                }}
              />
            )}

            <Button
              mode="contained"
              compact
              icon="content-save"
              onPress={saveGeofence}
              loading={savingGeo}
              disabled={savingGeo}
              style={{ marginTop: 10, borderRadius: 10, backgroundColor: theme.primary }}
            >
              Simpan Lokasi Geofence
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
});
