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

const ALL_DATA: Record<string, { id: number; title: string; approvedBy: string; date: string; status: string }[]> = {
  '7': [
    { id: 1, title: 'Kegiatan Harian Minggu I Juli', approvedBy: 'Kepala Bagian Umum', date: '02 Jul 2026', status: 'Disetujui' },
    { id: 2, title: 'Dokumentasi & Monitoring Kegiatan', approvedBy: 'Kepala Kepegawaian', date: '06 Jul 2026', status: 'Disetujui' },
    { id: 3, title: 'Kegiatan Harian Minggu II Juli', approvedBy: 'Kepala Bagian Umum', date: '10 Jul 2026', status: 'Disetujui' },
    { id: 4, title: 'Usulan Jadwal Kerja Pekan III', approvedBy: 'Wakil Kepala Bagian', date: '16 Jul 2026', status: 'Disetujui' },
    { id: 5, title: 'Kegiatan Harian Minggu III Juli', approvedBy: 'Kepala Bagian Umum', date: '21 Jul 2026', status: 'Disetujui' },
    { id: 6, title: 'Rekap Kehadiran Dua Minggu', approvedBy: 'Kepala SDM', date: '24 Jul 2026', status: 'Disetujui' },
  ],
  '8': [
    { id: 7, title: 'Laporan Bulanan Bulan Juli', approvedBy: 'Kepala Bagian Umum', date: '01 Ags 2026', status: 'Disetujui' },
    { id: 8, title: 'Kegiatan Harian Minggu I Agustus', approvedBy: 'Kepala Bagian Umum', date: '07 Ags 2026', status: 'Disetujui' },
    { id: 9, title: 'Rekap Kegiatan Dokumentasi', approvedBy: 'Kepala Litbang', date: '14 Ags 2026', status: 'Disetujui' },
    { id: 10, title: 'Kegiatan Harian Minggu II Agustus', approvedBy: 'Kepala Bagian Umum', date: '21 Ags 2026', status: 'Disetujui' },
    { id: 11, title: 'Draft Laporan Akhir Magang', approvedBy: 'Kepala Bagian Umum', date: '28 Ags 2026', status: 'Disetujui' },
  ],
  '9': [
    { id: 12, title: 'Laporan Bulanan Agustus', approvedBy: 'Kepala Bagian Umum', date: '01 Sep 2026', status: 'Disetujui' },
    { id: 13, title: 'Kegiatan Harian Minggu I September', approvedBy: 'Kepala Bagian Umum', date: '05 Sep 2026', status: 'Disetujui' },
    { id: 14, title: 'Kegiatan Harian Minggu II September', approvedBy: 'Kepala Bagian Umum', date: '19 Sep 2026', status: 'Disetujui' },
    { id: 15, title: 'Rekap Dokumentasi September', approvedBy: 'Kepala Litbang', date: '26 Sep 2026', status: 'Disetujui' },
  ],
  '10': [
    { id: 16, title: 'Laporan Bulanan September', approvedBy: 'Kepala Bagian Umum', date: '02 Okt 2026', status: 'Disetujui' },
    { id: 17, title: 'Kegiatan Harian Minggu I Oktober', approvedBy: 'Kepala Bagian Umum', date: '10 Okt 2026', status: 'Disetujui' },
    { id: 18, title: 'Kegiatan Harian Minggu II Oktober', approvedBy: 'Kepala Bagian Umum', date: '24 Okt 2026', status: 'Disetujui' },
    { id: 19, title: 'Evaluasi Kinerja Bulan Oktober', approvedBy: 'Kepala SDM', date: '31 Okt 2026', status: 'Disetujui' },
  ],
  '11': [
    { id: 20, title: 'Laporan Bulanan Oktober', approvedBy: 'Kepala Bagian Umum', date: '01 Nov 2026', status: 'Disetujui' },
    { id: 21, title: 'Kegiatan Harian Minggu I November', approvedBy: 'Kepala Bagian Umum', date: '07 Nov 2026', status: 'Disetujui' },
    { id: 22, title: 'Kegiatan Harian Minggu II November', approvedBy: 'Kepala Bagian Umum', date: '21 Nov 2026', status: 'Disetujui' },
    { id: 23, title: 'Usulan Kegiatan Akhir Tahun', approvedBy: 'Wakil Kepala Bagian', date: '28 Nov 2026', status: 'Disetujui' },
  ],
  '12': [
    { id: 24, title: 'Laporan Bulanan November', approvedBy: 'Kepala Bagian Umum', date: '01 Des 2026', status: 'Disetujui' },
    { id: 25, title: 'Kegiatan Harian Minggu I Desember', approvedBy: 'Kepala Bagian Umum', date: '12 Des 2026', status: 'Disetujui' },
    { id: 26, title: 'Laporan Akhir Magang', approvedBy: 'Kepala Bagian Umum', date: '20 Des 2026', status: 'Disetujui' },
    { id: 27, title: 'Arsip dan Dokumentasi Akhir', approvedBy: 'Kepala Litbang', date: '28 Des 2026', status: 'Disetujui' },
  ],
};

export default function SuratApprovedScreen() {
  const navigation = useNavigation();
  const { theme } = useThemeMode();
  const { horizontalPadding, contentMaxWidth } = useResponsive();
  const [selectedMonth, setSelectedMonth] = useState('12');
  const data = ALL_DATA[selectedMonth] || [];

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="checkmark-circle" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Persetujuan</Text>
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
          {data.length} surat disetujui bulan {MONTHS.find(m => m.key === selectedMonth)?.label}
        </Text>

        <FlatList
          data={data}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 20 }}
          renderItem={({ item }) => (
            <Card style={[styles.card, { backgroundColor: theme.card }]}>
              <Card.Content>
                <View style={styles.cardHeader}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text>
                  <View style={styles.badgeApproved}>
                    <Ionicons name="checkmark" size={12} color="#fff" />
                    <Text style={styles.badgeText}>{item.status}</Text>
                  </View>
                </View>
                <Text style={[styles.cardFrom, { color: theme.textSecondary }]}>Disetujui oleh: {item.approvedBy}</Text>
                <Text style={[styles.cardDate, { color: theme.textMuted }]}>{item.date}</Text>
              </Card.Content>
            </Card>
          )}
          ListEmptyComponent={<Text style={[styles.emptyText, { color: theme.textMuted }]}>Tidak ada surat approved</Text>}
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
  chipContainer: { flexDirection: 'row', flexWrap: 'wrap', padding: 12, gap: 8 },
  chip: { backgroundColor: '#fff', borderColor: '#2E6FFF', borderWidth: 1, borderRadius: 999 },
  chipSelected: { backgroundColor: '#2E6FFF' },
  chipText: { color: '#2E6FFF' },
  chipTextSelected: { color: '#fff' },
  countText: { paddingHorizontal: 16, marginBottom: 8, color: '#666', fontSize: 13 },
  card: { marginBottom: 10, backgroundColor: '#fff', borderRadius: 16, elevation: 1 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  cardTitle: { fontSize: 14, fontWeight: 'bold', color: '#333', flex: 1, marginRight: 8 },
  badgeApproved: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#43A047', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, gap: 4,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  cardFrom: { fontSize: 12, color: '#888', marginTop: 6 },
  cardDate: { fontSize: 11, color: '#aaa', marginTop: 2 },
  emptyText: { textAlign: 'center', color: '#999', marginTop: 40, fontSize: 14 },
});
