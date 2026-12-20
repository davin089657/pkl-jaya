import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  Animated,
  Easing,
  Pressable,
  Platform,
  LayoutChangeEvent,
} from 'react-native';
import { Text } from 'react-native-paper';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ThemeColors } from '../context/ThemeContext';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

function formatClock(d: Date): string {
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return `${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}:${pad(wib.getUTCSeconds())}`;
}

function getNonMasukMeta(rawStatus?: string): {
  pill: string;
  title: string;
  descFallback: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  accent: string;
  accentDark: string;
  gradient: readonly [string, string];
} {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'sakit') {
    return {
      pill: 'IZIN SAKIT TERCATAT',
      title: 'Status Hari Ini: Sakit',
      descFallback: 'Keterangan sakit hari ini sudah tercatat di laporan absensi.',
      icon: 'medical-bag',
      accent: '#EC4899',
      accentDark: '#BE185D',
      gradient: ['#EC4899', '#BE185D'],
    };
  }
  if (s === 'izin') {
    return {
      pill: 'STATUS IZIN TERCATAT',
      title: 'Status Hari Ini: Izin',
      descFallback: 'Keterangan izin hari ini sudah tercatat di laporan absensi.',
      icon: 'file-document-check-outline',
      accent: '#8B5CF6',
      accentDark: '#6D28D9',
      gradient: ['#8B5CF6', '#6D28D9'],
    };
  }
  if (s === 'sekolah') {
    return {
      pill: 'KEGIATAN SEKOLAH',
      title: 'Status Hari Ini: Sekolah',
      descFallback: 'Status kegiatan sekolah/kampus hari ini sudah tercatat.',
      icon: 'school',
      accent: '#3B82F6',
      accentDark: '#1D4ED8',
      gradient: ['#3B82F6', '#1D4ED8'],
    };
  }
  if (s === 'alpha') {
    return {
      pill: 'STATUS ALPHA',
      title: 'Status Hari Ini: Alpha',
      descFallback: 'Tercatat tanpa keterangan — ketuk untuk melihat detail absensi.',
      icon: 'alert-circle-outline',
      accent: '#EF4444',
      accentDark: '#B91C1C',
      gradient: ['#EF4444', '#B91C1C'],
    };
  }
  if (s === 'libur') {
    return {
      pill: 'HARI LIBUR',
      title: 'Status Hari Ini: Libur',
      descFallback: 'Hari ini tercatat libur pada laporan absensi.',
      icon: 'calendar-check',
      accent: '#6366F1',
      accentDark: '#4338CA',
      gradient: ['#6366F1', '#4338CA'],
    };
  }
  const label = rawStatus ? rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1) : 'Tercatat';
  return {
    pill: `STATUS: ${label.toUpperCase()}`,
    title: `Status Hari Ini: ${label}`,
    descFallback: 'Status absensi hari ini sudah tercatat — ketuk untuk melihat detail.',
    icon: 'clipboard-check-outline',
    accent: '#10B981',
    accentDark: '#047857',
    gradient: ['#10B981', '#047857'],
  };
}

export interface AttendanceInfo {
  jamRealtime: string | null;
  kegiatan: string | null;
  filled: boolean;
  isWeekend?: boolean;
  geoHint?: string | null;
  faceVerified?: boolean;
  faceVerifiedTime?: string | null;
  status?: string;
}

interface AttendanceBannerProps {
  info: AttendanceInfo;
  theme: ThemeColors;
  isDark: boolean;
  isSmallMobile: boolean;
  isWide: boolean;
  onPress: () => void;
  onVerifyFace?: () => void;
}

export function AttendanceBanner({
  info,
  theme,
  isDark,
  isSmallMobile,
  isWide,
  onPress,
  onVerifyFace,
}: AttendanceBannerProps) {
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const [cardWidth, setCardWidth] = useState(320);

  // Press scale
  const pressScale = useRef(new Animated.Value(1)).current;
  // Concentric radar pulse rings (2 staggered waves)
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  // Floating & subtle rock on the status icon
  const iconFloat = useRef(new Animated.Value(0)).current;
  const iconRock = useRef(new Animated.Value(0)).current;
  // Live dot blink
  const liveDot = useRef(new Animated.Value(0)).current;
  // Card-wide diagonal glossy shimmer sweep
  const shimmer = useRef(new Animated.Value(0)).current;
  // Bottom animated radar/progress glider
  const scanBar = useRef(new Animated.Value(0)).current;
  // Subtle chevron nudge
  const chevronNudge = useRef(new Animated.Value(0)).current;

  // Live ticking digital clock
  useEffect(() => {
    const timer = setInterval(() => {
      setClock(formatClock(new Date()));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Continuous smooth motion loops
  useEffect(() => {
    const ring1Anim = Animated.loop(
      Animated.timing(ring1, {
        toValue: 1,
        duration: 2100,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      })
    );

    const ring2Anim = Animated.loop(
      Animated.sequence([
        Animated.delay(1050),
        Animated.timing(ring2, {
          toValue: 1,
          duration: 2100,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(ring2, {
          toValue: 0,
          duration: 0,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );

    const floatAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(iconFloat, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(iconFloat, {
          toValue: 0,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );

    const rockAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(iconRock, {
          toValue: 1,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(iconRock, {
          toValue: -1,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(iconRock, {
          toValue: 0,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );

    const dotAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(liveDot, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(liveDot, {
          toValue: 0,
          duration: 850,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );

    const shimmerAnim = Animated.loop(
      Animated.sequence([
        Animated.delay(900),
        Animated.timing(shimmer, {
          toValue: 1,
          duration: 1850,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(shimmer, {
          toValue: 0,
          duration: 0,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.delay(1400),
      ])
    );

    const scanAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(scanBar, {
          toValue: 1,
          duration: 2000,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(scanBar, {
          toValue: 0,
          duration: 2000,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );

    const chevronAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(chevronNudge, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(chevronNudge, {
          toValue: 0,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );

    ring1Anim.start();
    ring2Anim.start();
    floatAnim.start();
    rockAnim.start();
    dotAnim.start();
    shimmerAnim.start();
    scanAnim.start();
    chevronAnim.start();

    return () => {
      ring1Anim.stop();
      ring2Anim.stop();
      floatAnim.stop();
      rockAnim.stop();
      dotAnim.stop();
      shimmerAnim.stop();
      scanAnim.stop();
      chevronAnim.stop();
    };
  }, [ring1, ring2, iconFloat, iconRock, liveDot, shimmer, scanBar, chevronNudge]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - cardWidth) > 4) {
      setCardWidth(w);
    }
  };

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: 0.975,
      speed: 55,
      bounciness: 0,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1,
      speed: 28,
      bounciness: 7,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  const isWeekend = Boolean(info.isWeekend);
  const isFilled = !isWeekend && info.filled;
  const isMasukStatus = !info.status || info.status === 'masuk';
  const isNonMasukFilled = isFilled && !isMasukStatus;
  const nonMasukMeta = isNonMasukFilled ? getNonMasukMeta(info.status) : null;
  const isFaceVerified = Boolean(info.faceVerified);
  const needsFaceVerify = !isWeekend && isMasukStatus && !isFaceVerified && Boolean(onVerifyFace);
  const needsActivity = isFilled && isMasukStatus && (info.kegiatan ?? '').trim() === '';

  // Palette adapts seamlessly to weekend, non-masuk status, verified, pending face verify, vs waiting
  const accentColor = isWeekend
    ? '#6366F1'
    : nonMasukMeta
      ? nonMasukMeta.accent
      : isFilled && isFaceVerified
        ? '#10B981'
        : isFilled
          ? '#0EA5E9'
          : '#F59E0B';
  const accentSecondary = isWeekend
    ? '#4F46E5'
    : nonMasukMeta
      ? nonMasukMeta.accentDark
      : isFilled && isFaceVerified
        ? '#059669'
        : isFilled
          ? '#0284C7'
          : '#EA580C';
  const cardGradient: readonly [string, string] = isWeekend
    ? isDark
      ? ['rgba(28, 25, 58, 0.94)', 'rgba(18, 28, 52, 0.94)']
      : ['rgba(238, 242, 255, 0.97)', 'rgba(255, 255, 255, 0.97)']
    : nonMasukMeta
      ? isDark
        ? ['rgba(28, 24, 48, 0.94)', 'rgba(18, 28, 48, 0.94)']
        : ['rgba(248, 246, 255, 0.97)', 'rgba(255, 255, 255, 0.97)']
      : isFilled && isFaceVerified
        ? isDark
          ? ['rgba(12, 41, 33, 0.94)', 'rgba(15, 32, 46, 0.94)']
          : ['rgba(236, 253, 245, 0.97)', 'rgba(255, 255, 255, 0.97)']
        : isFilled
          ? isDark
            ? ['rgba(12, 34, 54, 0.94)', 'rgba(18, 29, 50, 0.94)']
            : ['rgba(240, 249, 255, 0.97)', 'rgba(255, 255, 255, 0.97)']
          : isDark
            ? ['rgba(44, 30, 14, 0.94)', 'rgba(22, 31, 50, 0.94)']
            : ['rgba(255, 249, 237, 0.97)', 'rgba(255, 255, 255, 0.97)'];

  const borderColor = isWeekend
    ? isDark
      ? 'rgba(129, 140, 248, 0.38)'
      : 'rgba(99, 102, 241, 0.34)'
    : nonMasukMeta
      ? `${nonMasukMeta.accent}55`
      : isFilled && isFaceVerified
        ? isDark
          ? 'rgba(52, 211, 153, 0.36)'
          : 'rgba(16, 185, 129, 0.34)'
        : isFilled
          ? isDark
            ? 'rgba(56, 189, 248, 0.42)'
            : 'rgba(14, 165, 233, 0.38)'
          : isDark
            ? 'rgba(251, 191, 36, 0.36)'
            : 'rgba(245, 158, 11, 0.36)';

  const iconGradient: readonly [string, string] = isWeekend
    ? ['#6366F1', '#4338CA']
    : nonMasukMeta
      ? nonMasukMeta.gradient
      : isFilled && isFaceVerified
        ? ['#10B981', '#047857']
        : isFilled
          ? ['#0EA5E9', '#2563EB']
          : ['#F59E0B', '#EA580C'];

  // Interpolations
  const ring1Scale = ring1.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.85] });
  const ring1Opacity = ring1.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.55, 0] });
  const ring2Scale = ring2.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.85] });
  const ring2Opacity = ring2.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.45, 0] });

  const iconTranslateY = iconFloat.interpolate({ inputRange: [0, 1], outputRange: [1.5, -3] });
  const iconScale = iconFloat.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] });
  const iconRotate = iconRock.interpolate({
    inputRange: [-1, 0, 1],
    outputRange: isFilled ? ['-3deg', '0deg', '3deg'] : ['-8deg', '0deg', '8deg'],
  });

  const dotOpacity = liveDot.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] });
  const dotScale = liveDot.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.25] });

  const shimmerTranslateX = shimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-140, cardWidth + 140],
  });

  const gliderWidth = Math.max(64, Math.round(cardWidth * 0.28));
  const scanTranslateX = scanBar.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(20, cardWidth - gliderWidth - 28)],
  });

  const arrowTranslateX = chevronNudge.interpolate({ inputRange: [0, 1], outputRange: [0, 4] });

  const iconBoxSize = isSmallMobile ? 44 : 48;

  return (
    <Animated.View
      onLayout={handleLayout}
      style={[
        styles.wrapper,
        {
          transform: [{ scale: pressScale }],
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityRole="button"
        accessibilityLabel="Absensi hari ini, ketuk untuk membuka laporan absensi"
      >
        <LinearGradient
          colors={cardGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.card,
            {
              borderColor,
              paddingHorizontal: isSmallMobile ? 12 : 16,
              paddingTop: isSmallMobile ? 12 : 14,
              paddingBottom: isSmallMobile ? 11 : 13,
            },
          ]}
        >
          {/* Moving diagonal light-glint shimmer */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.shimmerWrap,
              {
                transform: [{ translateX: shimmerTranslateX }, { skewX: '-22deg' }],
              },
            ]}
          >
            <LinearGradient
              colors={[
                'rgba(255,255,255,0)',
                isDark ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.55)',
                'rgba(255,255,255,0)',
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.shimmerBeam}
            />
          </Animated.View>

          {/* Top meta bar: live status badge + realtime ticking clock */}
          <View style={styles.topRow}>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isWeekend
                    ? isDark
                      ? 'rgba(99, 102, 241, 0.20)'
                      : 'rgba(99, 102, 241, 0.12)'
                    : isFilled
                      ? isDark
                        ? 'rgba(16, 185, 129, 0.18)'
                        : 'rgba(16, 185, 129, 0.13)'
                      : isDark
                        ? 'rgba(245, 158, 11, 0.18)'
                        : 'rgba(245, 158, 11, 0.14)',
                },
              ]}
            >
              <Animated.View
                style={[
                  styles.liveDot,
                  {
                    backgroundColor: accentColor,
                    opacity: dotOpacity,
                    transform: [{ scale: dotScale }],
                  },
                ]}
              />
              <Text
                style={[
                  styles.statusPillText,
                  {
                    color: isDark
                      ? isWeekend
                        ? '#A5B4FC'
                        : isFilled && (isFaceVerified || !isMasukStatus)
                          ? '#6EE7B7'
                          : isFilled
                            ? '#7DD3FC'
                            : '#FCD34D'
                      : accentSecondary,
                  },
                ]}
              >
                {isWeekend
                  ? 'HARI LIBUR • AKHIR PEKAN'
                  : nonMasukMeta
                    ? nonMasukMeta.pill
                    : isFilled && isFaceVerified
                      ? 'ABSENSI TERVERIFIKASI'
                      : isFilled && isMasukStatus
                        ? 'PERLU VERIFIKASI WAJAH'
                        : 'ABSENSI REALTIME'}
              </Text>
            </View>

            <View
              style={[
                styles.clockPill,
                {
                  backgroundColor: isDark ? 'rgba(15, 23, 42, 0.65)' : 'rgba(15, 23, 42, 0.06)',
                  borderColor: isDark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(15, 23, 42, 0.07)',
                },
              ]}
            >
              <Ionicons name="time-outline" size={12} color={accentColor} />
              <Text style={[styles.clockText, { color: theme.text }]}>
                {clock} <Text style={[styles.clockZone, { color: theme.textMuted }]}>WIB</Text>
              </Text>
            </View>
          </View>

          {/* Main content row: radar-animated icon + text + animated chevron */}
          <View style={styles.mainRow}>
            <View style={[styles.radarStage, { width: iconBoxSize + 10, height: iconBoxSize + 10 }]}>
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.radarRing,
                  {
                    width: iconBoxSize,
                    height: iconBoxSize,
                    borderRadius: Math.round(iconBoxSize * 0.34),
                    borderColor: accentColor,
                    opacity: ring1Opacity,
                    transform: [{ scale: ring1Scale }],
                  },
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.radarRing,
                  {
                    width: iconBoxSize,
                    height: iconBoxSize,
                    borderRadius: Math.round(iconBoxSize * 0.34),
                    borderColor: accentColor,
                    opacity: ring2Opacity,
                    transform: [{ scale: ring2Scale }],
                  },
                ]}
              />

              <Animated.View
                style={{
                  transform: [
                    { translateY: iconTranslateY },
                    { scale: iconScale },
                    { rotate: iconRotate },
                  ],
                }}
              >
                <LinearGradient
                  colors={iconGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[
                    styles.iconTile,
                    {
                      width: iconBoxSize,
                      height: iconBoxSize,
                      borderRadius: Math.round(iconBoxSize * 0.32),
                      shadowColor: accentColor,
                    },
                  ]}
                >
                  <View pointerEvents="none" style={styles.iconSpecular} />
                  <MaterialCommunityIcons
                    name={
                      isWeekend
                        ? 'calendar-check'
                        : nonMasukMeta
                          ? nonMasukMeta.icon
                          : isFilled && isFaceVerified
                            ? 'check-decagram'
                            : isFilled
                              ? 'face-recognition'
                              : 'map-marker-radius'
                    }
                    size={isSmallMobile ? 22 : 24}
                    color="#FFFFFF"
                  />
                </LinearGradient>
              </Animated.View>
            </View>

            <View style={styles.infoCol}>
              <View style={styles.titleLine}>
                <Text
                  style={[
                    styles.title,
                    { color: theme.text, fontSize: isSmallMobile ? 13 : isWide ? 15 : 14 },
                  ]}
                  numberOfLines={2}
                >
                  {isWeekend
                    ? 'Libur Akhir Pekan'
                    : nonMasukMeta
                      ? nonMasukMeta.title
                      : isFilled && isFaceVerified
                        ? 'Hadir & Terverifikasi'
                        : isFilled && isMasukStatus
                          ? 'Jam Datang Tercatat'
                          : 'Belum Absen Hari Ini'}
                </Text>
                {isFilled && info.jamRealtime ? (
                  <View
                    style={[
                      styles.jamBadge,
                      {
                        backgroundColor: isFaceVerified
                          ? isDark
                            ? 'rgba(16, 185, 129, 0.22)'
                            : 'rgba(16, 185, 129, 0.14)'
                          : isDark
                            ? 'rgba(14, 165, 233, 0.22)'
                            : 'rgba(14, 165, 233, 0.14)',
                      },
                    ]}
                  >
                    <Ionicons name={isFaceVerified ? 'checkmark' : 'time-outline'} size={11} color={accentColor} />
                    <Text
                      style={[
                        styles.jamBadgeText,
                        { color: isFaceVerified ? (isDark ? '#6EE7B7' : '#047857') : (isDark ? '#7DD3FC' : '#0369A1') },
                      ]}
                    >
                      {info.jamRealtime}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text
                style={[
                  styles.desc,
                  { color: theme.textSecondary, fontSize: isSmallMobile ? 11.5 : 12 },
                ]}
                numberOfLines={2}
              >
                {isWeekend
                  ? 'Setiap Sabtu & Minggu otomatis libur, tidak perlu isi absensi.'
                  : nonMasukMeta
                    ? info.kegiatan || nonMasukMeta.descFallback
                    : isFilled && isFaceVerified
                      ? info.kegiatan ||
                        `Wajah & lokasi terverifikasi${info.faceVerifiedTime ? ` (${info.faceVerifiedTime} WIB)` : ''} — ketuk untuk isi kegiatan.`
                      : isFilled && isMasukStatus
                        ? 'Jam datang sudah aman tercatat. Verifikasi wajah saat sempat di kantor untuk mengesahkan absensi.'
                        : info.geoHint || 'GPS mendeteksi otomatis saat Anda tiba di area lokasi magang.'}
              </Text>

              {needsFaceVerify && onVerifyFace ? (
                <Pressable
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    onVerifyFace();
                  }}
                  style={({ pressed }) => [
                    styles.verifyFacePillBtn,
                    {
                      backgroundColor: isFilled ? '#0284C7' : '#2563EB',
                      opacity: pressed ? 0.86 : 1,
                    },
                  ]}
                >
                  <Ionicons name="scan" size={13} color="#FFFFFF" />
                  <Text style={styles.verifyFacePillText}>
                    {isFilled ? 'Verifikasi Wajah Absensi Sekarang' : 'Verifikasi Wajah di Kantor'}
                  </Text>
                </Pressable>
              ) : (
                <View style={styles.actionRow}>
                  <Text
                    style={[
                      styles.actionText,
                      { color: isWeekend ? accentColor : isFilled ? (needsActivity ? '#059669' : theme.success) : theme.primary },
                    ]}
                  >
                    {isWeekend
                      ? 'Lihat rekap absensi'
                      : isFilled
                        ? needsActivity
                          ? 'Lengkapi kegiatan sekarang'
                          : 'Lihat detail absensi'
                        : 'Buka Laporan Absensi'}
                  </Text>
                  <Animated.View style={{ transform: [{ translateX: arrowTranslateX }] }}>
                    <Ionicons
                      name="arrow-forward"
                      size={13}
                      color={isWeekend ? accentColor : isFilled ? (needsActivity ? '#059669' : theme.success) : theme.primary}
                    />
                  </Animated.View>
                </View>
              )}
            </View>

            <Animated.View
              style={[
                styles.chevronCircle,
                {
                  backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15, 23, 42, 0.05)',
                  transform: [{ translateX: arrowTranslateX }],
                },
              ]}
            >
              <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
            </Animated.View>
          </View>

          {/* Animated bottom radar / completion bar */}
          <View
            style={[
              styles.progressTrack,
              {
                backgroundColor: isDark
                  ? 'rgba(255, 255, 255, 0.08)'
                  : 'rgba(15, 23, 42, 0.07)',
              },
            ]}
          >
            {isFilled ? (
              <LinearGradient
                colors={['#10B981', '#34D399', '#059669']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.progressFillFull}
              >
                <Animated.View
                  style={[
                    styles.progressHighlight,
                    {
                      width: gliderWidth,
                      transform: [{ translateX: scanTranslateX }],
                    },
                  ]}
                />
              </LinearGradient>
            ) : (
              <Animated.View
                style={[
                  styles.scanGliderWrap,
                  {
                    width: gliderWidth,
                    transform: [{ translateX: scanTranslateX }],
                  },
                ]}
              >
                <LinearGradient
                  colors={['rgba(245, 158, 11, 0.25)', '#F59E0B', '#EA580C', 'rgba(234, 88, 12, 0.25)']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.scanGlider}
                />
              </Animated.View>
            )}
          </View>
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  card: {
    borderRadius: 20,
    borderWidth: 1.25,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 6,
  },
  shimmerWrap: {
    position: 'absolute',
    top: -20,
    bottom: -20,
    width: 96,
    zIndex: 1,
  },
  shimmerBeam: {
    flex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    flexWrap: 'wrap',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  clockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  clockText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  clockZone: {
    fontSize: 9.5,
    fontWeight: '600',
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  radarStage: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  radarRing: {
    position: 'absolute',
    borderWidth: 2,
  },
  iconTile: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 5,
  },
  iconSpecular: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  title: {
    fontWeight: '800',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  jamBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  jamBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  desc: {
    marginTop: 3,
    lineHeight: 16.5,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 5,
  },
  actionText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  verifyFacePillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    marginTop: 7,
  },
  verifyFacePillText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
  chevronCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    height: 4,
    borderRadius: 999,
    marginTop: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  progressFillFull: {
    flex: 1,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressHighlight: {
    height: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
    borderRadius: 999,
  },
  scanGliderWrap: {
    height: '100%',
    borderRadius: 999,
    overflow: 'hidden',
  },
  scanGlider: {
    flex: 1,
    borderRadius: 999,
  },
});
