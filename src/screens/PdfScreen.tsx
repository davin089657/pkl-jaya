import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import { Text, Card, Button } from 'react-native-paper';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Print from 'expo-print';
import { File as FsFile, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import { isOwnerUser } from '../lib/auth';
import { fetchRemote, getServerUrl } from '../lib/sync';
import { showAlert } from '../lib/alert';

const STORAGE_KEY = 'kegiatan_harian_custom';
const REMOVED_KEY = 'kegiatan_harian_removed';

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

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

interface Item {
  id: number;
  title: string;
  from: string;
  date: string;
  priority: string;
  desc?: string;
  image?: string | null;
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

const toInlineSrc = async (src?: string | null): Promise<string | undefined> => {
  if (!src) return undefined;
  if (src.startsWith('data:')) return src;
  if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('/uploads/')) {
    const resolved = src.startsWith('/uploads/')
      ? `${(await getServerUrl()).replace(/\/+$/, '')}${src}`
      : src;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(resolved, { signal: ctrl.signal });
      if (!res.ok) return resolved;
      const blob = await res.blob();
      return await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : resolved);
        reader.onerror = () => resolve(resolved);
        reader.readAsDataURL(blob);
      });
    } catch {
      return resolved;
    } finally {
      clearTimeout(timer);
    }
  }
  if (src.startsWith('file://')) {
    try {
      const b64 = await new FsFile(src).base64();
      const mime = src.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      return `data:${mime};base64,${b64}`;
    } catch {
      return undefined;
    }
  }
  return undefined;
};

const buildHtml = async (items: Item[], monthLabel: string) => {
  const cards = [];
  for (const it of items) {
    const src = await toInlineSrc(it.image);
    cards.push(`
      <div class="card">
        ${src ? `<img src="${src}" alt="foto" />` : ''}
        <div class="card-body">
          <div class="date">${escapeHtml(it.date)}</div>
          <h3>${escapeHtml(it.title)}</h3>
          ${it.desc ? `<p>${escapeHtml(it.desc)}</p>` : ''}
        </div>
      </div>`);
  }
  return `
    <html>
      <head>
        <meta charset="utf-8" />
        <style>
          body { font-family: Arial, sans-serif; margin: 32px; color: #222; }
          h1 { color: #1565C0; font-size: 22px; margin: 0; }
          .sub { color: #666; font-size: 13px; margin: 4px 0 24px; }
          .card { border: 1px solid #ddd; border-radius: 10px; margin-bottom: 16px; overflow: hidden; page-break-inside: avoid; }
          img { width: 220px; max-height: 160px; object-fit: cover; margin: 10px; border-radius: 8px; display: block; }
          .card-body { padding: 0 14px 12px; }
          .date { color: #999; font-size: 11px; margin-top: 6px; }
          h3 { margin: 4px 0 6px; font-size: 15px; color: #222; }
          p { margin: 0 0 6px; font-size: 13px; line-height: 1.5; white-space: pre-wrap; }
        </style>
      </head>
      <body>
        <h1>Laporan Kegiatan Harian Magang</h1>
        <div class="sub">Periode: ${monthLabel} 2026 - Itenas</div>
        ${cards.join('')}
      </body>
    </html>`;
};

export default function PdfScreen() {
  const navigation = useNavigation();
  const { theme } = useThemeMode();
  const { horizontalPadding } = useResponsive();
  const [selectedMonth, setSelectedMonth] = useState<string | 'all'>('all');
  const [customItems, setCustomItems] = useState<Item[]>([]);
  const [removedIds, setRemovedIds] = useState<number[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingWord, setLoadingWord] = useState(false);

  const loadData = useCallback(async () => {
    let localItems: Item[] = [];
    let localRemoved: number[] = [];
    try {
      const [rawItems, rawRemoved] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEY),
        AsyncStorage.getItem(REMOVED_KEY),
      ]);
      if (rawItems) {
        const parsed = JSON.parse(rawItems);
        if (Array.isArray(parsed)) {
          let changed = false;
          localItems = parsed.map((i: Item) => {
            if (i.image && i.image.startsWith('blob:')) {
              changed = true;
              return { ...i, image: undefined };
            }
            return i;
          });
          if (changed) {
            AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(localItems)).catch(() => {});
          }
        }
      }
      if (rawRemoved) {
        const parsedRem = JSON.parse(rawRemoved);
        if (Array.isArray(parsedRem)) localRemoved = parsedRem;
      }
    } catch {}

    setCustomItems(localItems);
    setRemovedIds(localRemoved);

    // Gabungkan juga laporan dari server (penting jika perangkat baru login & cache lokal belum penuh)
    try {
      const remote = await fetchRemote();
      if (remote && Array.isArray(remote.reports)) {
        const deletedIds = new Set(remote.deletions.map((d) => String(d.id)));
        const byId = new Map<string, Item>();
        for (const it of localItems) {
          if (!deletedIds.has(String(it.id))) byId.set(String(it.id), it);
        }
        for (const r of remote.reports) {
          const sid = String(r.id);
          if (deletedIds.has(sid)) continue;
          const numId = isNaN(Number(r.id)) ? Date.now() : Number(r.id);
          byId.set(sid, {
            id: numId,
            title: r.title || 'Catatan kegiatan',
            from: r.from || 'Laporan Cloud',
            date: r.date,
            priority: r.priority || 'Sedang',
            desc: r.desc || '',
            image: r.image || undefined,
          });
        }
        const merged = Array.from(byId.values());
        setCustomItems(merged);
        const remoteSeedDel = [...deletedIds].map(Number).filter((n) => !isNaN(n) && n < 100000);
        if (remoteSeedDel.length > 0) {
          setRemovedIds(Array.from(new Set([...localRemoved, ...remoteSeedDel])));
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    isOwnerUser().then(setIsOwner);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const userItems = customItems.filter((i) => selectedMonth === 'all' || monthKeyOf(i.date) === selectedMonth);
  const seedItems = isOwner
    ? Object.values(SEED_DATA)
        .flat()
        .filter((i) => !removedIds.includes(i.id) && (selectedMonth === 'all' || monthKeyOf(i.date) === selectedMonth))
    : [];
  const data =
    userItems.length || seedItems.length
      ? [...userItems, ...seedItems].sort((a, b) => parseDateLabel(a.date) - parseDateLabel(b.date))
      : [];

  const monthLabel =
    selectedMonth === 'all'
      ? 'Semua Bulan'
      : MONTHS.find((m) => m.key === selectedMonth)?.label ?? '';

  const handleGenerate = async () => {
    if (data.length === 0 || loading) return;
    setLoading(true);
    try {
      const html = await buildHtml(data, monthLabel);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        document.body.appendChild(iframe);
        const win = iframe.contentWindow;
        const doc = win?.document;
        if (doc && win) {
          doc.open();
          doc.write(html);
          doc.close();
          const imgs = Array.from(doc.images || []);
          if (imgs.length > 0) {
            await Promise.race([
              Promise.all(
                imgs.map((img) =>
                  img.complete
                    ? Promise.resolve()
                    : new Promise<void>((res) => {
                        img.onload = () => res();
                        img.onerror = () => res();
                      })
                )
              ),
              new Promise((r) => setTimeout(r, 3000)),
            ]);
          } else {
            await new Promise((r) => setTimeout(r, 250));
          }
          let cleaned = false;
          const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            try {
              if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            } catch {}
          };
          win.addEventListener('afterprint', cleanup, { once: true });
          win.focus();
          win.print();
          setTimeout(cleanup, 15000);
        } else {
          await Print.printAsync({ html });
        }
      } else {
        await Print.printAsync({ html });
      }
    } catch (e) {
      console.warn('Gagal membuat PDF:', e);
      showAlert('Gagal', 'Terjadi kesalahan saat membuat dokumen PDF.');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateWord = async () => {
    if (data.length === 0) return;
    setLoadingWord(true);
    try {
      const html = await buildHtml(data, monthLabel);
      const cleanMonth = monthLabel.replace(/\s+/g, '_');
      const filename = `Laporan_Magang_${cleanMonth}.doc`;

      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showAlert('Sukses', `Dokumen Word "${filename}" berhasil diunduh.`);
        return;
      }

      const file = new FsFile(Paths.document, filename);
      file.write(html);

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/msword',
          dialogTitle: 'Simpan atau Bagikan Dokumen Word',
          UTI: 'com.microsoft.word.doc',
        });
      } else {
        showAlert('Informasi', 'Fitur berbagi file tidak tersedia di perangkat ini.');
      }
    } catch (e) {
      console.warn('Gagal membuat file Word:', e);
      showAlert('Gagal', 'Terjadi kesalahan saat memproses dokumen Word.');
    } finally {
      setLoadingWord(false);
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="document-text" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Buat PDF Laporan</Text>
      </View>

      <View style={[styles.pageContainer, { paddingHorizontal: horizontalPadding }]}>
        <Card style={[styles.contentCard, { backgroundColor: theme.card }]}>
          <Card.Content>
            <Text style={[styles.label, { color: theme.text }]}>Pilih bulan laporan</Text>
            <View style={styles.chipContainer}>
              {[{ key: 'all', label: 'Semua' }, ...MONTHS].map((m) => {
                const active = selectedMonth === m.key;
                return (
                  <Pressable
                    key={m.key}
                    onPress={() => setSelectedMonth(m.key)}
                    style={[
                      styles.monthPill,
                      {
                        backgroundColor: active ? theme.primary : theme.background,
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

            <Text style={[styles.countText, { color: theme.textSecondary }]}>
              {data.length} kegiatan akan digabung ke dokumen ({monthLabel} 2026)
            </Text>

            <Button
              mode="contained"
              loading={loading}
              disabled={data.length === 0 || loading || loadingWord}
              icon="file-pdf-box"
              onPress={handleGenerate}
              style={[styles.generateButton, { backgroundColor: theme.primary }]}
            >
              Buat PDF ({data.length} kegiatan)
            </Button>

            <Button
              mode="outlined"
              loading={loadingWord}
              disabled={data.length === 0 || loading || loadingWord}
              icon="file-word-box"
              onPress={handleGenerateWord}
              style={[styles.wordButton, { backgroundColor: theme.card, borderColor: theme.primary }]}
              labelStyle={[styles.wordButtonLabel, { color: theme.primary }]}
            >
              Ekspor ke Word ({data.length} kegiatan)
            </Button>
          </Card.Content>
        </Card>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  pageContainer: { width: '100%', maxWidth: 760, alignSelf: 'center', marginTop: 18 },
  contentCard: { borderRadius: 20, elevation: 2 },
  headerBar: {
    flexDirection: 'row', alignItems: 'center', padding: 16,
    borderBottomWidth: 1, elevation: 2,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold', marginLeft: 10 },
  backButton: { marginRight: 6 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 10 },
  chipContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 14 },
  monthPill: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthPillText: { fontSize: 12, fontWeight: '600' },
  countText: { marginBottom: 12, fontSize: 13 },
  generateButton: {
    marginTop: 6,
    marginBottom: 8,
    borderRadius: 14,
    shadowColor: '#1E4FD8',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
  },
  wordButton: {
    marginVertical: 6,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  wordButtonLabel: {
    fontWeight: 'bold',
  },
});