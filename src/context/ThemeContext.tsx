import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const THEME_KEY = 'user_theme_mode';

export interface ThemeColors {
  isDark: boolean;
  primary: string;
  primaryDark: string;
  primarySoft: string;
  background: string;
  surface: string;
  surfaceElevated: string;
  card: string;
  cardBorder: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  success: string;
  warning: string;
  danger: string;
  inputBg: string;
  headerOverlay: string;
}

const lightTheme: ThemeColors = {
  isDark: false,
  primary: '#2563EB',
  primaryDark: '#1D4ED8',
  primarySoft: '#EBF2FF',
  background: '#F1F5FB',
  surface: '#FFFFFF',
  surfaceElevated: '#F8FAFF',
  card: '#FFFFFF',
  cardBorder: 'rgba(15, 23, 42, 0.06)',
  text: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#94A3B8',
  border: '#E2E8F0',
  success: '#10B981',
  warning: '#F59E0B',
  danger: '#EF4444',
  inputBg: '#FFFFFF',
  headerOverlay: 'rgba(15, 39, 89, 0.35)',
};

const darkTheme: ThemeColors = {
  isDark: true,
  primary: '#3B82F6',
  primaryDark: '#1D4ED8',
  primarySoft: '#1E293B',
  background: '#0B1120',
  surface: '#141E33',
  surfaceElevated: '#1C2942',
  card: '#162033',
  cardBorder: 'rgba(148, 163, 184, 0.14)',
  text: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  border: '#25334D',
  success: '#34D399',
  warning: '#FBBF24',
  danger: '#F87171',
  inputBg: '#0F172A',
  headerOverlay: 'rgba(0, 0, 0, 0.65)',
};

interface ThemeContextType {
  isDark: boolean;
  theme: ThemeColors;
  toggleTheme: () => void;
  setDarkMode: (val: boolean) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  isDark: false,
  theme: lightTheme,
  toggleTheme: () => {},
  setDarkMode: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [manualPref, setManualPref] = useState<'dark' | 'light' | null>(null);
  const [isDark, setIsDark] = useState<boolean>(systemScheme === 'dark');
  const userToggledRef = useRef(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_KEY)
      .then((saved) => {
        if (!active || userToggledRef.current) return;
        if (saved === 'dark' || saved === 'light') {
          setManualPref(saved);
          setIsDark(saved === 'dark');
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Dark mode otomatis: ikut pengaturan sistem selama user belum memilih manual
  useEffect(() => {
    if (manualPref === null) {
      setIsDark(systemScheme === 'dark');
    }
  }, [systemScheme, manualPref]);

  const toggleTheme = () => {
    userToggledRef.current = true;
    const next = !isDark;
    setIsDark(next);
    setManualPref(next ? 'dark' : 'light');
    AsyncStorage.setItem(THEME_KEY, next ? 'dark' : 'light').catch(() => {});
  };

  const setDarkMode = (val: boolean) => {
    userToggledRef.current = true;
    setIsDark(val);
    setManualPref(val ? 'dark' : 'light');
    AsyncStorage.setItem(THEME_KEY, val ? 'dark' : 'light').catch(() => {});
  };

  const theme = isDark ? darkTheme : lightTheme;

  return (
    <ThemeContext.Provider value={{ isDark, theme, toggleTheme, setDarkMode }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useThemeMode() {
  return useContext(ThemeContext);
}
