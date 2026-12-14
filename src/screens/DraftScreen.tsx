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

const ALL_DATA: Record<string, { id: number; title: string; category: string; date: string; status: string }[]> = {
  '7': [
    { id: 1, title: 'Draft Laporan Minggu I', category: 'Laporan Mingguan', date: '02 Jul 2026', status: 'Draft' },
    { id: 2, title: 'Draft Laporan Harian Catatan', category: 'Laporan Harian', date: '09 Jul 2026', status: 'Draft' },
    { id: 3, title: 'Draft Catatan Kegiatan Lapangan', category: 'Catatan Harian', date: '16 Jul 2026', status: 'Draft' },
    { id: 4, title: 'Draft Evaluasi Bulan Juli', category: 'Evaluasi', date: '23 Jul 2026', status: 'Draft' },
  ],
  '8': [
    { id: 5, title: 'Draft Laporan Minggu I Agustus', category: 'Laporan Mingguan', date: '03 Ags 2026', status: 'Draft' },
    { id: 6, title: 'Draft Resume Dokumentasi', category: 'Catatan Harian', date: '10 Ags 2026', status: 'Draft' },
    { id: 7, title: 'Draft Laporan Minggu II Agustus', category: 'Laporan Mingguan', date: '17 Ags 2026', status: 'Draft' },
    { id: 8, title: 'Draft Laporan Akhir Magang', category: 'Laporan Akhir', date: '25 Ags 2026', status: 'Draft' },
  ],
  '9': [
    { id: 9, title: 'Draft Laporan Minggu I September', category: 'Laporan Mingguan', date: '01 Sep 2026', status: 'Draft' },
    { id: 10, title: 'Draft Rekap Kegiatan September', category: 'Laporan Bulanan', date: '12 Sep 2026', status: 'Draft' },
    { id: 11, title: 'Draft Resume Konsultasi', category: 'Catatan Harian', date: '19 Sep 2026', status: 'Draft' },
  ],
  '10': [
    { id: 12, title: 'Draft Laporan Minggu I Oktober', category: 'Laporan Mingguan', date: '03 Okt 2026', status: 'Draft' },
    { id: 13, title: 'Draft Laporan Bulanan September', category: 'Laporan Bulanan', date: '10 Okt 2026', status: 'Draft' },
    { id: 14, title: 'Draft Catatan Kegiatan Lapangan', category: 'Catatan Harian', date: '17 Okt 2026', status: 'Draft' },
  ],
  '11': [
    { id: 15, title: 'Draft Laporan Minggu I November', category: 'Laporan Mingguan', date: '07 Nov 2026', status: 'Draft' },
    { id: 16, title: 'Draft Evaluasi Bulanan', category: 'Evaluasi', date: '14 Nov 2026', status: 'Draft' },
    { id: 17, title: 'Draft Materi Sosialisasi', category: 'Dokumen Lain', date: '21 Nov 2026', status: 'Draft' },
  ],
  '12': [
    { id: 18, title: 'Draft Laporan Bulanan November', category: 'Laporan Bulanan', date: '05 Des 2026', status: 'Draft' },
    { id: 19, title: 'Draft Laporan Akhir Magang', category: 'Laporan Akhir', date: '12 Des 2026', status: 'Draft' },
    { id: 20, title: 'Draft Presentasi Hasil Magang', category: 'Dokumen Lain', date: '19 Des 2026', status: 'Draft' },
  ],
};

export default function DraftScreen() {
  const navigation = useNavigation();
  const { theme, isDark } = useThemeMode();
  const { horizontalPadding, contentMaxWidth } = useResponsive();
  const [selectedMonth, setSelectedMonth] = useState('12');
  const data = ALL_DATA[selectedMonth] || [];

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color={theme.primary} />
        </Pressable>
        <Ionicons name="document-text" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>Draft</Text>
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
          {data.length} draft bulan {MONTHS.find(m => m.key === selectedMonth)?.label}
        </Text>

        <FlatList
          data={data}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{ paddingHorizontal: horizontalPadding, paddingBottom: 20 }}
          renderItem={({ item }) => (
            <Card style={[styles.card, { backgroundColor: theme.card }]}>
              <Card.Content>
                <View style={styles.cardHeader}>
                  <View style={[styles.cardIcon, { backgroundColor: isDark ? '#1E293B' : '#FFF3E0' }]}>
                    <Ionicons name="document" size={18} color="#FB8C00" />
                  </View>
                  <View style={styles.cardInfo}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text>
                    <Text style={[styles.cardCategory, { color: theme.textSecondary }]}>{item.category}</Text>
                    <Text style={[styles.cardDate, { color: theme.textMuted }]}>{item.date}</Text>
                  </View>
                  <View style={styles.badgeDraft}>
                    <Text style={styles.badgeText}>{item.status}</Text>
                  </View>
                </View>
              </Card.Content>
            </Card>
          )}
          ListEmptyComponent={<Text style={[styles.emptyText, { color: theme.textMuted }]}>Tidak ada draft</Text>}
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
  cardHeader: { flexDirection: 'row', alignItems: 'center' },
  cardIcon: {
    width: 40, height: 40, borderRadius: 10,
    backgroundColor: '#FFF3E0', alignItems: 'center', justifyContent: 'center',
    marginRight: 12,
  },
  cardInfo: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: 'bold', color: '#333' },
  cardCategory: { fontSize: 12, color: '#888', marginTop: 2 },
  cardDate: { fontSize: 11, color: '#aaa', marginTop: 2 },
  badgeDraft: {
    backgroundColor: '#FB8C00', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  emptyText: { textAlign: 'center', color: '#999', marginTop: 40, fontSize: 14 },
});
