import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import HomeScreen from '../screens/HomeScreen';
import SuratMasukScreen from '../screens/SuratMasukScreen';
import SuratKeluarScreen from '../screens/SuratKeluarScreen';
import SuratApprovedScreen from '../screens/SuratApprovedScreen';
import DraftScreen from '../screens/DraftScreen';
import RapatScreen from '../screens/RapatScreen';
import PekerjaanScreen from '../screens/PekerjaanScreen';
import NotifikasiScreen from '../screens/NotifikasiScreen';
import ProfilScreen from '../screens/ProfilScreen';
import PdfScreen from '../screens/PdfScreen';
import LaporanExcelScreen from '../screens/LaporanExcelScreen';
import AdminScreen from '../screens/AdminScreen';

export type RootStackParamList = {
  HomeTabs: undefined;
  SuratMasuk: undefined;
  SuratKeluar: undefined;
  SuratApproved: undefined;
  Draft: undefined;
  Rapat: undefined;
  Pekerjaan: undefined;
  Pdf: undefined;
  LaporanExcel: undefined;
  Admin: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator();

type TabVisualConfig = {
  activeIcon: keyof typeof MaterialCommunityIcons.glyphMap;
  inactiveIcon: keyof typeof MaterialCommunityIcons.glyphMap;
  gradient: readonly [string, string];
  shadow: string;
  activeLabelLight: string;
  activeLabelDark: string;
};

const TAB_VISUALS: Record<string, TabVisualConfig> = {
  BerandaTab: {
    activeIcon: 'home-variant',
    inactiveIcon: 'home-variant-outline',
    gradient: ['#3B82F6', '#1D4ED8'],
    shadow: '#2563EB',
    activeLabelLight: '#2563EB',
    activeLabelDark: '#60A5FA',
  },
  HistoryTab: {
    activeIcon: 'clock-time-four',
    inactiveIcon: 'clock-time-four-outline',
    gradient: ['#10B981', '#059669'],
    shadow: '#059669',
    activeLabelLight: '#059669',
    activeLabelDark: '#34D399',
  },
  ProfilTab: {
    activeIcon: 'account-circle',
    inactiveIcon: 'account-circle-outline',
    gradient: ['#6366F1', '#4F46E5'],
    shadow: '#4F46E5',
    activeLabelLight: '#4F46E5',
    activeLabelDark: '#818CF8',
  },
};

function HomeTabs() {
  const { theme, isDark } = useThemeMode();
  const { width, isWide, contentMaxWidth } = useResponsive();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 10);
  const wideHorizontalPad = isWide ? Math.max(0, Math.floor((width - contentMaxWidth) / 2)) : 0;

  return (
    <Tab.Navigator
      screenOptions={({ route }) => {
        const visual = TAB_VISUALS[route.name] ?? TAB_VISUALS.BerandaTab;
        const activeTint = isDark ? visual.activeLabelDark : visual.activeLabelLight;

        return {
          tabBarIcon: ({ focused }) => {
            if (focused) {
              return (
                <LinearGradient
                  colors={visual.gradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[
                    tabStyles.activePill,
                    { shadowColor: visual.shadow },
                  ]}
                >
                  <View pointerEvents="none" style={tabStyles.pillSpecular} />
                  <MaterialCommunityIcons name={visual.activeIcon} size={21} color="#FFFFFF" />
                </LinearGradient>
              );
            }
            return (
              <View style={tabStyles.inactiveWrap}>
                <MaterialCommunityIcons
                  name={visual.inactiveIcon}
                  size={22}
                  color={theme.textMuted}
                />
              </View>
            );
          },
          tabBarActiveTintColor: activeTint,
          tabBarInactiveTintColor: theme.textMuted,
          headerShown: false,
          tabBarIconStyle: {
            width: 54,
            height: 32,
            marginBottom: 2,
          },
          tabBarStyle: {
            backgroundColor: theme.surface,
            borderTopWidth: 1,
            borderTopColor: theme.cardBorder,
            borderTopLeftRadius: isWide ? 0 : 22,
            borderTopRightRadius: isWide ? 0 : 22,
            height: 70 + bottomInset,
            paddingTop: 6,
            paddingBottom: bottomInset + 2,
            paddingHorizontal: wideHorizontalPad,
            shadowColor: '#0F172A',
            shadowOffset: { width: 0, height: -4 },
            shadowOpacity: isDark ? 0.28 : 0.08,
            shadowRadius: 16,
            elevation: 14,
          },
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: '700',
            lineHeight: 15,
            marginTop: 2,
            letterSpacing: 0.1,
          },
        };
      }}
    >
      <Tab.Screen name="BerandaTab" component={HomeScreen} options={{ tabBarLabel: 'Beranda' }} />
      <Tab.Screen name="HistoryTab" component={NotifikasiScreen} options={{ tabBarLabel: 'History' }} />
      <Tab.Screen name="ProfilTab" component={ProfilScreen} options={{ tabBarLabel: 'Profil' }} />
    </Tab.Navigator>
  );
}

const tabStyles = StyleSheet.create({
  activePill: {
    width: 48,
    height: 32,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.34,
    shadowRadius: 8,
    elevation: 6,
  },
  pillSpecular: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderTopColor: 'rgba(255, 255, 255, 0.5)',
  },
  inactiveWrap: {
    width: 48,
    height: 32,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default function AppNavigator() {
  const { isDark, theme } = useThemeMode();
  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: theme.primary,
        background: theme.background,
        card: theme.surface,
        text: theme.text,
        border: theme.border,
        notification: theme.danger,
      },
    };
  }, [isDark, theme]);

  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="HomeTabs" component={HomeTabs} />
        <Stack.Screen name="SuratMasuk" component={SuratMasukScreen} />
        <Stack.Screen name="SuratKeluar" component={SuratKeluarScreen} />
        <Stack.Screen name="SuratApproved" component={SuratApprovedScreen} />
        <Stack.Screen name="Draft" component={DraftScreen} />
        <Stack.Screen name="Rapat" component={RapatScreen} />
        <Stack.Screen name="Pekerjaan" component={PekerjaanScreen} />
        <Stack.Screen name="Pdf" component={PdfScreen} />
        <Stack.Screen name="LaporanExcel" component={LaporanExcelScreen} />
        <Stack.Screen name="Admin" component={AdminScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
