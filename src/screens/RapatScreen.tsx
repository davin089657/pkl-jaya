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

const ALL_DATA: Record<string, { id: number; title: string; desc: string; time: string; location: string; date: string; status: string }[]> = {
  '7': [
    { id: 1, title: 'Orientasi Peserta Magang', desc: 'Perkenalan dan pembagian tugas divisi', time: '08.00 WIB', location: 'Ruang Administrasi', date: '01 Jul 2026', status: 'Selesai' },
    { id: 2, title: 'Bimbingan Bulanan I', desc: 'Konsultasi laporan dan aturan kerja', time: '10.00 WIB', location: 'Ruang Pembimbing', date: '15 Jul 2026', status: 'Selesai' },
    { id: 3, title: 'Koordinasi Pembagian Tugas', desc: 'Rapat mingguan pembagian pekerjaan', time: '09.00 WIB', location: 'Ruang Meeting', date: '22 Jul 2026', status: 'Selesai' },
    { id: 4, title: 'Evaluasi Kinerja Juli', desc: 'Penilaian progres dan kendala magang', time: '14.00 WIB', location: 'Ruang Rapat', date: '29 Jul 2026', status: 'Terjadwal' },
  ],
  '8': [
    { id: 5, title: 'Bimbingan Bulanan II', desc: 'Review laporan bulanan dan catatan', time: '10.00 WIB', location: 'Ruang Pembimbing', date: '05 Ags 2026', status: 'Selesai' },
    { id: 6, title: 'Kunjungan Lapangan', desc: 'Pendataan observasi di lapangan', time: '08.30 WIB', location: 'Lokasi Mitra', date: '12 Ags 2026', status: 'Selesai' },
    { id: 7, title: 'Presentasi Hasil Magang', desc: 'Pengarahan persiapan laporan akhir', time: '09.00 WIB', location: 'Aula', date: '19 Ags 2026', status: 'Terjadwal' },
    { id: 8, title: 'Penarikan dan Penutupan', desc: 'Sertifikasi dan penutupan program', time: '10.00 WIB', location: 'Aula Utama', date: '26 Ags 2026', status: 'Terjadwal' },
  ],
  '9': [
    { id: 9, title: 'Bimbingan Bulanan III', desc: 'Konsultasi laporan dan progres', time: '10.00 WIB', location: 'Ruang Pembimbing', date: '09 Sep 2026', status: 'Selesai' },
    { id: 10, title: 'Koordinasi Kegiatan September', desc: 'Rapat mingguan pembagian tugas', time: '09.00 WIB', location: 'Ruang Meeting', date: '16 Sep 2026', status: 'Selesai' },
    { id: 11, title: 'Workshop Administrasi', desc: 'Pelatihan pengelolaan arsip', time: '13.00 WIB', location: 'Aula', date: '23 Sep 2026', status: 'Terjadwal' },
  ],
  '10': [
    { id: 12, title: 'Bimbingan Bulanan IV', desc: 'Review laporan dan kendala', time: '10.00 WIB', location: 'Ruang Pembimbing', date: '07 Okt 2026', status: 'Selesai' },
    { id: 13, title: 'Evaluasi Kinerja Bulanan', desc: 'Penilaian progres kinerja magang', time: '14.00 WIB', location: 'Ruang Rapat', date: '14 Okt 2026', status: 'Selesai' },
    { id: 14, title: 'Koordinasi Kegiatan Oktober', desc: 'Persiapan program akhir tahun', time: '09.00 WIB', location: 'Ruang Meeting', date: '28 Okt 2026', status: 'Terjadwal' },
  ],
  '11': [
    { id: 15, title: 'Bimbingan Bulanan V', desc: 'Konsultasi progres laporan', time: '10.00 WIB', location: 'Ruang Pembimbing', date: '04 Nov 2026', status: 'Selesai' },
    { id: 16, title: 'Sosialisasi Program', desc: 'Penyampaian materi sosialisasi', time: '09.00 WIB', location: 'Aula', date: '11 Nov 2026', status: 'Selesai' },
    { id: 17, title: 'Penilaian Sepertigaan', desc: 'Evaluasi tengah periode magang', time: '14.00 WIB', location: 'Ruang Rapat', date: '25 Nov 2026', status: 'Terjadwal' },
  ],
  '12': [
    { id: 18, title: 'Bimbingan Bulanan VI', desc: 'Finalisasi laporan akhir', time: '10.00 WIB', location: 'Ruang Pembimbing', date: '02 Des 2026', status: 'Selesai' },
    { id: 19, title: 'Presentasi Hasil Magang', desc: 'Pertahanan laporan akhir', time: '09.00 WIB', location: 'Aula', date: '16 Des 2026', status: 'Terjadwal' },
    { id: 20, title: 'Penutupan dan Pelepasan', desc: 'Acara penutupan program magang', time: '10.00 WIB', location: 'Aula Utama', date: '23 Des 2026', status: 'Terjadwal' },
  ],
};

export default function RapatScreen() {
  const navigation = useNavigation();
  const { theme, isDark } = useThemeMode();
  const { horizontalPadding, contentMaxWidth } = useResponsive();
  const [selectedMonth, setSelectedMonth] = useState('12');
  const data = ALL_DATA[selectedMonth] || [];

  const getStatusColor = (s: string) => {
    if (s === 'Selesai') return '#43A047';
    return '#1565C0';
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="calendar" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Jadwal</Text>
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
          {data.length} rapat bulan {MONTHS.find(m => m.key === selectedMonth)?.label}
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
                    <Ionicons name="calendar" size={18} color={theme.primary} />
                  </View>
                  <View style={styles.cardInfo}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text>
                    <Text style={[styles.cardDesc, { color: theme.textSecondary }]}>{item.desc}</Text>
                    <View style={styles.cardTags}>
                      <View style={styles.tag}>
                        <Ionicons name="time" size={12} color={theme.textSecondary} />
                        <Text style={[styles.tagText, { color: theme.textSecondary }]}>{item.time}</Text>
                      </View>
                      <View style={styles.tag}>
                        <Ionicons name="location" size={12} color={theme.textSecondary} />
                        <Text style={[styles.tagText, { color: theme.textSecondary }]}>{item.location}</Text>
                      </View>
                    </View>
                    <Text style={[styles.cardDate, { color: theme.textMuted }]}>{item.date}</Text>
                  </View>
                  <View style={[styles.statusBadge, { backgroundColor: getStatusColor(item.status) }]}>
                    <Text style={styles.statusText}>{item.status}</Text>
                  </View>
                </View>
              </Card.Content>
            </Card>
          )}
          ListEmptyComponent={<Text style={[styles.emptyText, { color: theme.textMuted }]}>Tidak ada rapat</Text>}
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
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  cardIcon: {
    width: 40, height: 40, borderRadius: 10,
    backgroundColor: '#E3F2FD', alignItems: 'center', justifyContent: 'center',
    marginRight: 12,
  },
  cardInfo: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: 'bold', color: '#333' },
  cardDesc: { fontSize: 12, color: '#888', marginTop: 2 },
  cardTags: { flexDirection: 'row', gap: 12, marginTop: 8 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tagText: { fontSize: 11, color: '#666' },
  cardDate: { fontSize: 11, color: '#aaa', marginTop: 6 },
  statusBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  statusText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  emptyText: { textAlign: 'center', color: '#999', marginTop: 40, fontSize: 14 },
});
