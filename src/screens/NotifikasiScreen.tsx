import React, { useState, useEffect } from 'react';
import { View, FlatList, StyleSheet } from 'react-native';
import { Text, Card } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useThemeMode } from '../context/ThemeContext';
import { COLORS } from '../theme';
import { useResponsive } from '../lib/responsive';

const HISTORY_KEY = 'laporan_history';

interface HistoryItem {
  id: number;
  text: string;
  time: string;
}

export default function NotifikasiScreen() {
  const isFocused = useIsFocused();
  const { theme, isDark } = useThemeMode();
  const { horizontalPadding } = useResponsive();
  const [history, setHistory] = useState<HistoryItem[]>([]);

  useEffect(() => {
    if (isFocused) {
      AsyncStorage.getItem(HISTORY_KEY)
        .then((raw) => {
          if (raw) setHistory(JSON.parse(raw));
          else setHistory([]);
        })
        .catch(() => {});
    }
  }, [isFocused]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Ionicons name="time" size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text }]}>History</Text>
      </View>

      <View style={styles.pageContainer}>
        <FlatList
          data={[...history].reverse()}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{ padding: horizontalPadding, paddingBottom: 24 }}
        renderItem={({ item }) => {
          const isEdit = item.text.startsWith('Laporan diedit');
          const isAdd = item.text.startsWith('Laporan ditambahkan');
          const isDelete = item.text.startsWith('Laporan dihapus');
          return (
            <Card style={[styles.itemCard, { backgroundColor: theme.card }]}>
              <Card.Content style={styles.cardContent}>
                <View
                  style={[
                    styles.iconCircle,
                    {
                      backgroundColor: isDelete
                        ? (isDark ? '#451A1A' : '#FDE8E8')
                        : isEdit
                        ? (isDark ? '#452A15' : '#FFF4E5')
                        : (isDark ? '#143826' : '#E8F9F1'),
                    },
                  ]}
                >
                  <Ionicons
                    name={isDelete ? 'trash' : isEdit ? 'create' : 'add-circle'}
                    size={20}
                    color={isDelete ? theme.danger : isEdit ? theme.warning : theme.success}
                  />
                </View>
                <View style={styles.info}>
                  <Text style={[styles.title, { color: theme.text }]}>{item.text}</Text>
                  <Text style={[styles.time, { color: theme.textMuted }]}>{item.time}</Text>
                </View>
              </Card.Content>
            </Card>
          );
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="time-outline" size={40} color={theme.textMuted} />
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>Belum ada riwayat laporan</Text>
          </View>
        }
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  pageContainer: { flex: 1, width: '100%', maxWidth: 860, alignSelf: 'center' },
  headerBar: {
    flexDirection: 'row', alignItems: 'center', padding: 16,
    borderBottomWidth: 1, elevation: 2,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold', marginLeft: 10 },
  itemCard: {
    marginBottom: 10, borderRadius: 16, elevation: 1,
    shadowColor: '#0F172A', shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05, shadowRadius: 8,
  },
  cardContent: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  iconCircle: {
    width: 42, height: 42, borderRadius: 13,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  info: { flex: 1 },
  title: { fontSize: 13, fontWeight: '600' },
  time: { fontSize: 11, marginTop: 3 },
  empty: { alignItems: 'center', marginTop: 80, gap: 10 },
  emptyText: { fontSize: 14 },
});