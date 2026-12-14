import React, { useEffect, useState } from 'react';
import { PaperProvider, MD3LightTheme, MD3DarkTheme } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import AppNavigator from './src/navigation/AppNavigator';
import { ThemeProvider, useThemeMode } from './src/context/ThemeContext';
import LoginScreen from './src/screens/LoginScreen';
import { getStoredUser, onLogoutEvent, GoogleUser } from './src/lib/auth';

function AuthenticatedApp() {
  const { isDark, theme } = useThemeMode();

  const paperTheme = {
    ...(isDark ? MD3DarkTheme : MD3LightTheme),
    colors: {
      ...(isDark ? MD3DarkTheme.colors : MD3LightTheme.colors),
      primary: theme.primary,
      secondary: theme.primaryDark,
      background: theme.background,
      surface: theme.surface,
      text: theme.text,
      outline: theme.border,
    },
  };

  return (
    <PaperProvider theme={paperTheme}>
      <AppNavigator />
      <StatusBar style={isDark ? 'light' : 'dark'} />
    </PaperProvider>
  );
}

function AuthGate() {
  const { isDark } = useThemeMode();
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    (async () => {
      const stored = await getStoredUser();
      if (stored) setUser(stored);
      setChecked(true);
    })();
    const unsub = onLogoutEvent(() => setUser(null));
    return unsub;
  }, []);

  if (!checked) return null;
  if (!user) {
    return (
      <PaperProvider theme={isDark ? MD3DarkTheme : MD3LightTheme}>
        <LoginScreen onLogin={(u) => setUser(u)} />
      </PaperProvider>
    );
  }
  return <AuthenticatedApp key={user.sub} />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthGate />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
