import React, { useState } from 'react';
import { View, FlatList, StyleSheet, Pressable } from 'react-native';
import { Text, Card, Chip } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';

const MONTHS = [
  { key: '7', label: 'Juli' },
  { key: '8', label: 'Agustus' },
  { key: '9', label: 'September' },
  { key: '10', label: 'Oktober' },
  { key: '11', label: 'November' },
  { key: '12', label: 'Desember' },
];

const ALL_DATA: Record<string, { id: number; title: string; desc: string; deadline: string; status: string }[]> = {
  '7': [
    { id: 1, title: 'Rekap Surat Masuk Juli', desc: 'Pencatatan dan pengarsipan surat masuk', deadline: '31 Jul 2026', status: 'Selesai' },
    { id: 2, title: 'Rekap Kehadiran Harian', desc: 'Rekapitulasi kehadiran tim magang', deadline: '31 Jul 2026', status: 'Selesai' },
    { id: 3, title: 'Laporan Harian Individu', desc: 'Laporan progres kegiatan harian', deadline: '31 Jul 2026', status: 'Selesai' },
    { id: 4, title: 'Dokumentasi Kegiatan Juli', desc: 'Arsip foto dan catatan kegiatan', deadline: '27 Jul 2026', status: 'Dalam Proses' },
  ],
  '8': [
    { id: 5, title: 'Rekap Data Hasil Kunjungan', desc: 'Pengolahan data survey lapangan', deadline: '10 Ags 2026', status: 'Berlangsung' },
    { id: 6, title: 'Laporan Bulanan Juli 2026', desc: 'Finalisasi laporan bulan pertama', deadline: '14 Ags 2026', status: 'Berlangsung' },
    { id: 7, title: 'Dokumen Kearsipan Digital', desc: 'Pendigitalan berkas administrasi', deadline: '20 Ags 2026', status: 'Berlangsung' },
    { id: 8, title: 'Laporan Akhir Magang', desc: 'Penyusunan laporan keseluruhan periode', deadline: '31 Ags 2026', status: 'Berlangsung' },
    { id: 9, title: 'Penyerahan Laporan', desc: 'Serah terima laporan kepada pembimbing', deadline: '31 Ags 2026', status: 'Berlangsung' },
  ],
  '9': [
    { id: 10, title: 'Rekap Kegiatan September', desc: 'Rekapitulasi aktivitas bulanan', deadline: '30 Sep 2026', status: 'Selesai' },
    { id: 11, title: 'Laporan Bulanan Agustus', desc: 'Finalisasi laporan bulan Agustus', deadline: '05 Sep 2026', status: 'Selesai' },
    { id: 12, title: 'Pengarsipan Digital', desc: 'Digitalisasi dokumen lama', deadline: '28 Sep 2026', status: 'Dalam Proses' },
    { id: 13, title: 'Penyusunan Data Rekap', desc: 'Pengolahan data administrasi', deadline: '30 Sep 2026', status: 'Berlangsung' },
  ],
  '10': [
    { id: 14, title: 'Laporan Bulanan September', desc: 'Laporan kegiatan bulan September', deadline: '05 Okt 2026', status: 'Selesai' },
    { id: 15, title: 'Verifikasi Berkas Karyawan', desc: 'Cek kelengkapan berkas pegawai', deadline: '15 Okt 2026', status: 'Selesai' },
    { id: 16, title: 'Penyusunan Evaluasi Kinerja', desc: 'Dokumen evaluasi bulanan SDM', deadline: '31 Okt 2026', status: 'Dalam Proses' },
  ],
  '11': [
    { id: 17, title: 'Laporan Bulanan Oktober', desc: 'Laporan kegiatan bulan Oktober', deadline: '05 Nov 2026', status: 'Selesai' },
    { id: 18, title: 'Materi Sosialisasi', desc: 'Penyusunan bahan sosialisasi', deadline: '15 Nov 2026', status: 'Selesai' },
    { id: 19, title: 'Rekap Koordinasi Akhir Tahun', desc: 'Data koordinasi program akhir tahun', deadline: '30 Nov 2026', status: 'Dalam Proses' },
  ],
  '12': [
    { id: 20, title: 'Laporan Bulanan November', desc: 'Laporan kegiatan bulan November', deadline: '05 Des 2026', status: 'Selesai' },
    { id: 21, title: 'Laporan Akhir Magang', desc: 'Penyusunan laporan keseluruhan periode', deadline: '15 Des 2026', status: 'Berlangsung' },
    { id: 22, title: 'Presentasi Hasil Magang', desc: 'Persiapan paparam hasil', deadline: '18 Des 2026', status: 'Berlangsung' },
    { id: 23, title: 'Penyerahan Arsip Akhir', desc: 'Serah terima seluruh dokumen', deadline: '23 Des 2026', status: 'Berlangsung' },
  ],
};

export default function PekerjaanScreen() {
  const navigation = useNavigation();
  const { theme, isDark } = useThemeMode();
  const { horizontalPadding, contentMaxWidth } = useResponsive();
  const [selectedMonth, setSelectedMonth] = useState('12');
  const data = ALL_DATA[selectedMonth] || [];

  const getStatusColor = (s: string) => {
    if (s === 'Selesai') return '#43A047';
    if (s === 'Dalam Proses') return '#FB8C00';
    return '#1565C0';
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="briefcase" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Tugas</Text>
      </View>

      <View style={[styles.pageContainer, { maxWidth: contentMaxWidth }]}>
        <View style={[styles.chipContainer, { paddingHorizontal: horizontalPadding }]}>
          {MONTHS.map((m) => (
            <Chip
              key={m.key}
              selected={selectedMonth === m.key}
              onPress={() => setSelectedMonth(m.key)}
              style={[
                styles.chip,
                { backgroundColor: theme.card, borderColor: theme.primary },
                selectedMonth === m.key && { backgroundColor: theme.primary },
              ]}
              textStyle={selectedMonth === m.key ? styles.chipTextSelected : [styles.chipText, { color: theme.primary }]}
            >
              {m.label}
            </Chip>
          ))}
        </View>

        <Text style={[styles.countText, { color: theme.textSecondary, paddingHorizontal: horizontalPadding }]}>
          {data.length} pekerjaan bulan {MONTHS.find(m => m.key === selectedMonth)?.label}
        </Text>

        <FlatList
          data={data}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 20 }}
          renderItem={({ item }) => (
            <Card style={[styles.card, { backgroundColor: theme.card }]}>
              <Card.Content>
                <View style={styles.cardHeader}>
                  <View style={[styles.cardIcon, { backgroundColor: isDark ? '#1E293B' : '#E3F2FD' }]}>
                    <Ionicons name="document-text" size={20} color={theme.primary} />
                  </View>
                  <View style={styles.cardInfo}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text>
                    <Text style={[styles.cardDesc, { color: theme.textSecondary }]}>{item.desc}</Text>
                    <View style={styles.cardFooter}>
                      <Text style={[styles.cardDeadline, { color: theme.textMuted }]}>Deadline: {item.deadline}</Text>
                      <View style={[styles.statusBadge, { backgroundColor: getStatusColor(item.status) }]}>
                        <Text style={styles.statusText}>{item.status}</Text>
                      </View>
                    </View>
                  </View>
                </View>
              </Card.Content>
            </Card>
          )}
          ListEmptyComponent={<Text style={[styles.emptyText, { color: theme.textMuted }]}>Tidak ada pekerjaan</Text>}
        />
      </View>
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
  backButton: { marginRight: 6 },
  chipContainer: {
    flexDirection: 'row', flexWrap: 'wrap', padding: 12, gap: 8,
  },
  chip: { backgroundColor: '#fff', borderColor: '#2E6FFF', borderWidth: 1, borderRadius: 999 },
  chipSelected: { backgroundColor: '#2E6FFF' },
  chipText: { color: '#2E6FFF' },
  chipTextSelected: { color: '#fff' },
  countText: { paddingHorizontal: 16, marginBottom: 8, color: '#666', fontSize: 13 },
  card: { marginBottom: 10, backgroundColor: '#fff', borderRadius: 16, elevation: 1 },
  cardHeader: { flexDirection: 'row' },
  cardIcon: {
    width: 44, height: 44, borderRadius: 10,
    backgroundColor: '#E3F2FD', alignItems: 'center', justifyContent: 'center',
    marginRight: 12,
  },
  cardInfo: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: 'bold', color: '#333' },
  cardDesc: { fontSize: 12, color: '#888', marginTop: 2 },
  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  cardDeadline: { fontSize: 11, color: '#aaa' },
  statusBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  statusText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  emptyText: { textAlign: 'center', color: '#999', marginTop: 40, fontSize: 14 },
});
