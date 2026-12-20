import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  Image,
  Pressable,
  Animated,
  Easing,
  Platform,
  ViewStyle,
  AppState,
  Modal,
} from 'react-native';
import { Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { useThemeMode } from '../context/ThemeContext';
import { COLORS } from '../theme';
import { fetchRemote, fetchStatus, fetchAppData, SyncItem } from '../lib/sync';
import { isOwnerUser, getStoredUser, GoogleUser } from '../lib/auth';
import FaceVerificationScreen from './FaceVerificationScreen';
import { useResponsive } from '../lib/responsive';
import { checkAndRecordGeofencePresence, isWeekendISO, syncBackgroundGeofenceRegistration, todayISO } from '../lib/geofence';
import {
  AdminLateNotificationsResponse,
  fetchAdminLateNotifications,
  fetchAdminSecurityAlerts,
  formatLateDuration,
  notifyAdminOfNewLateArrivals,
} from '../lib/adminNotifications';
import { GradientIcon, IconFamily } from '../components/GradientIcon';
import { AttendanceBanner, AttendanceInfo } from '../components/AttendanceBanner';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const STORAGE_KEY = 'kegiatan_harian_custom';
const REMOVED_KEY = 'kegiatan_harian_removed';
const PROFILE_KEY = 'profil_user';
const SEED_TOTAL = 39;
const SEED_PER_MONTH: Record<string, number> = { '7': 9, '8': 6, '9': 6, '10': 6, '11': 6, '12': 6 };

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

const MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

function monthKeyOf(dateStr: string): string {
  const lower = dateStr.toLowerCase();
  for (const [word, key] of Object.entries(MONTH_KEY)) {
    if (lower.includes(word)) return key;
  }
  return '12';
}

function seedMonthOf(id: number): string {
  if (id <= 9) return '7';
  if (id <= 15) return '8';
  if (id <= 21) return '9';
  if (id <= 27) return '10';
  if (id <= 33) return '11';
  return '12';
}

function currentMonthKey(): string {
  return `${new Date().getMonth() + 1}`;
}

function todayLabel(): string {
  const d = new Date();
  return `${pad(d.getDate())} ${MONTH_WORDS[d.getMonth()]} ${d.getFullYear()}`;
}

function getGreeting(): string {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return 'Selamat Pagi';
  if (h >= 11 && h < 15) return 'Selamat Siang';
  if (h >= 15 && h < 18) return 'Selamat Sore';
  return 'Selamat Malam';
}

function getInternshipProgress(now: Date): number {
  const start = new Date(2026, 6, 1).getTime(); // 1 Jul 2026
  const end = new Date(2026, 11, 31, 23, 59, 59).getTime(); // 31 Des 2026
  const ratio = (now.getTime() - start) / (end - start);
  return Math.max(0, Math.min(100, Math.round(ratio * 100)));
}

interface MenuItemConfig {
  icon: string;
  family: IconFamily;
  label: string;
  subtitle: string;
  gradient: readonly [string, string];
  shadowColor: string;
  route: string;
}

const BASE_MENU_ITEMS: MenuItemConfig[] = [
  {
    icon: 'clipboard-text-clock',
    family: 'mci',
    label: 'Kegiatan Harian',
    subtitle: 'Catat & kirim logbook harian',
    gradient: ['#3B82F6', '#1D4ED8'],
    shadowColor: '#2563EB',
    route: 'SuratMasuk',
  },
  {
    icon: 'file-excel-box',
    family: 'mci',
    label: 'Laporan Absensi',
    subtitle: 'Rekap GPS & ekspor Excel',
    gradient: ['#10B981', '#047857'],
    shadowColor: '#059669',
    route: 'LaporanExcel',
  },
];

const ADMIN_MENU_ITEM: MenuItemConfig = {
  icon: 'shield-account',
  family: 'mci',
  label: 'Kelola Pengguna',
  subtitle: 'Atur akun & titik geofence',
  gradient: ['#8B5CF6', '#6D28D9'],
  shadowColor: '#7C3AED',
  route: 'Admin',
};

function PressableScale({
  onPress,
  children,
  style,
  accessibilityLabel,
}: {
  onPress: () => void;
  children: React.ReactNode;
  style?: ViewStyle | ViewStyle[] | false | undefined;
  accessibilityLabel?: string;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  const pressIn = () => {
    Animated.spring(scale, {
      toValue: 0.965,
      speed: 60,
      bounciness: 0,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };
  const pressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      speed: 30,
      bounciness: 7,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  return (
    <Animated.View style={[style, { transform: [{ scale }] }]}>
      <Pressable
        onPress={onPress}
        onPressIn={pressIn}
        onPressOut={pressOut}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={styles.pressableFill}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

export default function HomeScreen() {
  const navigation = useNavigation<{ navigate: (screen: string) => void }>();
  const { theme, isDark, toggleTheme } = useThemeMode();
  const {
    isSmallMobile,
    isMobile,
    isTablet,
    isDesktop,
    isWide,
    contentMaxWidth,
    horizontalPadding,
    cardGap,
    scaleFont,
  } = useResponsive();

  const [custom, setCustom] = useState<{ id: number; date: string; title: string; desc?: string }[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [remote, setRemote] = useState<SyncItem[]>([]);
  const [profilName, setProfilName] = useState('');
  const [isOwner, setIsOwner] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [currentUser, setCurrentUser] = useState<GoogleUser | null>(null);
  const [showAttendanceFaceModal, setShowAttendanceFaceModal] = useState(false);
  const [lateAlerts, setLateAlerts] = useState<AdminLateNotificationsResponse | null>(null);
  const [securityUnreadCount, setSecurityUnreadCount] = useState(0);
  const [absensiInfo, setAbsensiInfo] = useState<AttendanceInfo>({
    jamRealtime: null,
    kegiatan: null,
    filled: false,
  });
  const lastRevRef = useRef<number | null>(null);

  // Smooth staggered entrance animation
  const heroEnter = useRef(new Animated.Value(0)).current;
  const contentEnter = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.stagger(110, [
      Animated.timing(heroEnter, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(contentEnter, {
        toValue: 1,
        duration: 440,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]).start();
  }, [heroEnter, contentEnter]);

  useEffect(() => {
    isOwnerUser().then(setIsOwner);
    getStoredUser().then((u) => {
      setCurrentUser(u);
      setIsAdmin(u?.role === 'admin');
    });
  }, []);

  const refreshAdminLateAlerts = useCallback(async () => {
    const [res, sec] = await Promise.all([
      fetchAdminLateNotifications(),
      fetchAdminSecurityAlerts(),
    ]);
    if (res) {
      setLateAlerts(res);
      notifyAdminOfNewLateArrivals(res.notifications).catch(() => {});
    }
    if (sec) {
      setSecurityUnreadCount(sec.unreadCount);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setLateAlerts(null);
      return;
    }
    refreshAdminLateAlerts();
    const timer = setInterval(refreshAdminLateAlerts, 30000);
    return () => clearInterval(timer);
  }, [isAdmin, refreshAdminLateAlerts]);

  const shownMenuItems = isAdmin ? [...BASE_MENU_ITEMS, ADMIN_MENU_ITEM] : BASE_MENU_ITEMS;

  useEffect(() => {
    if (Platform.OS === 'web') return;
    // Atur pengingat harian otomatis pada jam 16:30 WIB
    const setupDailyReminder = async () => {
      try {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status === 'granted') {
          await Notifications.cancelAllScheduledNotificationsAsync();
          await Notifications.scheduleNotificationAsync({
            content: {
              title: 'Pengingat Kegiatan Harian',
              body: 'Jangan lupa untuk mencatat dan mendokumentasikan kegiatan magang Anda hari ini!',
              sound: true,
            },
            trigger: {
              type: Notifications.SchedulableTriggerInputTypes.DAILY,
              hour: 16,
              minute: 30,
            },
          });
        }
      } catch {}
    };
    setupDailyReminder();
  }, []);

  const loadLocalData = useCallback(async () => {
    try {
      const [rawProfile, rawCustom, rawRemoved] = await Promise.all([
        AsyncStorage.getItem(PROFILE_KEY),
        AsyncStorage.getItem(STORAGE_KEY),
        AsyncStorage.getItem(REMOVED_KEY),
      ]);
      if (rawProfile) {
        const p = JSON.parse(rawProfile);
        setProfilName(p?.nama || p?.name || '');
      } else {
        setProfilName('');
      }
      const parsedCustom = rawCustom ? JSON.parse(rawCustom) : [];
      const parsedRemoved = rawRemoved ? JSON.parse(rawRemoved) : [];
      setCustom(Array.isArray(parsedCustom) ? parsedCustom : []);
      setRemoved(Array.isArray(parsedRemoved) ? parsedRemoved : []);
    } catch {}
  }, []);

  useEffect(() => {
    loadLocalData();
  }, [loadLocalData]);

  // Info absensi hari ini: jam realtime tercatat + kegiatan + status verifikasi wajah (sinkron lintas perangkat)
  const loadAbsensiInfo = useCallback(async () => {
    try {
      const iso = todayISO();
      const isWeekend = isWeekendISO(iso);
      if (isWeekend) {
        setAbsensiInfo({
          jamRealtime: null,
          kegiatan: null,
          filled: false,
          isWeekend: true,
        });
        return;
      }

      const applyList = (list: any[]) => {
        const today = list.find((e) => e && e.date === iso);
        if (today) {
          setAbsensiInfo({
            jamRealtime: today.jamRealtimeMasuk || null,
            kegiatan: today.kegiatan || null,
            filled: true,
            isWeekend: false,
            geoHint: null,
            faceVerified: Boolean(today.faceVerified),
            faceVerifiedTime: today.faceVerifiedTime || null,
            status: today.status || 'masuk',
          });
        } else {
          setAbsensiInfo((prev) => ({
            jamRealtime: null,
            kegiatan: null,
            filled: false,
            isWeekend: false,
            geoHint: prev.filled ? null : prev.geoHint,
            faceVerified: false,
            faceVerifiedTime: null,
            status: 'masuk',
          }));
        }
        return today;
      };

      const raw = await AsyncStorage.getItem('absensi_excel_entries');
      const parsed = raw ? JSON.parse(raw) : [];
      const list: any[] = Array.isArray(parsed) ? parsed : [];
      const localToday = applyList(list);

      // Tarik pembaruan server bila entri hari ini belum ada atau belum terverifikasi wajah
      // (mis. dibuatkan oleh Admin atau baru diverifikasi di perangkat Web/APK lain)
      if (!localToday || !localToday.faceVerified) {
        const remoteApp = await fetchAppData().catch(() => null);
        if (remoteApp && Array.isArray(remoteApp.absensiEntries)) {
          await AsyncStorage.setItem('absensi_excel_entries', JSON.stringify(remoteApp.absensiEntries)).catch(() => {});
          applyList(remoteApp.absensiEntries);
        }
      }
    } catch {
      setAbsensiInfo({ jamRealtime: null, kegiatan: null, filled: false });
    }
  }, []);

  const runGeofenceCheck = useCallback((interactive = false) => {
    if (isAdmin) {
      setAbsensiInfo((prev) => (prev.geoHint ? { ...prev, geoHint: null } : prev));
      return;
    }
    setAbsensiInfo((prev) =>
      prev.filled || prev.isWeekend ? prev : { ...prev, geoHint: 'Mengecek lokasi GPS area magang…' }
    );
    checkAndRecordGeofencePresence(undefined, interactive).then((res) => {
      if (res.updated) {
        loadAbsensiInfo();
        return;
      }
      if (res.status === 'outside') {
        const distTxt = typeof res.distanceMeters === 'number' ? `${res.distanceMeters}m` : '';
        const radTxt = typeof res.radius === 'number' ? `radius ${res.radius}m` : '';
        const locName = res.locationName ? `${res.locationName} ` : '';
        const detail = distTxt && radTxt ? ` (${locName}${distTxt} • ${radTxt})` : '';
        setAbsensiInfo((prev) =>
          prev.filled || prev.isWeekend
            ? prev
            : { ...prev, geoHint: `Terdeteksi di luar area${detail} — ketuk untuk cek ulang.` }
        );
      } else if (res.status === 'denied') {
        setAbsensiInfo((prev) =>
          prev.filled || prev.isWeekend
            ? prev
            : { ...prev, geoHint: 'Izin lokasi ditolak — ketuk untuk buka pengaturan izin.' }
        );
      } else if (res.status === 'services_off') {
        setAbsensiInfo((prev) =>
          prev.filled || prev.isWeekend
            ? prev
            : { ...prev, geoHint: 'GPS / Lokasi HP belum aktif — nyalakan lokasi lalu ketuk.' }
        );
      } else if (res.status === 'error') {
        setAbsensiInfo((prev) =>
          prev.filled || prev.isWeekend
            ? prev
            : { ...prev, geoHint: 'Sinyal GPS belum terbaca di ruangan — ketuk untuk cek ulang.' }
        );
      } else if (res.status === 'idle') {
        setAbsensiInfo((prev) => (prev.geoHint ? { ...prev, geoHint: null } : prev));
        loadAbsensiInfo();
      } else {
        loadAbsensiInfo();
      }
    });
  }, [isAdmin, loadAbsensiInfo]);

  useFocusEffect(
    useCallback(() => {
      loadLocalData();
      loadAbsensiInfo();
      // Deteksi geofence langsung saat masuk Beranda/login meski profil belum dilengkapi
      if (!isAdmin) {
        runGeofenceCheck(true);
      }
      // Pada APK Android/iOS, sinkronkan pendaftaran background geofencing OS otomatis
      if (Platform.OS !== 'web') {
        syncBackgroundGeofenceRegistration(false).catch(() => {});
      }
      if (isAdmin) {
        refreshAdminLateAlerts();
      }
    }, [loadLocalData, loadAbsensiInfo, runGeofenceCheck, isAdmin, refreshAdminLateAlerts])
  );

  // Cek geofence & status absensi berkala tiap 60 detik (tanpa spam dialog izin) serta saat kembali ke foreground
  useEffect(() => {
    const t = setInterval(() => {
      loadAbsensiInfo();
      if (!isAdmin) runGeofenceCheck(false);
    }, 60000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        loadAbsensiInfo();
        if (!isAdmin) runGeofenceCheck(false);
      }
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [isAdmin, loadAbsensiInfo, runGeofenceCheck]);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      const status = await fetchStatus();
      if (!status || !active) return;
      if (lastRevRef.current !== null && status.revision === lastRevRef.current) return;
      const data = await fetchRemote();
      if (!data || !active) return;
      lastRevRef.current = status.revision;
      const deletedIds = new Set(data.deletions.map((d) => String(d.id)));
      const incoming = data.reports.filter((r) => !deletedIds.has(String(r.id)));
      if (deletedIds.size > 0) {
        setCustom((prev) => prev.filter((c) => !deletedIds.has(String(c.id))));
        setRemoved((prev) => {
          const next = new Set(prev);
          for (const id of deletedIds) {
            const n = Number(id);
            if (Number.isFinite(n)) next.add(n);
          }
          return Array.from(next);
        });
      }
      setRemote(() => {
        const map = new Map<string, SyncItem>();
        for (const r of incoming) map.set(String(r.id), r);
        return [...map.values()];
      });
    };
    const t = setInterval(sync, 20000);
    sync();
    return () => {
      active = false;
      clearInterval(t);
    };
  }, []);

  const customIds = new Set(custom.map((i) => String(i.id)));
  const uniqueRemote = remote.filter((r) => !customIds.has(String(r.id)));
  const removedSeedIds = isOwner ? removed.filter((id) => id < 100000) : [];
  const total =
    (isOwner ? SEED_TOTAL - removedSeedIds.length : 0) + custom.length + uniqueRemote.length;

  const nowKey = currentMonthKey();
  const bulanIni =
    (isOwner ? SEED_PER_MONTH[nowKey] ?? 0 : 0) -
    removedSeedIds.filter((id) => seedMonthOf(id) === nowKey).length +
    custom.filter((i) => monthKeyOf(i.date) === nowKey).length +
    uniqueRemote.filter((i) => monthKeyOf(i.date) === nowKey).length;

  // Hitung sisa hari dalam bulan berjalan & progres periode magang
  const now = new Date();
  const totalDaysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const sisaHariBulanIni = Math.max(0, totalDaysInMonth - now.getDate());
  const currentMonthName = MONTH_WORDS[now.getMonth()];
  const dayName = DAY_NAMES[now.getDay()];
  const progressPct = getInternshipProgress(now);

  const today = todayLabel();
  const todayItems = [...custom, ...uniqueRemote].filter((i) => i.date === today);
  const laporanHariIni = todayItems[0] ?? null;

  const headerSource = require('../../assets/header-bg1.jpg');
  const heroMinHeight = isDesktop ? 360 : isTablet ? 350 : isSmallMobile ? 316 : 334;

  const heroTranslateY = heroEnter.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  const contentTranslateY = contentEnter.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={[styles.pageContainer, { maxWidth: contentMaxWidth }]}>
          {/* ================= HERO HEADER ================= */}
          <Animated.View
            style={[
              styles.headerOuter,
              isWide && {
                marginHorizontal: horizontalPadding,
                marginTop: 16,
              },
              {
                opacity: heroEnter,
                transform: [{ translateY: heroTranslateY }],
              },
            ]}
          >
            <View
              style={[
                styles.header,
                isWide && styles.headerWide,
                { minHeight: heroMinHeight },
              ]}
            >
              {/* Foto latar belakang utama memenuhi seluruh hero secara rapi */}
              <Image
                source={headerSource}
                resizeMode="cover"
                style={styles.headerBgContain}
              />
              {/* Multi-stop gradient scrim: wajah foto tetap cerah, teks dan kartu tajam */}
              <LinearGradient
                colors={
                  isDark
                    ? ['rgba(7, 13, 28, 0.72)', 'rgba(10, 20, 42, 0.34)', 'rgba(8, 15, 32, 0.90)']
                    : ['rgba(12, 27, 64, 0.64)', 'rgba(15, 36, 82, 0.20)', 'rgba(10, 24, 58, 0.84)']
                }
                locations={[0, 0.42, 1]}
                style={[
                  styles.headerOverlay,
                  {
                    minHeight: heroMinHeight,
                    paddingHorizontal: isDesktop ? 28 : isTablet ? 24 : isSmallMobile ? 14 : 18,
                    paddingTop: isWide ? 22 : 16,
                    paddingBottom: isWide ? 24 : 18,
                  },
                ]}
              >
                {/* Header Top Bar */}
                <View style={styles.headerTop}>
                  <GradientIcon
                    name="school"
                    family="mci"
                    colors={['#38BDF8', '#2563EB']}
                    size={isSmallMobile ? 42 : 46}
                    iconSize={isSmallMobile ? 21 : 23}
                    borderRadius={14}
                    shadowColor="#1D4ED8"
                    style={styles.brandIconSpacing}
                  />

                  <View style={styles.headerTextCol}>
                    <View style={styles.greetingPillRow}>
                      <Text style={styles.greetingLabel} numberOfLines={1}>
                        {getGreeting()} • {dayName}, {today}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.headerTitle,
                        { fontSize: scaleFont(isWide ? 23 : isSmallMobile ? 17.5 : 19) },
                      ]}
                      numberOfLines={1}
                    >
                      {profilName ? `Halo, ${profilName}` : 'PKL JAYA'}
                    </Text>
                    <View style={styles.periodPill}>
                      <Ionicons name="calendar-outline" size={11} color="#93C5FD" />
                      <Text style={styles.periodText} numberOfLines={1}>
                        {isSmallMobile ? '01 Jul – 31 Des 2026' : '01 Juli – 31 Desember 2026'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.headerActions}>
                    <PressableScale
                      onPress={toggleTheme}
                      accessibilityLabel={isDark ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
                    >
                      <View style={styles.iconGlassBtn}>
                        <Ionicons
                          name={isDark ? 'sunny' : 'moon'}
                          size={17}
                          color={isDark ? '#FDE047' : '#FFFFFF'}
                        />
                      </View>
                    </PressableScale>

                    {Platform.OS === 'web' && (
                      <PressableScale
                        onPress={() => {
                          if (typeof window !== 'undefined') {
                            window.open('/download-apk', '_blank');
                          }
                        }}
                        accessibilityLabel="Download APK Android"
                      >
                        <View style={styles.apkButton}>
                          <Ionicons name="cloud-download-outline" size={15} color="#FFFFFF" />
                          <Text style={styles.apkButtonText}>
                            {isWide ? 'Download APK' : 'APK'}
                          </Text>
                        </View>
                      </PressableScale>
                    )}
                  </View>
                </View>

                {/* Hero Body: 2-column split on Desktop, stacked on Mobile/Tablet */}
                <View style={[styles.heroBody, isDesktop && styles.heroBodyDesktop, { gap: cardGap }]}>
                  {/* Left / Top: Quick Stats + Internship Progress */}
                  <View style={[styles.heroStatsCol, isDesktop && { flex: 1.02 }]}>
                    <View style={[styles.statsRow, { gap: isSmallMobile ? 8 : 12 }]}>
                      <PressableScale
                        onPress={() => navigation.navigate('SuratMasuk')}
                        accessibilityLabel="Statistik dikirim bulan ini"
                        style={styles.statCardWrap}
                      >
                        <View
                          style={[
                            styles.statCard,
                            {
                              backgroundColor: isDark
                                ? 'rgba(18, 28, 48, 0.88)'
                                : 'rgba(255, 255, 255, 0.94)',
                              borderColor: isDark
                                ? 'rgba(96, 165, 250, 0.24)'
                                : 'rgba(255, 255, 255, 0.72)',
                              padding: isSmallMobile ? 10 : 13,
                            },
                          ]}
                        >
                          <View style={styles.statTopRow}>
                            <GradientIcon
                              name="send"
                              family="ion"
                              colors={['#38BDF8', '#2563EB']}
                              size={isSmallMobile ? 32 : 36}
                              iconSize={isSmallMobile ? 15 : 17}
                              borderRadius={11}
                            />
                            <View
                              style={[
                                styles.statChip,
                                {
                                  backgroundColor: isDark
                                    ? 'rgba(59, 130, 246, 0.18)'
                                    : '#EBF2FF',
                                },
                              ]}
                            >
                              <Text style={[styles.statChipText, { color: theme.primary }]}>
                                {currentMonthName}
                              </Text>
                            </View>
                          </View>
                          <Text
                            style={[
                              styles.statNumber,
                              { color: theme.text, fontSize: scaleFont(isWide ? 24 : 21) },
                            ]}
                          >
                            {bulanIni}
                          </Text>
                          <Text
                            style={[styles.statLabel, { color: theme.textSecondary }]}
                            numberOfLines={1}
                          >
                            Dikirim Bulan Ini
                          </Text>
                        </View>
                      </PressableScale>

                      <PressableScale
                        onPress={() => navigation.navigate('SuratMasuk')}
                        accessibilityLabel="Statistik total dikirim"
                        style={styles.statCardWrap}
                      >
                        <View
                          style={[
                            styles.statCard,
                            {
                              backgroundColor: isDark
                                ? 'rgba(18, 28, 48, 0.88)'
                                : 'rgba(255, 255, 255, 0.94)',
                              borderColor: isDark
                                ? 'rgba(52, 211, 153, 0.24)'
                                : 'rgba(255, 255, 255, 0.72)',
                              padding: isSmallMobile ? 10 : 13,
                            },
                          ]}
                        >
                          <View style={styles.statTopRow}>
                            <GradientIcon
                              name="check-decagram"
                              family="mci"
                              colors={['#34D399', '#059669']}
                              size={isSmallMobile ? 32 : 36}
                              iconSize={isSmallMobile ? 16 : 18}
                              borderRadius={11}
                            />
                            <View
                              style={[
                                styles.statChip,
                                {
                                  backgroundColor: isDark
                                    ? 'rgba(16, 185, 129, 0.18)'
                                    : '#E8FBF3',
                                },
                              ]}
                            >
                              <Text style={[styles.statChipText, { color: theme.success }]}>
                                Total
                              </Text>
                            </View>
                          </View>
                          <Text
                            style={[
                              styles.statNumber,
                              { color: theme.text, fontSize: scaleFont(isWide ? 24 : 21) },
                            ]}
                          >
                            {total}
                          </Text>
                          <Text
                            style={[styles.statLabel, { color: theme.textSecondary }]}
                            numberOfLines={1}
                          >
                            Total Dikirim
                          </Text>
                        </View>
                      </PressableScale>
                    </View>

                    {/* Sleek Internship Timeline Progress Pill */}
                    <View style={styles.progressBarCard}>
                      <View style={styles.progressMetaRow}>
                        <View style={styles.progressMetaLeft}>
                          <MaterialCommunityIcons
                            name="chart-timeline-variant-shimmer"
                            size={14}
                            color="#93C5FD"
                          />
                          <Text style={styles.progressLabel}>Progres Periode Magang</Text>
                        </View>
                        <Text style={styles.progressValue}>{progressPct}%</Text>
                      </View>
                      <View style={styles.progressTrackBg}>
                        <LinearGradient
                          colors={['#38BDF8', '#3B82F6', '#34D399']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={[styles.progressTrackFill, { width: `${progressPct}%` }]}
                        />
                      </View>
                    </View>
                  </View>

                  {/* Right / Bottom: Animated Realtime Attendance Banner */}
                  <View style={[styles.heroAbsenCol, isDesktop && { flex: 1.15 }]}>
                    <AttendanceBanner
                      info={absensiInfo}
                      theme={theme}
                      isDark={isDark}
                      isSmallMobile={isSmallMobile}
                      isWide={isWide}
                      onPress={() => navigation.navigate('LaporanExcel')}
                      onVerifyFace={
                        !isAdmin && currentUser ? () => setShowAttendanceFaceModal(true) : undefined
                      }
                    />
                  </View>
                </View>
              </LinearGradient>
            </View>
          </Animated.View>

          {/* ================= MAIN BODY ================= */}
          <Animated.View
            style={{
              opacity: contentEnter,
              transform: [{ translateY: contentTranslateY }],
            }}
          >
            {/* Banner Notifikasi Siswa Telat (> 08:00 WIB) khusus Admin */}
            {isAdmin && lateAlerts && (lateAlerts.todayLateCount > 0 || lateAlerts.unreadCount > 0) && (
              <PressableScale
                onPress={() => navigation.navigate('Admin')}
                accessibilityLabel="Notifikasi siswa telat masuk"
                style={{ marginHorizontal: horizontalPadding, marginBottom: 14 }}
              >
                <View
                  style={[
                    styles.lateAlertCard,
                    {
                      backgroundColor: isDark ? 'rgba(127, 29, 29, 0.35)' : '#FEF2F2',
                      borderColor: isDark ? 'rgba(248, 113, 113, 0.45)' : '#FECACA',
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.lateAlertIconBox,
                      { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.25)' : '#FEE2E2' },
                    ]}
                  >
                    <Ionicons name="notifications-outline" size={20} color="#DC2626" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.lateAlertHeaderRow}>
                      <Text
                        style={[styles.lateAlertTitle, { color: isDark ? '#FCA5A5' : '#991B1B' }]}
                        numberOfLines={1}
                      >
                        {lateAlerts.todayLateCount > 0
                          ? `${lateAlerts.todayLateCount} Siswa Telat Hari Ini (> ${lateAlerts.cutoff})`
                          : `${lateAlerts.unreadCount} Notifikasi Telat Belum Dibaca`}
                      </Text>
                      {lateAlerts.unreadCount > 0 && (
                        <View style={styles.lateAlertBadge}>
                          <Text style={styles.lateAlertBadgeText}>{lateAlerts.unreadCount}</Text>
                        </View>
                      )}
                    </View>
                    <Text
                      style={[styles.lateAlertDesc, { color: isDark ? '#FECACA' : '#7F1D1D' }]}
                      numberOfLines={2}
                    >
                      {(() => {
                        const preview = lateAlerts.notifications
                          .filter((n) => (lateAlerts.todayLateCount > 0 ? n.isToday : !n.read))
                          .slice(0, 2);
                        return preview
                          .map((n) => `${n.userName} (${n.jamRealtimeMasuk} • telat ${formatLateDuration(n.lateMinutes)})`)
                          .join(', ');
                      })()}
                    </Text>
                    <Text style={[styles.lateAlertAction, { color: isDark ? '#F87171' : '#DC2626' }]}>
                      Ketuk untuk lihat detail di Panel Admin →
                    </Text>
                  </View>
                </View>
              </PressableScale>
            )}

            {/* Section Header: Menu Utama + Widget Sisa Bulan */}
            <View
              style={[
                styles.sectionHeaderRow,
                { marginHorizontal: horizontalPadding },
              ]}
            >
              <View style={styles.sectionTitleGroup}>
                <View
                  style={[
                    styles.sectionDotIcon,
                    { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.18)' : '#EBF2FF' },
                  ]}
                >
                  <Ionicons name="grid" size={14} color={theme.primary} />
                </View>
                <Text style={[styles.sectionTitle, { color: theme.text, fontSize: scaleFont(17) }]}>
                  Menu Utama
                </Text>
              </View>

              <View
                style={[
                  styles.countdownBadge,
                  {
                    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFF7ED',
                    borderColor: isDark ? 'rgba(251, 191, 36, 0.30)' : '#FED7AA',
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="timer-sand"
                  size={13}
                  color={isDark ? '#FBBF24' : '#EA580C'}
                />
                <Text
                  style={[
                    styles.countdownBadgeText,
                    { color: isDark ? '#FCD34D' : '#C2410C' },
                  ]}
                >
                  Sisa {currentMonthName}:{' '}
                  <Text style={styles.countdownBadgeBold}>{sisaHariBulanIni} Hari</Text>
                </Text>
              </View>
            </View>

            {/* Responsive Menu Cards Grid */}
            <View
              style={[
                styles.menuGrid,
                {
                  paddingHorizontal: horizontalPadding,
                  gap: cardGap,
                },
              ]}
            >
              {shownMenuItems.map((item, idx) => {
                // On mobile with 3 items (admin), make the 3rd card span full width neatly.
                // On tablet (640-959px) with 3 items, use vertical card layout so titles never truncate.
                const isFullWidthMobileCard =
                  isMobile && shownMenuItems.length === 3 && idx === 2;
                const useHorizontalLayout =
                  isDesktop ||
                  isFullWidthMobileCard ||
                  (isTablet && shownMenuItems.length <= 2);

                return (
                  <PressableScale
                    key={item.label}
                    onPress={() => navigation.navigate(item.route)}
                    accessibilityLabel={item.label}
                    style={[
                      styles.menuCardWrap,
                      isFullWidthMobileCard
                        ? styles.menuCardFullWidth
                        : isMobile
                          ? styles.menuCardHalfWidth
                          : styles.menuCardFlex,
                    ]}
                  >
                    <View
                      style={[
                        styles.menuCard,
                        {
                          backgroundColor: theme.card,
                          borderColor: theme.cardBorder,
                          paddingVertical: useHorizontalLayout ? 16 : isSmallMobile ? 14 : 16,
                          paddingHorizontal: useHorizontalLayout ? 16 : isSmallMobile ? 12 : 15,
                          flexDirection: useHorizontalLayout ? 'row' : 'column',
                          alignItems: useHorizontalLayout ? 'center' : 'flex-start',
                          gap: useHorizontalLayout ? 14 : 11,
                        },
                      ]}
                    >
                      <View style={useHorizontalLayout ? undefined : styles.menuTopRowMobile}>
                        <GradientIcon
                          name={item.icon}
                          family={item.family}
                          colors={item.gradient}
                          size={isSmallMobile ? 44 : 48}
                          iconSize={isSmallMobile ? 22 : 24}
                          borderRadius={15}
                          shadowColor={item.shadowColor}
                          badgeCount={
                            item.label === 'Kegiatan Harian'
                              ? bulanIni
                              : item.label === 'Kelola Pengguna'
                                ? (lateAlerts?.unreadCount || 0) + securityUnreadCount || undefined
                                : undefined
                          }
                          badgeColor={COLORS.danger}
                          badgeBorderColor={theme.card}
                        />
                        {!useHorizontalLayout && (
                          <View
                            style={[
                              styles.menuMiniArrow,
                              {
                                backgroundColor: isDark
                                  ? 'rgba(255,255,255,0.06)'
                                  : '#F1F5F9',
                              },
                            ]}
                          >
                            <Ionicons name="arrow-up-outline" size={14} color={theme.textMuted} style={styles.arrowDiag} />
                          </View>
                        )}
                      </View>

                      <View style={styles.menuTextBlock}>
                        <Text
                          style={[
                            styles.menuLabel,
                            { color: theme.text, fontSize: scaleFont(isWide ? 15 : 13.5) },
                          ]}
                          numberOfLines={1}
                        >
                          {item.label}
                        </Text>
                        <Text
                          style={[
                            styles.menuSubtitle,
                            { color: theme.textSecondary, fontSize: scaleFont(11.5) },
                          ]}
                          numberOfLines={2}
                        >
                          {item.subtitle}
                        </Text>
                      </View>

                      {useHorizontalLayout && (
                        <View
                          style={[
                            styles.menuArrowCircle,
                            {
                              backgroundColor: isDark
                                ? 'rgba(255,255,255,0.06)'
                                : '#F1F5F9',
                            },
                          ]}
                        >
                          <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
                        </View>
                      )}
                    </View>
                  </PressableScale>
                );
              })}
            </View>

            {/* ================= DETAIL SECTION: HARI INI ================= */}
            <View style={{ paddingHorizontal: horizontalPadding }}>
              {/* Aktivitas Hari Ini */}
              <View>
                <View style={styles.sectionHeaderInner}>
                  <View style={styles.sectionTitleGroup}>
                    <View
                      style={[
                        styles.sectionDotIcon,
                        { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#E8FBF3' },
                      ]}
                    >
                      <Ionicons name="today" size={14} color={theme.success} />
                    </View>
                    <Text
                      style={[
                        styles.sectionTitle,
                        { color: theme.text, fontSize: scaleFont(17) },
                      ]}
                    >
                      Hari Ini
                    </Text>
                  </View>
                  <PressableScale onPress={() => navigation.navigate('SuratMasuk')}>
                    <View
                      style={[
                        styles.seeAllPill,
                        { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.14)' : '#EBF2FF' },
                      ]}
                    >
                      <Text style={[styles.seeAllText, { color: theme.primary }]}>Lihat Semua</Text>
                      <Ionicons name="chevron-forward" size={13} color={theme.primary} />
                    </View>
                  </PressableScale>
                </View>

                <PressableScale
                  onPress={() => navigation.navigate('SuratMasuk')}
                  accessibilityLabel="Lihat kiriman kegiatan hari ini"
                >
                  <View
                    style={[
                      styles.detailCard,
                      {
                        backgroundColor: theme.card,
                        borderColor: theme.cardBorder,
                      },
                    ]}
                  >
                    <LinearGradient
                      colors={laporanHariIni ? ['#10B981', '#059669'] : ['#3B82F6', '#1D4ED8']}
                      style={styles.cardAccentStripe}
                    />
                    <View style={styles.detailCardBody}>
                      <GradientIcon
                        name={laporanHariIni ? 'rocket-launch' : 'calendar-clock'}
                        family="mci"
                        colors={laporanHariIni ? ['#10B981', '#059669'] : ['#38BDF8', '#2563EB']}
                        size={46}
                        iconSize={22}
                        borderRadius={14}
                        style={styles.detailIconMargin}
                      />
                      <View style={styles.detailInfo}>
                        {laporanHariIni ? (
                          <>
                            <Text
                              style={[
                                styles.detailTitle,
                                { color: theme.text, fontSize: scaleFont(15) },
                              ]}
                              numberOfLines={2}
                            >
                              {laporanHariIni.title}
                            </Text>
                            <Text
                              style={[styles.detailDesc, { color: theme.textSecondary }]}
                              numberOfLines={2}
                            >
                              {laporanHariIni.desc ?? 'Tidak ada deskripsi.'}
                            </Text>
                            <View style={styles.tagRow}>
                              <View
                                style={[
                                  styles.tag,
                                  { backgroundColor: isDark ? '#1E293B' : '#EBF2FF' },
                                ]}
                              >
                                <Ionicons name="calendar" size={11} color={theme.primary} />
                                <Text style={[styles.tagText, { color: theme.primary }]}>
                                  {laporanHariIni.date}
                                </Text>
                              </View>
                              {'sender' in laporanHariIni && laporanHariIni.sender ? (
                                <View
                                  style={[
                                    styles.tag,
                                    { backgroundColor: isDark ? '#1E293B' : '#EEF2FF' },
                                  ]}
                                >
                                  <Ionicons name="person" size={11} color="#6366F1" />
                                  <Text style={[styles.tagText, { color: '#6366F1' }]}>
                                    {laporanHariIni.sender}
                                  </Text>
                                </View>
                              ) : null}
                              <View
                                style={[
                                  styles.tag,
                                  { backgroundColor: isDark ? '#102C22' : '#E8FBF3' },
                                ]}
                              >
                                <Ionicons name="flash" size={11} color={theme.success} />
                                <Text style={[styles.tagText, { color: theme.success }]}>
                                  Kiriman terbaru
                                </Text>
                              </View>
                            </View>
                          </>
                        ) : (
                          <>
                            <Text
                              style={[
                                styles.detailTitle,
                                { color: theme.text, fontSize: scaleFont(15) },
                              ]}
                            >
                              Belum ada kiriman hari ini
                            </Text>
                            <Text style={[styles.detailDesc, { color: theme.textSecondary }]}>
                              Tambahkan laporan harian di menu Kegiatan Harian agar progres selalu tercatat.
                            </Text>
                            <View style={styles.tagRow}>
                              <View
                                style={[
                                  styles.tag,
                                  { backgroundColor: isDark ? '#1E293B' : '#EBF2FF' },
                                ]}
                              >
                                <Ionicons name="calendar" size={11} color={theme.primary} />
                                <Text style={[styles.tagText, { color: theme.primary }]}>
                                  {today}
                                </Text>
                              </View>
                              <View
                                style={[
                                  styles.tag,
                                  { backgroundColor: isDark ? '#2A2212' : '#FFF7ED' },
                                ]}
                              >
                                <Ionicons name="add-circle" size={11} color="#F59E0B" />
                                <Text
                                  style={[
                                    styles.tagText,
                                    { color: isDark ? '#FBBF24' : '#D97706' },
                                  ]}
                                >
                                  Ketuk untuk tambah
                                </Text>
                              </View>
                            </View>
                          </>
                        )}
                      </View>
                    </View>
                  </View>
                </PressableScale>
              </View>
            </View>

            <View style={{ height: 28 }} />
          </Animated.View>
        </View>
      </ScrollView>

      {showAttendanceFaceModal && currentUser && (
        <Modal
          visible={showAttendanceFaceModal}
          animationType="slide"
          onRequestClose={() => setShowAttendanceFaceModal(false)}
        >
          <FaceVerificationScreen
            pending={{ mode: 'attendance_verify', pendingToken: '', user: currentUser }}
            onSuccess={() => {
              setShowAttendanceFaceModal(false);
              loadAbsensiInfo();
            }}
            onAttendanceVerified={() => {
              setShowAttendanceFaceModal(false);
              loadAbsensiInfo();
            }}
            onCancel={() => setShowAttendanceFaceModal(false)}
          />
        </Modal>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  pageContainer: { width: '100%', alignSelf: 'center' },
  pressableFill: { width: '100%' },

  /* Hero Header */
  headerOuter: {
    width: '100%',
  },
  header: {
    backgroundColor: '#0F172A',
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 20,
    elevation: 8,
  },
  headerWide: {
    borderRadius: 28,
  },
  headerBgBlur: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
    opacity: 0.92,
    transform: [{ scale: 1.08 }],
  },
  headerBgContain: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  headerOverlay: {
    justifyContent: 'space-between',
    width: '100%',
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  brandIconSpacing: {
    marginRight: 12,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  greetingPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  greetingLabel: {
    color: 'rgba(226, 232, 240, 0.92)',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.2,
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontWeight: '800',
    letterSpacing: -0.3,
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  periodPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  periodText: {
    color: '#E2E8F0',
    fontSize: 10.5,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconGlassBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(15, 23, 42, 0.44)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  apkButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(37, 99, 235, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(147, 197, 253, 0.55)',
    borderRadius: 999,
    paddingHorizontal: 11,
    height: 36,
  },
  apkButtonText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },

  /* Hero Body & Stats */
  heroBody: {
    width: '100%',
  },
  heroBodyDesktop: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  heroStatsCol: {
    width: '100%',
    gap: 10,
  },
  heroAbsenCol: {
    width: '100%',
  },
  statsRow: {
    flexDirection: 'row',
    width: '100%',
  },
  statCardWrap: {
    flex: 1,
  },
  statCard: {
    borderRadius: 18,
    borderWidth: 1,
    width: '100%',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 4,
  },
  statTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  statChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  statNumber: {
    fontWeight: '800',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  progressBarCard: {
    backgroundColor: 'rgba(15, 23, 42, 0.52)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  progressMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  progressMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  progressLabel: {
    color: '#E2E8F0',
    fontSize: 11,
    fontWeight: '600',
  },
  progressValue: {
    color: '#7DD3FC',
    fontSize: 11.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  progressTrackBg: {
    height: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  progressTrackFill: {
    height: '100%',
    borderRadius: 999,
  },

  /* Section Headers */
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 22,
    marginBottom: 12,
    gap: 8,
    flexWrap: 'wrap',
  },
  sectionHeaderInner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 22,
    marginBottom: 12,
    gap: 8,
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionDotIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  countdownBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  countdownBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  countdownBadgeBold: {
    fontWeight: '800',
  },
  seeAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  seeAllText: {
    fontSize: 12,
    fontWeight: '700',
  },

  /* Menu Grid */
  menuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  menuCardWrap: {
    minWidth: 0,
  },
  menuCardFlex: {
    flex: 1,
    minWidth: 200,
  },
  menuCardHalfWidth: {
    flexGrow: 1,
    flexBasis: '46%',
  },
  menuCardFullWidth: {
    width: '100%',
  },
  menuCard: {
    borderRadius: 20,
    borderWidth: 1,
    width: '100%',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 14,
    elevation: 3,
  },
  menuTopRowMobile: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  menuMiniArrow: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowDiag: {
    transform: [{ rotate: '45deg' }],
  },
  menuTextBlock: {
    flex: 1,
    minWidth: 0,
  },
  menuLabel: {
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  menuSubtitle: {
    marginTop: 3,
    lineHeight: 16,
  },
  menuArrowCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Bottom Detail Cards (Hari Ini & Pekerjaan) */
  desktopTwoCol: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  desktopCol: {
    flex: 1,
    minWidth: 0,
  },
  detailCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 14,
    elevation: 3,
  },
  cardAccentStripe: {
    width: 4,
  },
  detailCardBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 15,
  },
  detailIconMargin: {
    marginRight: 14,
  },
  detailInfo: {
    flex: 1,
    minWidth: 0,
  },
  detailTitle: {
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  detailDesc: {
    fontSize: 12.5,
    marginTop: 4,
    lineHeight: 18,
  },
  tagRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 10,
    flexWrap: 'wrap',
  },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 5,
  },
  tagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  workTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  statusMiniTag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  statusMiniTagText: {
    fontSize: 10,
    fontWeight: '800',
  },
  checklistItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  checklistText: {
    fontSize: 12,
    flex: 1,
  },
  lateAlertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  lateAlertIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lateAlertHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  lateAlertTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    flex: 1,
  },
  lateAlertBadge: {
    backgroundColor: '#DC2626',
    borderRadius: 999,
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lateAlertBadgeText: {
    color: '#fff',
    fontSize: 10.5,
    fontWeight: '800',
  },
  lateAlertDesc: {
    fontSize: 11.5,
    marginTop: 3,
    lineHeight: 16,
  },
  lateAlertAction: {
    fontSize: 11.5,
    fontWeight: '700',
    marginTop: 4,
  },
});
