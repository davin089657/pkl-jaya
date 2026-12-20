import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  Pressable,
  Modal,
  TextInput,
  Image,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Animated,
} from 'react-native';
import { Text, Card, Chip, Button, FAB, HelperText, ActivityIndicator } from 'react-native-paper';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Audio } from 'expo-av';
import { File as FsFile, Paths } from 'expo-file-system';
import { useThemeMode } from '../context/ThemeContext';
import { isOwnerUser } from '../lib/auth';
import {
  fetchRemote,
  fetchStatus,
  pushSync,
  getDeviceId,
  uploadPhotoDataUri,
  fetchAppData,
  pushAppData,
  SyncItem,
} from '../lib/sync';
import { downloadReportImage } from '../lib/downloadImage';
import { useResponsive } from '../lib/responsive';
import { showAlert } from '../lib/alert';

const STORAGE_KEY = 'kegiatan_harian_custom';
const REMOVED_KEY = 'kegiatan_harian_removed';
const HISTORY_KEY = 'laporan_history';
const DRAFT_PHOTOS_KEY = 'kegiatan_harian_draft_photos';
const TEMPLATES_KEY = 'kegiatan_quick_templates_custom';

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

const MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];

const DEFAULT_TEMPLATES = [
  'Melakukan pengecekan rutin sistem dan perangkat kantor.',
  'Membantu staf administrasi dalam pengelolaan dan pengarsipan berkas.',
  'Menghadiri rapat koordinasi mingguan bersama pembimbing dan tim.',
  'Melakukan input dan rekapitulasi data laporan kegiatan harian.',
  'Melakukan pemeliharaan (maintenance) dan monitoring jaringan operasional.',
];

const MONTH_KEY: Record<string, string> = {
  januari: '1', jan: '1',
  februari: '2', feb: '2',
  maret: '3', mar: '3',
  april: '4', apr: '4',
  mei: '5',
  juni: '6', jun: '6',
  juli: '7', jul: '7',
  agustus: '8', agu: '8', ags: '8',
  september: '9', sep: '9',
  oktober: '10', okt: '10',
  november: '11', nov: '11',
  desember: '12', des: '12',
};

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

function formatTimestampToDateLabel(ts?: number | string | null): string {
  if (!ts) return todayLabel();
  try {
    let d: Date;
    if (typeof ts === 'string' && ts.includes('T')) {
      d = new Date(ts);
    } else if (typeof ts === 'string' && !isNaN(Number(ts))) {
      const num = Number(ts);
      d = new Date(num > 10000000000 ? num : num * 1000);
    } else if (typeof ts === 'number') {
      d = new Date(ts > 10000000000 ? ts : ts * 1000);
    } else {
      d = new Date(ts);
    }
    if (isNaN(d.getTime())) return todayLabel();
    return `${pad(d.getDate())} ${MONTH_WORDS[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return todayLabel();
  }
}

function extractDateFromAsset(asset: any): string {
  // Coba ambil dari asset.exif (DateTimeOriginal / DateTime / GPSDateStamp)
  if (asset.exif) {
    const rawExifDate = asset.exif.DateTimeOriginal || asset.exif.DateTime || asset.exif.CreateDate;
    if (typeof rawExifDate === 'string' && rawExifDate.includes(':')) {
      // Format EXIF biasanya "YYYY:MM:DD HH:MM:SS"
      const parts = rawExifDate.split(' ')[0].split(':');
      if (parts.length === 3) {
        const year = parseInt(parts[0], 10);
        const monthIndex = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        if (!isNaN(year) && !isNaN(monthIndex) && !isNaN(day) && monthIndex >= 0 && monthIndex < 12) {
          return `${pad(day)} ${MONTH_WORDS[monthIndex]} ${year}`;
        }
      }
    }
  }

  // Coba ambil dari asset.creationTime (bawaan MediaLibrary/ImagePicker timestamp)
  if (asset.creationTime) {
    return formatTimestampToDateLabel(asset.creationTime);
  }

  // Coba ekstrak dari nama file atau URI jika mengandung tanggal (misal IMG_20260723_... atau Screenshot_2026-08-15...)
  const uriOrName = asset.fileName || asset.uri || '';
  const match = uriOrName.match(/(\d{4})[-_]?(\d{2})[-_]?(\d{2})/);
  if (match) {
    const year = parseInt(match[1], 10);
    const monthIndex = parseInt(match[2], 10) - 1;
    const day = parseInt(match[3], 10);
    if (year >= 2000 && year <= 2035 && monthIndex >= 0 && monthIndex < 12 && day >= 1 && day <= 31) {
      return `${pad(day)} ${MONTH_WORDS[monthIndex]} ${year}`;
    }
  }

  return todayLabel();
}

function todayLabel() {
  const d = new Date();
  return `${pad(d.getDate())} ${MONTH_WORDS[d.getMonth()]} ${d.getFullYear()}`;
}

function monthKeyOf(dateStr: string): string {
  const lower = dateStr.toLowerCase();
  for (const [word, key] of Object.entries(MONTH_KEY)) {
    if (lower.includes(word)) return key;
  }
  return '12';
}

function parseDateLabel(dateStr: string): number {
  if (!dateStr) return 0;
  const m = dateStr.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m) {
    const day = parseInt(m[1], 10);
    const monKey = MONTH_KEY[m[2].toLowerCase()];
    const mon = monKey ? parseInt(monKey, 10) - 1 : -1;
    const year = parseInt(m[3], 10);
    if (mon >= 0 && day >= 1 && day <= 31) return new Date(year, mon, day).getTime();
  }
  const t = Date.parse(dateStr);
  return isNaN(t) ? 0 : t;
}

interface Item {
  id: number;
  title: string;
  from: string;
  date: string;
  priority: string;
  desc?: string;
  image?: string | null;
}

interface DraftPhoto {
  id: string;
  uri: string;
  createdAt: string;
  photoDate?: string;
}

const SEED_DATA: Record<string, Item[]> = {
  '7': [
    { id: 1, title: 'Mengenal alur kerja administrasi perkantoran', from: 'Bagian Umum', date: '01 Jul 2026', priority: 'Sedang' },
    { id: 2, title: 'Menginput dan merekap surat masuk', from: 'Bagian Umum', date: '03 Jul 2026', priority: 'Sedang' },
    { id: 3, title: 'Membuat undangan kegiatan internal', from: 'Sekretariat', date: '07 Jul 2026', priority: 'Tinggi' },
    { id: 4, title: 'Mengarsipkan dokumen bulanan', from: 'Bagian Keuangan', date: '10 Jul 2026', priority: 'Sedang' },
    { id: 5, title: 'Verifikasi berkas perjalanan dinas', from: 'Bagian Kepegawaian', date: '14 Jul 2026', priority: 'Tinggi' },
    { id: 6, title: 'Rekapitulasi kehadiran mingguan', from: 'Bagian SDM', date: '17 Jul 2026', priority: 'Rendah' },
    { id: 7, title: 'Menyusun laporan kegiatan bulan Juli', from: 'Bagian Umum', date: '21 Jul 2026', priority: 'Tinggi' },
    { id: 8, title: 'Pelatihan dokumentasi perkantoran', from: 'Sekretariat', date: '24 Jul 2026', priority: 'Rendah' },
    { id: 9, title: 'Pendataan materi inventaris kantor', from: 'Bagian Umum', date: '28 Jul 2026', priority: 'Sedang' },
  ],
  '8': [
    { id: 10, title: 'Menyusun laporan kehadiran pegawai', from: 'Bagian SDM', date: '03 Ags 2026', priority: 'Sedang' },
    { id: 11, title: 'Menyusun draf undangan rapat koordinasi', from: 'Sekretariat', date: '07 Ags 2026', priority: 'Tinggi' },
    { id: 12, title: 'Pendigitalan arsip surat lama', from: 'Bagian Umum', date: '12 Ags 2026', priority: 'Rendah' },
    { id: 13, title: 'Rekapitulasi pengeluaran ATK', from: 'Bagian Keuangan', date: '18 Ags 2026', priority: 'Sedang' },
    { id: 14, title: 'Revisi SOP pelayanan administrasi', from: 'Bagian Umum', date: '24 Ags 2026', priority: 'Tinggi' },
    { id: 15, title: 'Penyusunan laporan akhir magang', from: 'Bagian Umum', date: '28 Ags 2026', priority: 'Tinggi' },
  ],
  '9': [
    { id: 16, title: 'Penyusunan data kegiatan bulan Agustus', from: 'Bagian Umum', date: '02 Sep 2026', priority: 'Tinggi' },
    { id: 17, title: 'Verifikasi berkas surat kerja', from: 'Bagian Kepegawaian', date: '08 Sep 2026', priority: 'Sedang' },
    { id: 18, title: 'Penginputan arsip digital', from: 'Bagian Umum', date: '11 Sep 2026', priority: 'Rendah' },
    { id: 19, title: 'Pembuatan undangan kegiatan seminar', from: 'Sekretariat', date: '15 Sep 2026', priority: 'Tinggi' },
    { id: 20, title: 'Rekapitulasi laporan bulanan', from: 'Bagian Keuangan', date: '22 Sep 2026', priority: 'Sedang' },
    { id: 21, title: 'Konsultasi laporan dengan pembimbing', from: 'Bagian Umum', date: '29 Sep 2026', priority: 'Sedang' },
  ],
  '10': [
    { id: 22, title: 'Pendataan inventaris kantor', from: 'Bagian Umum', date: '02 Okt 2026', priority: 'Sedang' },
    { id: 23, title: 'Pengar sipan dokumen kegiatan', from: 'Bagian Kepegawaian', date: '08 Okt 2026', priority: 'Sedang' },
    { id: 24, title: 'Penyusunan rekap kehadiran', from: 'Bagian SDM', date: '13 Okt 2026', priority: 'Rendah' },
    { id: 25, title: 'Penyusunan laporan kegiatan mingguan', from: 'Bagian Umum', date: '16 Okt 2026', priority: 'Tinggi' },
    { id: 26, title: 'Evaluasi kinerja bersama staff', from: 'Bagian Umum', date: '23 Okt 2026', priority: 'Sedang' },
    { id: 27, title: 'Rekap laporan keuangan bulanan', from: 'Bagian Keuangan', date: '29 Okt 2026', priority: 'Sedang' },
  ],
  '11': [
    { id: 28, title: 'Pendataan dokumen kemahasiswaan', from: 'Bagian Kemahasiswaan', date: '03 Nov 2026', priority: 'Sedang' },
    { id: 29, title: 'Pembuatan surat keterangan kegiatan', from: 'Sekretariat', date: '06 Nov 2026', priority: 'Sedang' },
    { id: 30, title: 'Pengarsipan dokumen bulanan', from: 'Bagian Umum', date: '12 Nov 2026', priority: 'Rendah' },
    { id: 31, title: 'Menyusun materi sosialisasi', from: 'Bagian SDM', date: '17 Nov 2026', priority: 'Tinggi' },
    { id: 32, title: 'Koordinasi kegiatan akhir tahun', from: 'Bagian Umum', date: '24 Nov 2026', priority: 'Tinggi' },
    { id: 33, title: 'Rekap pembelian ATK', from: 'Bagian Keuangan', date: '27 Nov 2026', priority: 'Sedang' },
  ],
  '12': [
    { id: 34, title: 'Penyusunan arsip administrasi akhir tahun', from: 'Bagian Umum', date: '01 Des 2026', priority: 'Tinggi' },
    { id: 35, title: 'Rekap kegiatan selama magang', from: 'Bagian Umum', date: '08 Des 2026', priority: 'Sedang' },
    { id: 36, title: 'Verifikasi kelengkapan berkas', from: 'Bagian Kepegawaian', date: '10 Des 2026', priority: 'Sedang' },
    { id: 37, title: 'Penyusunan laporan akhir magang', from: 'Bagian Umum', date: '15 Des 2026', priority: 'Tinggi' },
    { id: 38, title: 'Persiapan presentasi hasil magang', from: 'Bagian Umum', date: '18 Des 2026', priority: 'Tinggi' },
    { id: 39, title: 'Penyerahan laporan akhir magang', from: 'Bagian Umum', date: '23 Des 2026', priority: 'Tinggi' },
  ],
};

export default function SuratMasukScreen() {
  const navigation = useNavigation<{ navigate: (screen: string) => void; goBack: () => void }>();
  const { theme, isDark } = useThemeMode();
  const { isDesktop, isTablet, contentMaxWidth, horizontalPadding, gridColumns } = useResponsive();
  const [selectedMonth, setSelectedMonth] = useState<string | 'all'>('all');
  const [customItems, setCustomItems] = useState<Item[]>([]);
  const [removedIds, setRemovedIds] = useState<number[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedItem, setSelectedItem] = useState<Item | SyncItem | null>(null);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [formDate, setFormDate] = useState(todayLabel());
  const [formDesc, setFormDesc] = useState('');
  const [formImage, setFormImage] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [remoteItems, setRemoteItems] = useState<SyncItem[]>([]);
  const [draftPhotos, setDraftPhotos] = useState<DraftPhoto[]>([]);
  const [stagingModalVisible, setStagingModalVisible] = useState(false);
  const [quickTemplates, setQuickTemplates] = useState<string[]>(DEFAULT_TEMPLATES);
  const [templateModalVisible, setTemplateModalVisible] = useState(false);
  const [newTemplateText, setNewTemplateText] = useState('');

  const wave1 = useRef(new Animated.Value(0.3)).current;
  const wave2 = useRef(new Animated.Value(0.3)).current;
  const wave3 = useRef(new Animated.Value(0.3)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const waveLoopRef = useRef<Animated.CompositeAnimation | null>(null);
  const recognitionRef = useRef<any>(null);
  const baseTextRef = useRef<string>('');
  const latestTextRef = useRef<string>('');
  const isListeningRef = useRef<boolean>(false);
  const recordingWantActiveRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const reopenFormAfterTemplateRef = useRef<boolean>(false);
  const [syncState, setSyncState] = useState<'off' | 'ok' | 'err' | 'syncing'>('off');
  const customItemsRef = useRef<Item[]>([]);
  const removedIdsRef = useRef<number[]>([]);
  const remoteDeletedRef = useRef<string[]>([]);
  const lastRevRef = useRef<number | null>(null);
  const dirtyRef = useRef(true);
  const hydratedRef = useRef(false);
  const syncInFlightRef = useRef<Promise<void> | null>(null);

  const runSync = useCallback(async () => {
    if (!hydratedRef.current) return;
    if (syncInFlightRef.current) return syncInFlightRef.current;

    const p = (async () => {
      try {
        const deviceId = await getDeviceId();
        let pushRev: number | null = null;
        if (dirtyRef.current) {
          setSyncState('syncing');
          const upserts: SyncItem[] = customItemsRef.current.map((i) => ({ ...i, id: String(i.id) }));
          const allDeleted = Array.from(
            new Set([...removedIdsRef.current.map(String), ...remoteDeletedRef.current])
          );
          pushRev = await pushSync(upserts, allDeleted, (uploadedMap) => {
            // Ganti URI file:// / data: lokal dengan URL permanen /uploads/... agar tidak diunggah ulang tiap sync
            const nextList = customItemsRef.current.map((item) => {
              const nextImg = uploadedMap[String(item.id)];
              return nextImg ? { ...item, image: nextImg } : item;
            });
            customItemsRef.current = nextList;
            if (mountedRef.current) setCustomItems(nextList);
            AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(nextList)).catch(() => {});
          });
          if (pushRev !== null) {
            dirtyRef.current = false;
            remoteDeletedRef.current = [];
          }
        }
        const status = await fetchStatus();
        const needPull = status !== null && (lastRevRef.current === null || status.revision !== lastRevRef.current);
        if (!needPull) {
          if (pushRev !== null) lastRevRef.current = pushRev;
          if (pushRev !== null) setSyncState('ok');
          return;
        }
        if (pushRev === null) setSyncState('syncing');
        const remote = await fetchRemote();
        if (!remote) {
          setSyncState('err');
          return;
        }
        lastRevRef.current = status ? status.revision : pushRev;
        const deletedIds = new Set(remote.deletions.map((d) => String(d.id)));

        // Terapkan penghapusan (baik seed maupun custom) dari server ke penyimpanan lokal
        if (deletedIds.size > 0) {
          const numericDeletions = [...deletedIds].map(Number).filter((n) => !isNaN(n));
          if (numericDeletions.length > 0) {
            const nextRemoved = Array.from(new Set([...removedIdsRef.current, ...numericDeletions]));
            removedIdsRef.current = nextRemoved;
            setRemovedIds(nextRemoved);
            AsyncStorage.setItem(REMOVED_KEY, JSON.stringify(nextRemoved)).catch(() => {});
          }
        }

        // Sinkronkan laporan remote (tambah baru, perbarui perubahan, dan hapus yang sudah dihapus di server)
        const remoteReports = Array.isArray(remote.reports) ? remote.reports : [];
        let changedLocal = false;
        const filteredLocal = customItemsRef.current.filter((i) => {
          if (deletedIds.has(String(i.id))) {
            changedLocal = true;
            return false;
          }
          return true;
        });
        const mergedMap = new Map<string, Item>(filteredLocal.map((i) => [String(i.id), i]));

        for (const r of remoteReports) {
          const sid = String(r.id);
          if (deletedIds.has(sid)) continue;
          const existing = mergedMap.get(sid);
          const itemNumId = existing
            ? existing.id
            : isNaN(Number(r.id))
              ? Date.now() + Math.floor(Math.random() * 10000)
              : Number(r.id);
          const nextItem: Item = {
            id: itemNumId,
            title: r.title || existing?.title || 'Catatan kegiatan',
            from: r.from || existing?.from || 'Laporan Cloud',
            date: r.date || existing?.date || todayLabel(),
            priority: r.priority || existing?.priority || 'Sedang',
            desc: r.desc ?? existing?.desc ?? '',
            image: r.image !== undefined ? (r.image || undefined) : existing?.image,
          };
          if (
            !existing ||
            existing.title !== nextItem.title ||
            existing.date !== nextItem.date ||
            existing.desc !== nextItem.desc ||
            existing.from !== nextItem.from ||
            existing.priority !== nextItem.priority ||
            (existing.image || '') !== (nextItem.image || '')
          ) {
            mergedMap.set(sid, nextItem);
            changedLocal = true;
          }
        }

        if (changedLocal) {
          const mergedList = Array.from(mergedMap.values());
          customItemsRef.current = mergedList;
          if (mountedRef.current) setCustomItems(mergedList);
          try {
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(mergedList));
          } catch (e) {
            console.warn('Gagal menyimpan sinkronisasi lokal:', e);
          }
        }

        const incoming = remoteReports.filter(
          (r) => !deletedIds.has(String(r.id)) && r.ownerDevice !== deviceId
        );
        if (mountedRef.current) {
          setRemoteItems(incoming);
          setSyncState('ok');
        }
      } finally {
        syncInFlightRef.current = null;
      }
    })();

    syncInFlightRef.current = p;
    return p;
  }, []);

  useEffect(() => {
    isOwnerUser().then(setIsOwner);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      runSync();
    }, 20000);
    return () => clearInterval(t);
  }, [runSync]);

  useFocusEffect(
    useCallback(() => {
      runSync();
    }, [runSync])
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [rawItems, rawRemoved, rawDrafts, rawTemplates] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(REMOVED_KEY),
          AsyncStorage.getItem(DRAFT_PHOTOS_KEY),
          AsyncStorage.getItem(TEMPLATES_KEY),
        ]);
        if (!active) return;
        if (rawItems) {
          const items: Item[] = JSON.parse(rawItems);
          if (Array.isArray(items)) {
            let strippedBlob = false;
            const cleaned = items.map((i) => {
              if (i.image && i.image.startsWith('blob:')) {
                strippedBlob = true;
                return { ...i, image: undefined };
              }
              return i;
            });
            if (strippedBlob) {
              AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned)).catch(() => {});
            }
            customItemsRef.current = cleaned;
            setCustomItems(cleaned);
          }
        }
        if (rawRemoved) {
          const parsed = JSON.parse(rawRemoved);
          if (Array.isArray(parsed)) {
            removedIdsRef.current = parsed;
            setRemovedIds(parsed);
          }
        }
        if (rawDrafts) {
          const parsed = JSON.parse(rawDrafts);
          if (Array.isArray(parsed)) setDraftPhotos(parsed);
        }
        if (rawTemplates) {
          const parsed = JSON.parse(rawTemplates);
          if (Array.isArray(parsed)) setQuickTemplates(parsed);
        }
      } catch {}

      hydratedRef.current = true;
      runSync();

      fetchAppData()
        .then((remoteApp) => {
          if (!active || !remoteApp) return;
          if (Array.isArray(remoteApp.draftPhotos) && remoteApp.draftPhotos.length > 0) {
            setDraftPhotos((prev) => {
              const byId = new Map<string, DraftPhoto>();
              for (const p of prev) byId.set(p.id, p);
              for (const r of remoteApp.draftPhotos as DraftPhoto[]) {
                if (r && r.uri && !r.uri.startsWith('file://')) byId.set(r.id, r);
              }
              const merged = Array.from(byId.values());
              AsyncStorage.setItem(DRAFT_PHOTOS_KEY, JSON.stringify(merged)).catch(() => {});
              return merged;
            });
          }
          if (Array.isArray(remoteApp.quickTemplates)) {
            setQuickTemplates(remoteApp.quickTemplates);
            AsyncStorage.setItem(TEMPLATES_KEY, JSON.stringify(remoteApp.quickTemplates)).catch(() => {});
          }
        })
        .catch(() => {});
    })();
    return () => {
      active = false;
    };
  }, [runSync]);

  const saveTemplates = async (templates: string[]) => {
    setQuickTemplates(templates);
    try {
      await AsyncStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
    } catch {}
    pushAppData({ quickTemplates: templates }).catch(() => {});
  };

  const addCustomTemplate = async () => {
    if (!newTemplateText.trim()) return;
    const updated = [newTemplateText.trim(), ...quickTemplates];
    await saveTemplates(updated);
    setNewTemplateText('');
  };

  const deleteCustomTemplate = async (index: number) => {
    const updated = quickTemplates.filter((_, i) => i !== index);
    await saveTemplates(updated);
  };

  const saveItems = async (items: Item[]) => {
    setCustomItems(items);
    customItemsRef.current = items;
    dirtyRef.current = true;
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      showAlert(
        'Penyimpanan gagal',
        'Data tidak tersimpan. Gunakan foto berukuran kecil atau kosongkan penyimpanan perangkat.'
      );
    }
    runSync();
  };

  const removeImageFile = (item: Item | SyncItem) => {
    const uri = item.image;
    if (!uri || !uri.startsWith('file://')) return;
    try {
      const f = new FsFile(uri);
      if (f.exists) f.delete();
    } catch {}
  };

  const logHistory = async (action: string, title: string) => {
    try {
      const raw = await AsyncStorage.getItem(HISTORY_KEY);
      const list: { id: number; text: string; time: string }[] = raw ? JSON.parse(raw) : [];
      const now = new Date();
      const time = `${pad(now.getDate())} ${MONTH_WORDS[now.getMonth()]} ${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
      await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify([...list, { id: Date.now(), text: `${action}: ${title}`, time }]));
    } catch {}
  };

  const compressImageUri = async (uri: string): Promise<string> => {
    try {
      const manipResult = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: 1024 } }],
        { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: Platform.OS === 'web' }
      );
      if (Platform.OS === 'web' && manipResult.base64) {
        const dataUri = `data:image/jpeg;base64,${manipResult.base64}`;
        return await uploadPhotoDataUri(dataUri);
      }
      return manipResult.uri;
    } catch {
      return uri;
    }
  };

  const pickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showAlert('Izin dibutuhkan', 'Izinkan akses galeri untuk melampirkan foto kegiatan.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      base64: false,
      exif: true,
    });
    if (!result.canceled && result.assets.length > 0) {
      const asset = result.assets[0];
      const detectedDate = extractDateFromAsset(asset);
      setFormDate(detectedDate);

      const compressedUri = await compressImageUri(asset.uri);
      if (Platform.OS !== 'web' && compressedUri.startsWith('file://')) {
        try {
          const dest = new FsFile(Paths.document, `laporan_${Date.now()}.jpg`);
          new FsFile(compressedUri).copy(dest);
          setFormImage(dest.uri);
        } catch {
          setFormImage(compressedUri);
        }
      } else {
        setFormImage(compressedUri);
      }
    }
  };

  const saveDraftPhotos = async (photos: DraftPhoto[]) => {
    setDraftPhotos(photos);
    try {
      await AsyncStorage.setItem(DRAFT_PHOTOS_KEY, JSON.stringify(photos));
    } catch {}
    // Hanya sinkronkan draf foto yang sudah berupa URL server (jangan push file:// lokal yang tidak bisa dibuka perangkat lain)
    const cloudDrafts = photos.filter(
      (p) => p.uri && (p.uri.startsWith('/uploads/') || p.uri.startsWith('http://') || p.uri.startsWith('https://'))
    );
    pushAppData({ draftPhotos: cloudDrafts }).catch(() => {});
  };

  const collectMultiplePhotos = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showAlert('Izin dibutuhkan', 'Izinkan akses galeri untuk mengumpulkan foto kegiatan.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.7,
      base64: false,
      exif: true,
    });
    if (!result.canceled && result.assets.length > 0) {
      const newDrafts: DraftPhoto[] = [];
      for (const asset of result.assets) {
        const detectedDate = extractDateFromAsset(asset);
        const compressedUri = await compressImageUri(asset.uri);
        let finalUri = compressedUri;
        if (Platform.OS !== 'web' && compressedUri.startsWith('file://')) {
          try {
            const dest = new FsFile(Paths.document, `draft_${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`);
            new FsFile(compressedUri).copy(dest);
            finalUri = dest.uri;
          } catch {
            finalUri = compressedUri;
          }
        }
        newDrafts.push({
          id: `${Date.now()}_${Math.random().toString(36).substring(7)}`,
          uri: finalUri,
          createdAt: todayLabel(),
          photoDate: detectedDate,
        });
      }
      const updated = [...newDrafts, ...draftPhotos];
      await saveDraftPhotos(updated);
      setStagingModalVisible(true);
    }
  };

  const useDraftPhotoForReport = (draft: DraftPhoto) => {
    setFormImage(draft.uri);
    setFormDate(draft.photoDate || todayLabel());
    setFormDesc('');
    setEditingItem(null);
    setStagingModalVisible(false);
    setModalVisible(true);
  };

  const deleteDraftPhoto = async (id: string) => {
    const updated = draftPhotos.filter((p) => p.id !== id);
    await saveDraftPhotos(updated);
  };

  const closeModal = () => {
    if (isListeningRef.current || recordingRef.current || recognitionRef.current) {
      stopVoiceRecording();
    }
    setModalVisible(false);
    setEditingItem(null);
    setFormDate(todayLabel());
    setFormDesc('');
    setFormImage(null);
  };

  const openEdit = (item: Item | SyncItem) => {
    setEditingItem(item as Item);
    setFormDate(item.date);
    setFormDesc(item.desc ?? '');
    setFormImage(item.image ?? null);
    setModalVisible(true);
  };

  const handleSubmit = async () => {
    if (!formDesc.trim()) return;
    const key = monthKeyOf(formDate);
    const monthLabel = MONTHS.find((m) => m.key === key)?.label ?? 'Desember';
    const nextTitle = formDesc.trim().split('\n')[0].slice(0, 40) || 'Catatan kegiatan';
    if (editingItem) {
      if (editingItem.id >= 100000) {
        const next = customItems.map((i) =>
          i.id === editingItem.id
            ? {
                ...i,
                title: nextTitle,
                from: monthLabel,
                date: formDate.trim(),
                desc: formDesc.trim(),
                image: formImage ?? undefined,
              }
            : i
        );
        await saveItems(next);
        await logHistory('Laporan diedit', nextTitle);
      } else {
        const edited: Item = {
          id: Date.now(),
          title: nextTitle,
          from: monthLabel,
          date: formDate.trim(),
          priority: editingItem.priority,
          desc: formDesc.trim(),
          image: formImage ?? undefined,
        };
        const nextRemoved = [...removedIds, editingItem.id];
        setRemovedIds(nextRemoved);
        removedIdsRef.current = nextRemoved;
        dirtyRef.current = true;
        await AsyncStorage.setItem(REMOVED_KEY, JSON.stringify(nextRemoved));
        await saveItems([edited, ...customItems]);
        await logHistory('Laporan diedit', edited.title);
      }
      closeModal();
      return;
    }
    const item: Item = {
      id: Date.now(),
      title: nextTitle,
      from: monthLabel,
      date: formDate.trim(),
      priority: 'Sedang',
      desc: formDesc.trim(),
      image: formImage ?? undefined,
    };
    await saveItems([item, ...customItems]);
    await logHistory('Laporan ditambahkan', item.title);
    if (formImage) {
      const remainingDrafts = draftPhotos.filter((p) => p.uri !== formImage);
      if (remainingDrafts.length !== draftPhotos.length) {
        saveDraftPhotos(remainingDrafts);
      }
    }
    closeModal();
  };

  const startWaveAnimation = () => {
    const useNative = Platform.OS !== 'web';
    waveLoopRef.current?.stop();
    const loop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(wave1, { toValue: 1, duration: 250, useNativeDriver: useNative }),
          Animated.timing(wave1, { toValue: 0.2, duration: 250, useNativeDriver: useNative }),
        ]),
        Animated.sequence([
          Animated.timing(wave2, { toValue: 1, duration: 400, useNativeDriver: useNative }),
          Animated.timing(wave2, { toValue: 0.2, duration: 400, useNativeDriver: useNative }),
        ]),
        Animated.sequence([
          Animated.timing(wave3, { toValue: 1, duration: 200, useNativeDriver: useNative }),
          Animated.timing(wave3, { toValue: 0.2, duration: 200, useNativeDriver: useNative }),
        ]),
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.08, duration: 350, useNativeDriver: useNative }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 350, useNativeDriver: useNative }),
        ]),
      ])
    );
    waveLoopRef.current = loop;
    loop.start();
  };

  const stopWaveAnimation = () => {
    waveLoopRef.current?.stop();
    waveLoopRef.current = null;
    wave1.stopAnimation();
    wave2.stopAnimation();
    wave3.stopAnimation();
    pulseAnim.stopAnimation();
    wave1.setValue(0.3);
    wave2.setValue(0.3);
    wave3.setValue(0.3);
    pulseAnim.setValue(1);
  };

  const recordingRef = useRef<Audio.Recording | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      isListeningRef.current = false;
      recordingWantActiveRef.current = false;
      waveLoopRef.current?.stop();
      waveLoopRef.current = null;
      if (recordingRef.current) {
        const rec = recordingRef.current;
        recordingRef.current = null;
        rec.stopAndUnloadAsync().catch(() => {});
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
        recognitionRef.current = null;
      }
    };
  }, []);

  const startVoiceRecording = async () => {
    if (Platform.OS !== 'web') {
      try {
        recordingWantActiveRef.current = true;
        const permission = await Audio.requestPermissionsAsync();
        if (!permission.granted || !recordingWantActiveRef.current || !mountedRef.current) {
          recordingWantActiveRef.current = false;
          if (!permission.granted) {
            showAlert('Izin Dibutuhkan', 'Izinkan akses mikrofon untuk merekam suara.');
          }
          return;
        }

        if (isListeningRef.current) return;

        await Audio.setAudioModeAsync({
          allowsRecordingIOS: true,
          playsInSilentModeIOS: true,
        });
        if (!recordingWantActiveRef.current || !mountedRef.current) return;

        isListeningRef.current = true;
        setIsListening(true);
        startWaveAnimation();

        const { recording } = await Audio.Recording.createAsync(
          Audio.RecordingOptionsPresets.HIGH_QUALITY
        );
        // Jika pengguna melepas tombol atau menutup layar sebelum perekaman selesai inisialisasi, segera hentikan
        if (!recordingWantActiveRef.current || !mountedRef.current) {
          await recording.stopAndUnloadAsync().catch(() => {});
          return;
        }
        recordingRef.current = recording;
      } catch (err: any) {
        console.error('Recording error:', err);
        recordingWantActiveRef.current = false;
        stopVoiceRecording();
      }
      return;
    }

    if (typeof window !== 'undefined') {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

      if (!SpeechRecognition) {
        showAlert(
          'Fitur Tidak Didukung Browser',
          'Perekam suara tidak didukung di browser ini. Gunakan Google Chrome.'
        );
        return;
      }

      if (isListeningRef.current) return;

      isListeningRef.current = true;
      setIsListening(true);
      startWaveAnimation();

      baseTextRef.current = formDesc;
      latestTextRef.current = formDesc;

      const initRecognition = () => {
        if (!isListeningRef.current) return;
        try {
          const recognition = new SpeechRecognition();
          recognition.lang = 'id-ID';
          recognition.continuous = true;
          recognition.interimResults = true;

          recognition.onresult = (event: any) => {
            let currentTranscript = '';
            for (let i = 0; i < event.results.length; i++) {
              currentTranscript += event.results[i][0].transcript;
            }
            const prefix = baseTextRef.current ? baseTextRef.current.trim() + ' ' : '';
            const fullText = prefix + currentTranscript;
            latestTextRef.current = fullText;
            setFormDesc(fullText);
          };

          recognition.onerror = (event: any) => {
            console.warn('Speech recognition error:', event.error);
            if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
              stopVoiceRecording();
            }
          };

          recognition.onend = () => {
            if (isListeningRef.current) {
              baseTextRef.current = latestTextRef.current;
              setTimeout(() => {
                if (isListeningRef.current) {
                  initRecognition();
                }
              }, 100);
            } else {
              stopWaveAnimation();
            }
          };

          recognition.start();
          recognitionRef.current = recognition;
        } catch (err) {
          console.error('Recognition start error:', err);
        }
      };

      initRecognition();
    }
  };

  const stopVoiceRecording = async () => {
    recordingWantActiveRef.current = false;
    isListeningRef.current = false;
    setIsListening(false);
    stopWaveAnimation();

    if (Platform.OS !== 'web' && recordingRef.current) {
      const rec = recordingRef.current;
      recordingRef.current = null;
      try {
        await rec.stopAndUnloadAsync();
        const uri = rec.getURI();
        if (uri && mountedRef.current) {
          setIsTranscribing(true);
          try {
            const formData = new FormData();
            formData.append('file', {
              uri,
              type: 'audio/m4a',
              name: 'audio.m4a',
            } as any);

            // Gunakan API Speech-to-Text Whisper AI
            const response = await fetch('https://api.lemonfox.ai/v1/audio/transcriptions', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer Lmfx_66dc6497f1f31a2ef9c5f0a6',
              },
              body: formData,
            });

            if (!response.ok) {
              showAlert('Transkripsi Gagal', 'Gagal mengubah suara menjadi teks. Coba lagi atau ketik manual.');
            } else {
              const result = await response.json().catch(() => null);
              if (result && result.text && mountedRef.current) {
                const cleanSpeech = String(result.text).trim();
                if (cleanSpeech) {
                  setFormDesc((prev) => (prev ? `${prev} ${cleanSpeech}` : cleanSpeech));
                }
              }
            }
          } catch (transcribeErr) {
            console.warn('Transcribe error:', transcribeErr);
            if (mountedRef.current) {
              showAlert('Transkripsi Gagal', 'Koneksi terputus saat mengubah suara ke teks.');
            }
          } finally {
            if (mountedRef.current) setIsTranscribing(false);
          }
        }
      } catch (err) {
        console.warn('Stop recording err:', err);
        if (mountedRef.current) setIsTranscribing(false);
      }
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (e) {
        console.warn(e);
      }
      recognitionRef.current = null;
    }
  };

  const handleVoiceToggle = () => {
    if (isListeningRef.current) {
      stopVoiceRecording();
    } else {
      startVoiceRecording();
    }
  };

  const handlePttPressIn = () => {
    if (!isListeningRef.current) {
      startVoiceRecording();
    }
  };

  const handlePttPressOut = () => {
    recordingWantActiveRef.current = false;
    if (isListeningRef.current || recordingRef.current) {
      stopVoiceRecording();
    }
  };

  const deleteItem = async (item: Item | SyncItem) => {
    if ('sender' in item && item.ownerDevice && !customItemsRef.current.some((c) => String(c.id) === String(item.id))) {
      const doDelete = () => {
        dirtyRef.current = true;
        remoteDeletedRef.current = [...remoteDeletedRef.current, String(item.id)];
        setRemoteItems((prev) => prev.filter((r) => String(r.id) !== String(item.id)));
        runSync();
      };
      showAlert(
        'Hapus laporan ini?',
        `Laporan dari ${item.sender ?? 'pengguna lain'} akan dihapus untuk semua pengguna.`,
        [
          { text: 'Batal', style: 'cancel' },
          { text: 'Hapus', style: 'destructive', onPress: doDelete },
        ]
      );
      return;
    }
    const it = item as Item;
    removeImageFile(it);
    const nextRemoved = Array.from(new Set([...removedIdsRef.current, it.id]));
    setRemovedIds(nextRemoved);
    removedIdsRef.current = nextRemoved;
    dirtyRef.current = true;
    await AsyncStorage.setItem(REMOVED_KEY, JSON.stringify(nextRemoved)).catch(() => {});
    if (it.id >= 100000) {
      const next = customItemsRef.current.filter((i) => i.id !== it.id);
      await saveItems(next);
      await logHistory('Laporan dihapus', it.title);
      return;
    }
    await logHistory('Laporan dihapus', it.title);
    runSync();
  };

  const customIdSet = new Set(customItems.map((i) => String(i.id)));
  const userItems = customItems.filter((i) => selectedMonth === 'all' || monthKeyOf(i.date) === selectedMonth);
  const seedItems = isOwner
    ? Object.values(SEED_DATA)
        .flat()
        .filter((i) => !removedIds.includes(i.id) && (selectedMonth === 'all' || monthKeyOf(i.date) === selectedMonth))
    : [];
  const remoteFiltered = remoteItems.filter(
    (i) => !customIdSet.has(String(i.id)) && (selectedMonth === 'all' || monthKeyOf(i.date) === selectedMonth)
  );
  const data = [...userItems, ...remoteFiltered, ...seedItems].sort(
    (a, b) => parseDateLabel(a.date) - parseDateLabel(b.date)
  );
  const remoteIds = new Set(remoteFiltered.map((r) => String(r.id)));
  const thumbHeight = isDesktop ? 130 : isTablet ? 112 : 92;
  const cellMaxWidth = `${(100 / gridColumns).toFixed(2)}%` as any;
  const getPriorityColor = (p: string) => {
    if (p === 'Tinggi') return '#E53935';
    if (p === 'Sedang') return '#FB8C00';
    return '#43A047';
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="clipboard" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Kegiatan Harian</Text>
        <Pressable style={styles.syncStatus} onPress={runSync} hitSlop={8}>
          {syncState === 'syncing' ? (
            <ActivityIndicator size={12} color={theme.primary} />
          ) : (
            <Ionicons
              name={syncState === 'ok' ? 'cloud-done' : syncState === 'err' ? 'cloud-offline' : 'cloud-outline'}
              size={17}
              color={syncState === 'ok' ? theme.success : syncState === 'err' ? theme.danger : theme.textMuted}
            />
          )}
        </Pressable>
      </View>

      <View style={[styles.pageContainer, { maxWidth: contentMaxWidth }]}>
        <View style={[styles.chipContainer, { paddingHorizontal: horizontalPadding }]}>
          {[{ key: 'all', label: 'Semua' }, ...MONTHS].map((m) => {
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

        <View style={[styles.draftBannerRow, { paddingHorizontal: horizontalPadding }]}>
          <Pressable style={[styles.collectBtn, { backgroundColor: theme.primary }]} onPress={collectMultiplePhotos}>
            <Ionicons name="images" size={15} color="#fff" />
            <Text style={styles.collectBtnText}>+ Kumpulkan Foto</Text>
          </Pressable>

          <Pressable style={[styles.draftBasketBtn, { backgroundColor: isDark ? '#1E293B' : '#E8F0FF', borderColor: theme.primary }]} onPress={() => setStagingModalVisible(true)}>
            <Ionicons name="folder-open" size={15} color={theme.primary} />
            <Text style={[styles.draftBasketText, { color: theme.primary }]}>Draf Foto</Text>
            {draftPhotos.length > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{draftPhotos.length}</Text>
              </View>
            )}
          </Pressable>

          <Pressable style={[styles.draftBasketBtn, { backgroundColor: isDark ? '#1E293B' : '#E8F0FF', borderColor: theme.primary }]} onPress={() => navigation.navigate('Pdf')}>
            <Ionicons name="document-text" size={15} color={theme.primary} />
            <Text style={[styles.draftBasketText, { color: theme.primary }]}>Buat PDF</Text>
          </Pressable>
        </View>

        <Text style={[styles.countText, { color: theme.textSecondary, paddingHorizontal: horizontalPadding }]}>
          {selectedMonth === 'all'
            ? `${data.length} kegiatan harian semua bulan`
            : `${data.length} kegiatan harian bulan ${MONTHS.find((m) => m.key === selectedMonth)?.label}`}
        </Text>

        <FlatList
          key={`grid-${gridColumns}`}
          data={data}
          keyExtractor={(item) => item.id.toString()}
          numColumns={gridColumns}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 90 }}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="clipboard-outline" size={44} color={theme.textMuted} />
              <Text style={[styles.emptyStateTitle, { color: theme.text }]}>Belum ada kegiatan harian</Text>
              <Text style={[styles.emptyStateDesc, { color: theme.textSecondary }]}>
                Tekan tombol + untuk mencatat kegiatan harian Anda.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isRemote = remoteIds.has(String(item.id));
            return (
              <Pressable style={[styles.gridCell, { maxWidth: cellMaxWidth }]} onPress={() => setSelectedItem(item)}>
                <Card style={[styles.cellCard, { backgroundColor: theme.card }]}>
                  <Card.Content style={styles.cellContent}>
                    {isRemote && (item as SyncItem).sender ? (
                      <Text style={styles.cellSender} numberOfLines={1}>
                        {(item as SyncItem).sender}
                      </Text>
                    ) : null}
                    {item.image ? (
                      <Image source={{ uri: item.image }} style={[styles.thumb, { height: thumbHeight }]} resizeMode="cover" />
                    ) : (
                      <View style={[styles.thumb, styles.thumbPlaceholder, { height: thumbHeight, backgroundColor: isDark ? '#1E293B' : '#E3F2FD' }]}>
                        <Ionicons name="image" size={18} color={theme.primary} />
                      </View>
                    )}
                    <Text style={[styles.cellTitle, { color: theme.text }]} numberOfLines={1}>{item.title}</Text>
                    <View style={[styles.dot, { backgroundColor: getPriorityColor(item.priority) }]} />
                    <Text style={[styles.cellDate, { color: theme.textMuted }]} numberOfLines={1}>{item.date}</Text>
                  </Card.Content>
                  {!isRemote && (
                    <Pressable
                      style={[styles.cellEdit, { backgroundColor: isDark ? '#334155' : '#E8F0FF' }]}
                      hitSlop={6}
                      onPress={(e) => { e.stopPropagation(); openEdit(item); }}
                    >
                      <Ionicons name="pencil" size={15} color={theme.primary} />
                    </Pressable>
                  )}
                  <Pressable
                    style={[styles.cellDelete, isRemote && styles.cellDeleteRemote]}
                    hitSlop={6}
                    onPress={(e) => { e.stopPropagation(); deleteItem(item); }}
                  >
                    <Ionicons name="close-circle" size={18} color="#E53935" />
                  </Pressable>
                </Card>
              </Pressable>
            );
          }}
        />
      </View>

      <FAB icon="plus" style={[styles.fab, { backgroundColor: theme.primary }]} onPress={() => setModalVisible(true)} />

      {/* Modal Galeri Draf Foto (Photo Staging Area) */}
      <Modal visible={stagingModalVisible} transparent animationType="slide" onRequestClose={() => setStagingModalVisible(false)}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setStagingModalVisible(false)} />
          <View style={[styles.stagingModalCard, { backgroundColor: theme.card }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="images" size={20} color={theme.primary} />
                <Text style={[styles.modalTitle, { color: theme.text }]}>Galeri Draf Foto ({draftPhotos.length})</Text>
              </View>
              <Pressable onPress={() => setStagingModalVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </Pressable>
            </View>

            <Text style={[styles.stagingSubtitle, { color: theme.textSecondary }]}>
              Foto-foto ini telah dikumpulkan dan belum dilaporkan. Ketuk "Buat Laporan" pada foto untuk mengisi deskripsi & tanggal.
            </Text>

            <Button
              mode="outlined"
              icon="plus"
              onPress={collectMultiplePhotos}
              style={[styles.addMoreDraftBtn, { borderColor: theme.primary }]}
              textColor={theme.primary}
            >
              + Tambah Foto Lagi dari Galeri
            </Button>

            {draftPhotos.length === 0 ? (
              <View style={styles.emptyDraftContainer}>
                <Ionicons name="images-outline" size={44} color={theme.textMuted} />
                <Text style={[styles.emptyDraftText, { color: theme.textMuted }]}>Belum ada foto kegiatan di area draf</Text>
              </View>
            ) : (
              <ScrollView contentContainerStyle={styles.draftGridContainer} showsVerticalScrollIndicator={false}>
                {draftPhotos.map((photo) => (
                  <View key={photo.id} style={[styles.draftCard, { backgroundColor: isDark ? '#0F172A' : '#F5F7FA', borderColor: theme.border }]}>
                    <Image source={{ uri: photo.uri }} style={styles.draftThumb} resizeMode="cover" />
                    {photo.photoDate ? (
                      <View style={styles.draftDateBadge}>
                        <Ionicons name="calendar-outline" size={10} color="#fff" />
                        <Text style={styles.draftDateText} numberOfLines={1}>{photo.photoDate}</Text>
                      </View>
                    ) : null}
                    <Pressable
                      style={styles.deleteDraftBtn}
                      onPress={() => deleteDraftPhoto(photo.id)}
                      hitSlop={6}
                    >
                      <Ionicons name="close-circle" size={22} color="#E53935" />
                    </Pressable>
                    <Button
                      mode="contained"
                      compact
                      onPress={() => useDraftPhotoForReport(photo)}
                      style={[styles.useDraftBtn, { backgroundColor: theme.primary }]}
                      labelStyle={{ fontSize: 10, marginHorizontal: 2 }}
                    >
                      Buat Laporan
                    </Button>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={closeModal}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeModal} />
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>{editingItem ? 'Edit Laporan' : 'Tambah Kegiatan Harian'}</Text>
              <Pressable onPress={closeModal} hitSlop={8}>
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={[styles.label, { color: theme.text }]}>Tanggal</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                value={formDate}
                onChangeText={setFormDate}
                placeholder="cth: 05 Jul 2026"
                placeholderTextColor={theme.textMuted}
              />

              <Text style={[styles.label, { color: theme.text }]}>Foto Kegiatan</Text>
              <Pressable style={[styles.imagePicker, { borderColor: theme.border, backgroundColor: isDark ? '#0F172A' : '#FAFAFA' }]} onPress={pickImage}>
                {formImage ? (
                  <Image source={{ uri: formImage }} style={styles.pickedImage} resizeMode="cover" />
                ) : (
                  <View style={styles.imagePickerPlaceholder}>
                    <Ionicons name="image" size={28} color={theme.primary} />
                    <Text style={[styles.imagePickerText, { color: theme.primary }]}>Pilih gambar dari galeri</Text>
                  </View>
                )}
              </Pressable>

              <View style={styles.labelVoiceRow}>
                <Text style={[styles.labelNoMargin, { color: theme.text }]}>Penjelasan Kegiatan</Text>
                <View style={styles.voiceButtonsContainer}>
                  {isTranscribing && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: 4 }}>
                      <ActivityIndicator size={12} color={theme.primary} />
                      <Text style={{ fontSize: 11, color: theme.primary, fontWeight: '600' }}>Mengubah ke teks...</Text>
                    </View>
                  )}
                  <Pressable
                    style={[styles.voiceBtn, { backgroundColor: isDark ? '#1E293B' : '#E8F0FF', borderColor: theme.primary }, isListening && styles.voiceBtnActive]}
                    onPress={handleVoiceToggle}
                    disabled={isTranscribing}
                  >
                    <Ionicons
                      name={isListening ? 'stop-circle-outline' : 'mic-outline'}
                      size={15}
                      color={isListening ? '#fff' : theme.primary}
                    />
                    <Text style={[styles.voiceBtnText, { color: isListening ? '#fff' : theme.primary }]}>
                      {isListening ? 'Stop Rekam' : 'Rekam Suara'}
                    </Text>
                  </Pressable>

                  <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
                    <Pressable
                      style={[styles.pttBtn, { backgroundColor: isDark ? '#1E293B' : '#E8F0FF', borderColor: theme.primary }, isListening && styles.pttBtnActive]}
                      onPressIn={handlePttPressIn}
                      onPressOut={handlePttPressOut}
                      disabled={isTranscribing}
                    >
                      {isListening ? (
                        <View style={styles.waveContainer}>
                          <Animated.View style={[styles.waveBar, { transform: [{ scaleY: wave1 }] }]} />
                          <Animated.View style={[styles.waveBar, { transform: [{ scaleY: wave2 }] }]} />
                          <Animated.View style={[styles.waveBar, { transform: [{ scaleY: wave3 }] }]} />
                        </View>
                      ) : (
                        <Ionicons name="mic" size={16} color={theme.primary} />
                      )}
                    </Pressable>
                  </Animated.View>
                </View>
              </View>
              {/* Quick Template Chips */}
              <View style={styles.templateSectionHeader}>
                <Text style={[styles.templateHeaderTitle, { color: theme.primary }]}>⚡ Template Penjelasan Cepat</Text>
                <Pressable
                  onPress={() => {
                    reopenFormAfterTemplateRef.current = true;
                    setModalVisible(false);
                    setTemplateModalVisible(true);
                  }}
                  hitSlop={6}
                  style={styles.templateManageBtn}
                >
                  <Ionicons name="settings-outline" size={13} color={theme.primary} />
                  <Text style={[styles.templateManageText, { color: theme.primary }]}>Kelola / Tambah</Text>
                </Pressable>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.templateChipScroll}>
                {quickTemplates.map((tpl, idx) => (
                  <Pressable
                    key={idx}
                    style={[styles.templateChip, { backgroundColor: isDark ? '#1E293B' : '#F0F4FF', borderColor: isDark ? '#334155' : '#D0E0FF' }]}
                    onPress={() => {
                      setFormDesc((prev) => (prev ? `${prev}\n${tpl}` : tpl));
                    }}
                  >
                    <Text style={[styles.templateChipText, { color: isDark ? '#93C5FD' : '#1565C0' }]} numberOfLines={1}>
                      {tpl}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>

              <TextInput
                style={[styles.input, styles.inputMultiline, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                multiline
                value={formDesc}
                onChangeText={setFormDesc}
                placeholder="Tuliskan atau gunakan rekam suara / template di atas..."
                placeholderTextColor={theme.textMuted}
              />
              {!formDesc.trim() && <HelperText type="error">Penjelasan wajib diisi</HelperText>}

              <Button mode="contained" onPress={handleSubmit} style={[styles.saveButton, { backgroundColor: theme.primary }]} disabled={!formDesc.trim()}>
                {editingItem ? 'Simpan Perubahan' : 'Simpan Kegiatan'}
              </Button>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Kelola Custom Template */}
      <Modal
        visible={templateModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setTemplateModalVisible(false);
          if (reopenFormAfterTemplateRef.current) {
            reopenFormAfterTemplateRef.current = false;
            setModalVisible(true);
          }
        }}
      >
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              setTemplateModalVisible(false);
              if (reopenFormAfterTemplateRef.current) {
                reopenFormAfterTemplateRef.current = false;
                setModalVisible(true);
              }
            }}
          />
          <View style={[styles.stagingModalCard, { backgroundColor: theme.card }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="sparkles" size={20} color={theme.primary} />
                <Text style={[styles.modalTitle, { color: theme.text }]}>Kelola Template Penjelasan</Text>
              </View>
              <Pressable
                onPress={() => {
                  setTemplateModalVisible(false);
                  if (reopenFormAfterTemplateRef.current) {
                    reopenFormAfterTemplateRef.current = false;
                    setModalVisible(true);
                  }
                }}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </Pressable>
            </View>

            <Text style={[styles.stagingSubtitle, { color: theme.textSecondary }]}>
              Buat kalimat penjelasan yang sering Anda gunakan agar tidak perlu mengetik berulang kali.
            </Text>

            <View style={styles.addTemplateRow}>
              <TextInput
                style={[styles.input, { flex: 1, backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                value={newTemplateText}
                onChangeText={setNewTemplateText}
                placeholder="Tulis kalimat template baru..."
                placeholderTextColor={theme.textMuted}
              />
              <Button
                mode="contained"
                onPress={addCustomTemplate}
                disabled={!newTemplateText.trim()}
                style={{ borderRadius: 10, backgroundColor: theme.primary }}
              >
                Tambah
              </Button>
            </View>

            <ScrollView style={{ maxHeight: 280, marginTop: 10 }} showsVerticalScrollIndicator={false}>
              {quickTemplates.map((item, idx) => (
                <View key={idx} style={[styles.templateListItem, { backgroundColor: isDark ? '#0F172A' : '#F8FAFC', borderColor: theme.border }]}>
                  <Text style={[styles.templateListText, { color: theme.text }]}>{item}</Text>
                  <Pressable onPress={() => deleteCustomTemplate(idx)} hitSlop={6}>
                    <Ionicons name="trash-outline" size={18} color="#E53935" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={selectedItem !== null} transparent animationType="fade" onRequestClose={() => setSelectedItem(null)}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectedItem(null)} />
          <View style={[styles.detailCard, { backgroundColor: theme.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>{selectedItem?.title}</Text>
              <Pressable onPress={() => setSelectedItem(null)} hitSlop={8}>
                <Ionicons name="close" size={22} color={theme.textMuted} />
              </Pressable>
            </View>
            {selectedItem && 'sender' in selectedItem && selectedItem.sender ? (
              <View style={[styles.senderRow, { backgroundColor: isDark ? '#1E293B' : '#E8F0FF' }]}>
                <Ionicons name="paper-plane" size={13} color={theme.primary} />
                <Text style={[styles.senderText, { color: theme.primary }]}>Dikirim oleh: {selectedItem.sender}</Text>
              </View>
            ) : null}
            <ScrollView showsVerticalScrollIndicator={false}>
              {selectedItem?.image ? (
                <>
                  <Image
                    source={{ uri: selectedItem.image }}
                    style={[styles.detailImage, { backgroundColor: isDark ? '#0F172A' : '#F1F5F9' }]}
                    resizeMode="contain"
                  />
                  <Button
                    mode="outlined"
                    icon="download"
                    onPress={async () => {
                      const uri = selectedItem.image;
                      if (!uri) return;
                      const ok = await downloadReportImage(uri);
                      showAlert(ok ? 'Foto disimpan' : 'Gagal menyimpan', ok
                        ? Platform.OS === 'web'
                          ? 'Unduhan foto dimulai.'
                          : 'Foto tersimpan di galeri perangkat.'
                        : 'Pastikan izin penyimpanan diizinkan, lalu coba lagi.');
                    }}
                    style={[styles.downloadButton, { borderColor: theme.primary }]}
                    textColor={theme.primary}
                  >
                    Simpan Foto
                  </Button>
                </>
              ) : null}
              <Text style={[styles.detailDesc, { color: theme.text }]}>{selectedItem?.desc ?? 'Tidak ada deskripsi.'}</Text>
              <Text style={[styles.detailDate, { color: theme.textMuted }]}>{selectedItem?.date} - Dari: {selectedItem?.from}</Text>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F6FC' },
  pageContainer: { flex: 1, width: '100%', alignSelf: 'center' },
  headerBar: {
    flexDirection: 'row', alignItems: 'center', padding: 16,
    backgroundColor: '#fff', borderBottomWidth: 0, elevation: 2,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold', color: '#2E6FFF', marginLeft: 10 },
  syncStatus: { marginLeft: 'auto', padding: 2 },
  backButton: { marginRight: 6 },
  chipContainer: {
    flexDirection: 'row', flexWrap: 'wrap', padding: 12, gap: 8, alignItems: 'center',
  },
  chip: { backgroundColor: '#fff', borderColor: '#2E6FFF', borderWidth: 1, borderRadius: 999 },
  chipSelected: { backgroundColor: '#2E6FFF' },
  chipText: { color: '#2E6FFF' },
  chipTextSelected: { color: '#fff' },
  monthPill: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthPillText: { fontSize: 12, fontWeight: '600' },
  draftBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 10,
    gap: 10,
  },
  collectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#2E6FFF',
    paddingVertical: 8,
    borderRadius: 10,
  },
  collectBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 13 },
  draftBasketBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E8F0FF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2E6FFF',
  },
  draftBasketText: { color: '#1565C0', fontWeight: 'bold', fontSize: 13 },
  badge: {
    backgroundColor: '#E53935',
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  stagingModalCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 18,
    maxHeight: '85%',
    maxWidth: 500,
    width: '100%',
    alignSelf: 'center',
  },
  stagingSubtitle: { fontSize: 12, color: '#666', marginBottom: 12, lineHeight: 18 },
  addMoreDraftBtn: { borderRadius: 10, borderColor: '#2E6FFF', marginBottom: 14 },
  emptyDraftContainer: { alignItems: 'center', justifyContent: 'center', paddingVertical: 40, gap: 10 },
  emptyDraftText: { color: '#888', fontSize: 13 },
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 10, width: '100%' },
  emptyStateTitle: { fontSize: 16, fontWeight: '700' },
  emptyStateDesc: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
  draftGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingBottom: 20,
  },
  draftCard: {
    width: '31%',
    backgroundColor: '#F5F7FA',
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    paddingBottom: 6,
  },
  draftThumb: { width: '100%', height: 90 },
  draftDateBadge: {
    position: 'absolute',
    bottom: 30,
    left: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  draftDateText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '600',
  },
  deleteDraftBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: '#fff',
    borderRadius: 12,
  },
  useDraftBtn: {
    marginTop: 6,
    borderRadius: 6,
    backgroundColor: '#2E6FFF',
    width: '90%',
  },
  countText: { paddingHorizontal: 16, marginBottom: 8, color: '#666', fontSize: 13 },
  card: { marginBottom: 8, backgroundColor: '#fff', borderRadius: 10, elevation: 1 },
  cardContent: { paddingVertical: 10, paddingHorizontal: 12 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 13, fontWeight: '600', color: '#333', flex: 1, marginRight: 6 },
  cardImage: { width: '100%', height: 90, borderRadius: 8, marginTop: 8 },
  cardDesc: { fontSize: 12, color: '#555', marginTop: 8, lineHeight: 18 },
  priorityBadge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  priorityText: { color: '#fff', fontSize: 9, fontWeight: 'bold' },
  deleteButton: { marginLeft: 8, padding: 2 },
  cardFrom: { fontSize: 12, color: '#888', marginTop: 6 },
  cardDate: { fontSize: 10, color: '#aaa', marginTop: 4 },
  gridRow: { gap: 10, marginBottom: 10 },
  gridCell: { flex: 1, minWidth: 100, maxWidth: '33.33%' },
  cellCard: {
    backgroundColor: '#fff', borderRadius: 16, elevation: 1,
    shadowColor: '#0F172A', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05, shadowRadius: 6,
  },
  cellContent: { alignItems: 'center', paddingVertical: 9, paddingHorizontal: 6 },
  thumb: { width: '100%', height: 92, borderRadius: 10 },
  thumbPlaceholder: { backgroundColor: '#E3F2FD', alignItems: 'center', justifyContent: 'center' },
  cellTitle: { fontSize: 12, fontWeight: '600', color: '#333', marginTop: 6, textAlign: 'center', width: '100%' },
  dot: { width: 9, height: 9, borderRadius: 4.5, marginTop: 5 },
  cellDate: { fontSize: 9, color: '#999', marginTop: 2, textAlign: 'center', width: '100%' },
  cellDelete: { position: 'absolute', top: 3, right: 3, zIndex: 1 },
  cellDeleteRemote: { top: undefined, bottom: 3 },
  cellSender: {
    position: 'absolute', top: 3, right: 3, zIndex: 1,
    backgroundColor: '#E8F0FF', borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1,
    color: '#1565C0', fontSize: 8, fontWeight: '700', overflow: 'hidden', maxWidth: '80%',
  },
  cellEdit: {
    position: 'absolute', bottom: 3, right: 3, zIndex: 1,
    backgroundColor: '#E8F0FF', borderRadius: 9, padding: 3,
  },
  emptyText: { textAlign: 'center', color: '#999', marginTop: 40, fontSize: 14 },
  fab: {
    position: 'absolute', right: 20, bottom: 24,
    backgroundColor: '#2E6FFF', borderRadius: 16,
    shadowColor: '#1E4FD8', shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35, shadowRadius: 10, elevation: 8,
  },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 20 },
  modalCard: {
    backgroundColor: '#fff', borderRadius: 20, padding: 18,
    maxHeight: '85%', maxWidth: 540, width: '100%', alignSelf: 'center',
  },
  modalHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 17, fontWeight: 'bold', color: '#2E6FFF' },
  label: { fontSize: 13, fontWeight: '600', color: '#333', marginTop: 12, marginBottom: 6 },
  labelVoiceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 6,
  },
  labelNoMargin: { fontSize: 13, fontWeight: '600', color: '#333' },
  voiceButtonsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  voiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E8F0FF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2E6FFF',
  },
  voiceBtnActive: {
    backgroundColor: '#D32F2F',
    borderColor: '#D32F2F',
  },
  pttBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#E8F0FF',
    borderWidth: 1,
    borderColor: '#2E6FFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pttBtnActive: {
    backgroundColor: '#D32F2F',
    borderColor: '#D32F2F',
  },
  voiceBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#2E6FFF',
  },
  voiceBtnTextActive: {
    color: '#fff',
  },
  waveContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginRight: 2,
  },
  waveBar: {
    width: 3,
    height: 14,
    backgroundColor: '#fff',
    borderRadius: 2,
  },
  templateSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 6,
  },
  templateHeaderTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1565C0',
  },
  templateManageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  templateManageText: {
    fontSize: 11,
    color: '#2E6FFF',
    fontWeight: '600',
  },
  templateChipScroll: {
    marginBottom: 10,
  },
  templateChip: {
    backgroundColor: '#F0F4FF',
    borderWidth: 1,
    borderColor: '#D0E0FF',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
    maxWidth: 240,
  },
  templateChipText: {
    fontSize: 12,
    color: '#1565C0',
  },
  addTemplateRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  templateListItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  templateListText: {
    fontSize: 12,
    color: '#333',
    flex: 1,
    marginRight: 8,
  },
  input: {
    borderWidth: 1, borderColor: '#ddd', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#333',
  },
  inputMultiline: { minHeight: 100, textAlignVertical: 'top' },
  imagePicker: {
    borderWidth: 1, borderColor: '#ddd', borderRadius: 10,
    height: 160, overflow: 'hidden',
  },
  imagePickerPlaceholder: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  imagePickerText: { color: '#2E6FFF', fontSize: 13 },
  pickedImage: { width: '100%', height: '100%' },
  saveButton: { marginTop: 18, borderRadius: 10, backgroundColor: '#2E6FFF' },
  detailCard: {
    backgroundColor: '#fff', borderRadius: 16, padding: 18,
    maxWidth: 520, width: '100%', maxHeight: '85%', alignSelf: 'center',
  },
  detailImage: { width: '100%', height: 260, borderRadius: 12 },
  downloadButton: { marginTop: 10, borderRadius: 10, borderColor: '#2E6FFF' },
  senderRow: {
    alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#E8F0FF', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4,
    marginBottom: 10,
  },
  senderText: { color: '#1565C0', fontSize: 11, fontWeight: '600' },
  detailDesc: { fontSize: 14, color: '#333', marginTop: 12, lineHeight: 20 },
  detailDate: { fontSize: 12, color: '#888', marginTop: 10 },
});
