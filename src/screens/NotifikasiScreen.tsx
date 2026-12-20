import React, { useState, useEffect, useCallback } from 'react';
import { View, FlatList, StyleSheet, Pressable } from 'react-native';
import { Text, Card } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import { getStoredUser } from '../lib/auth';
import {
  fetchAdminLateNotifications,
  fetchAdminSecurityAlerts,
  formatLateDuration,
  LateNotificationItem,
  markAdminNotificationsRead,
  markAdminSecurityAlertsRead,
  SecurityAlertItem,
} from '../lib/adminNotifications';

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
  const [isAdmin, setIsAdmin] = useState(false);
  const [lateItems, setLateItems] = useState<LateNotificationItem[]>([]);
  const [lateCutoff, setLateCutoff] = useState('08:00');
  const [unreadCount, setUnreadCount] = useState(0);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertItem[]>([]);
  const [securityUnread, setSecurityUnread] = useState(0);

  const loadData = useCallback(async (isActiveRef?: { current: boolean }) => {
    try {
      const [raw, user] = await Promise.all([
        AsyncStorage.getItem(HISTORY_KEY),
        getStoredUser(),
      ]);
      if (isActiveRef && !isActiveRef.current) return;
      let parsedHistory: HistoryItem[] = [];
      try {
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) parsedHistory = parsed;
      } catch {}
      setHistory(parsedHistory);
      const adminFlag = user?.role === 'admin';
      setIsAdmin(adminFlag);
      if (adminFlag) {
        const [res, sec] = await Promise.all([
          fetchAdminLateNotifications(),
          fetchAdminSecurityAlerts(),
        ]);
        if (isActiveRef && !isActiveRef.current) return;
        if (res) {
          setLateItems(res.notifications);
          setLateCutoff(res.cutoff);
          setUnreadCount(res.unreadCount);
        }
        if (sec) {
          setSecurityAlerts(sec.alerts);
          setSecurityUnread(sec.unreadCount);
        }
      } else {
        setLateItems([]);
        setUnreadCount(0);
        setSecurityAlerts([]);
        setSecurityUnread(0);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!isFocused) return;
    const activeRef = { current: true };
    loadData(activeRef);
    return () => {
      activeRef.current = false;
    };
  }, [isFocused, loadData]);

  const handleMarkRead = async (id: string) => {
    const updated = await markAdminNotificationsRead({ id });
    if (updated) {
      setLateItems(updated.notifications);
      setUnreadCount(updated.unreadCount);
    }
  };

  const handleMarkSecurityRead = async (id: string) => {
    const updated = await markAdminSecurityAlertsRead({ id });
    if (updated) {
      setSecurityAlerts(updated.alerts);
      setSecurityUnread(updated.unreadCount);
    }
  };

  const handleMarkAllRead = async () => {
    const [updatedLate, updatedSec] = await Promise.all([
      unreadCount > 0 ? markAdminNotificationsRead({ all: true }) : Promise.resolve(null),
      securityUnread > 0 ? markAdminSecurityAlertsRead({ all: true }) : Promise.resolve(null),
    ]);
    if (updatedLate) {
      setLateItems(updatedLate.notifications);
      setUnreadCount(updatedLate.unreadCount);
    }
    if (updatedSec) {
      setSecurityAlerts(updatedSec.alerts);
      setSecurityUnread(updatedSec.unreadCount);
    }
  };

  const totalUnread = unreadCount + securityUnread;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Ionicons name={isAdmin ? 'notifications' : 'time'} size={22} color={theme.primary} />
        <Text style={[styles.headerTitle, { color: theme.text, flex: 1 }]}>
          {isAdmin ? 'Notifikasi & History' : 'History'}
        </Text>
        {isAdmin && totalUnread > 0 && (
          <Pressable onPress={handleMarkAllRead} style={[styles.markAllPill, { borderColor: theme.border }]}>
            <Ionicons name="checkmark-done" size={14} color={theme.primary} />
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primary }}>Tandai Dibaca</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.pageContainer}>
        <FlatList
          data={[...history].reverse()}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{ padding: horizontalPadding, paddingBottom: 24 }}
          ListHeaderComponent={
            isAdmin ? (
              <View style={{ marginBottom: 14 }}>
                <View style={styles.sectionHead}>
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>
                    Siswa Telat Masuk (&gt; {lateCutoff} WIB)
                  </Text>
                  {unreadCount > 0 && (
                    <View style={styles.unreadBadge}>
                      <Text style={styles.unreadBadgeText}>{unreadCount} baru</Text>
                    </View>
                  )}
                </View>
                {lateItems.length === 0 ? (
                  <Card style={[styles.itemCard, { backgroundColor: theme.card }]}>
                    <Card.Content style={styles.cardContent}>
                      <View style={[styles.iconCircle, { backgroundColor: isDark ? '#143826' : '#E8F9F1' }]}>
                        <Ionicons name="checkmark-circle" size={20} color={theme.success} />
                      </View>
                      <View style={styles.info}>
                        <Text style={[styles.title, { color: theme.text }]}>Belum ada siswa yang telat</Text>
                        <Text style={[styles.time, { color: theme.textMuted }]}>
                          Notifikasi otomatis muncul jika ada siswa masuk lewat jam {lateCutoff} WIB.
                        </Text>
                      </View>
                    </Card.Content>
                  </Card>
                ) : (
                  lateItems.slice(0, 25).map((item) => (
                    <Pressable key={item.id} onPress={() => !item.read && handleMarkRead(item.id)}>
                      <Card
                        style={[
                          styles.itemCard,
                          {
                            backgroundColor: !item.read
                              ? isDark
                                ? '#3B1818'
                                : '#FEF2F2'
                              : theme.card,
                            borderWidth: !item.read ? 1 : 0,
                            borderColor: isDark ? 'rgba(248,113,113,0.45)' : '#FECACA',
                          },
                        ]}
                      >
                        <Card.Content style={styles.cardContent}>
                          <View
                            style={[
                              styles.iconCircle,
                              { backgroundColor: isDark ? 'rgba(239,68,68,0.22)' : '#FEE2E2' },
                            ]}
                          >
                            <Ionicons name="alarm" size={20} color="#DC2626" />
                          </View>
                          <View style={styles.info}>
                            <Text style={[styles.title, { color: theme.text }]}>
                              {item.userName} telat masuk ({item.jamRealtimeMasuk} WIB)
                            </Text>
                            <Text style={[styles.time, { color: isDark ? '#FCA5A5' : '#B91C1C', fontWeight: '700' }]}>
                              Telat {formatLateDuration(item.lateMinutes)} • {item.date}
                              {item.isToday ? ' (Hari Ini)' : ''}
                            </Text>
                            {item.kegiatan ? (
                              <Text style={[styles.time, { color: theme.textMuted }]} numberOfLines={1}>
                                {item.kegiatan}
                              </Text>
                            ) : null}
                          </View>
                          {!item.read && <View style={styles.unreadDot} />}
                        </Card.Content>
                      </Card>
                    </Pressable>
                  ))
                )}
                {securityAlerts.length > 0 && (
                  <View style={{ marginTop: 10 }}>
                    <View style={styles.sectionHead}>
                      <Text style={[styles.sectionTitle, { color: theme.text }]}>
                        Peringatan Keamanan Wajah
                      </Text>
                      {securityUnread > 0 && (
                        <View style={styles.unreadBadge}>
                          <Text style={styles.unreadBadgeText}>{securityUnread} baru</Text>
                        </View>
                      )}
                    </View>
                    {securityAlerts.slice(0, 15).map((alert) => (
                      <Pressable
                        key={alert.id}
                        onPress={() => !alert.read && handleMarkSecurityRead(alert.id)}
                      >
                        <Card
                          style={[
                            styles.itemCard,
                            {
                              backgroundColor: !alert.read
                                ? isDark
                                  ? '#3B1818'
                                  : '#FEF2F2'
                                : theme.card,
                              borderWidth: !alert.read ? 1 : 0,
                              borderColor: isDark ? 'rgba(248,113,113,0.45)' : '#FECACA',
                            },
                          ]}
                        >
                          <Card.Content style={styles.cardContent}>
                            <View
                              style={[
                                styles.iconCircle,
                                { backgroundColor: isDark ? 'rgba(245,158,11,0.22)' : '#FEF3C7' },
                              ]}
                            >
                              <Ionicons name="shield-half" size={20} color="#D97706" />
                            </View>
                            <View style={styles.info}>
                              <Text style={[styles.title, { color: theme.text }]}>
                                {alert.userName} • {alert.type === 'duplicate_face_enroll' ? 'Wajah Duplikat' : 'Wajah Tidak Cocok'}
                              </Text>
                              <Text style={[styles.time, { color: theme.textMuted }]} numberOfLines={2}>
                                {alert.message}
                              </Text>
                              <Text style={[styles.time, { color: theme.textMuted }]}>{alert.date}</Text>
                            </View>
                            {!alert.read && <View style={styles.unreadDot} />}
                          </Card.Content>
                        </Card>
                      </Pressable>
                    ))}
                  </View>
                )}
                {history.length > 0 && (
                  <Text style={[styles.sectionTitle, { color: theme.text, marginTop: 8, marginBottom: 8 }]}>
                    Riwayat Aktivitas Lokal
                  </Text>
                )}
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            const isEdit = item.text.startsWith('Laporan diedit');
            const isDelete = item.text.startsWith('Laporan dihapus');
            return (
              <Card style={[styles.itemCard, { backgroundColor: theme.card }]}>
                <Card.Content style={styles.cardContent}>
                  <View
                    style={[
                      styles.iconCircle,
                      {
                        backgroundColor: isDelete
                          ? isDark
                            ? '#451A1A'
                            : '#FDE8E8'
                          : isEdit
                            ? isDark
                              ? '#452A15'
                              : '#FFF4E5'
                            : isDark
                              ? '#143826'
                              : '#E8F9F1',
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
            !isAdmin ? (
              <View style={styles.empty}>
                <Ionicons name="time-outline" size={40} color={theme.textMuted} />
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>Belum ada riwayat laporan</Text>
              </View>
            ) : null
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
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    elevation: 2,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold', marginLeft: 10 },
  markAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  sectionTitle: { fontSize: 14, fontWeight: '800' },
  unreadBadge: {
    backgroundColor: '#DC2626',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  unreadBadgeText: { color: '#fff', fontSize: 10.5, fontWeight: '800' },
  unreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#DC2626', marginLeft: 6 },
  itemCard: {
    marginBottom: 10,
    borderRadius: 16,
    elevation: 1,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
  },
  cardContent: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  info: { flex: 1 },
  title: { fontSize: 13, fontWeight: '600' },
  time: { fontSize: 11, marginTop: 3 },
  empty: { alignItems: 'center', marginTop: 80, gap: 10 },
  emptyText: { fontSize: 14 },
});
