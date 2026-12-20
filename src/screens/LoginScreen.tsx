import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as GoogleSignIn from '@react-native-google-signin/google-signin';
import { useResponsive } from '../lib/responsive';
import { showAlert } from '../lib/alert';
import {
  GOOGLE_WEB_CLIENT_ID,
  getStoredUser,
  GoogleUser,
  PendingFaceAuth,
  loginWithEmail,
  registerWithEmail,
  verifyIdTokenWithServer,
} from '../lib/auth';
import FaceVerificationScreen from './FaceVerificationScreen';

const GOOGLE_CONFIGURED =
  GOOGLE_WEB_CLIENT_ID.length > 20 && !GOOGLE_WEB_CLIENT_ID.startsWith('GANTI_');

type GsiApi = {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (response: { credential?: string }) => void;
        auto_select?: boolean;
        cancel_on_tap_outside?: boolean;
      }) => void;
      renderButton: (
        element: HTMLDivElement,
        options: { theme: string; size: string; text: string; shape: string; width: number }
      ) => void;
    };
  };
};

const SKY_TOP = '#9DD3F0';
const SKY_BOTTOM = '#DFF0F8';
const INPUT_BG = '#EFF2F6';
const SOFT_BLUE = '#7DB9E8';

function detectInAppBrowser(): { name: string; isAndroid: boolean } | null {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  if (/Instagram/i.test(ua)) return { name: 'Instagram', isAndroid };
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return { name: 'Facebook', isAndroid };
  if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) return { name: 'TikTok', isAndroid };
  if (/Line\//i.test(ua)) return { name: 'LINE', isAndroid };
  if (/Twitter|X-App/i.test(ua)) return { name: 'X / Twitter', isAndroid };
  if (/; wv\)/i.test(ua) && isAndroid) return { name: 'browser aplikasi', isAndroid: true };
  return null;
}

/** Login screen styled after the sky-gradient reference card; auth flow stays unchanged. */
export default function LoginScreen({ onLogin }: { onLogin: (user: GoogleUser) => void }) {
  const { width, height } = useWindowDimensions();
  const { horizontalPadding } = useResponsive();
  const wide = width >= 700;
  const isLocalPreview =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const inAppBrowser = detectInAppBrowser();

  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gsiReady, setGsiReady] = useState(false);
  const [gsiFailed, setGsiFailed] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [pendingFace, setPendingFace] = useState<PendingFaceAuth | null>(null);
  const gsiRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const enterAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const authLock = useRef(false);

  useEffect(() => {
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      window.location.hostname === 'www.pkljaya.my.id'
    ) {
      window.location.replace(
        `https://pkljaya.my.id${window.location.pathname}${window.location.search}${window.location.hash}`
      );
      return;
    }
    mountedRef.current = true;
    getStoredUser().then((user) => {
      if (mountedRef.current && user) onLogin(user);
    });
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 520,
      useNativeDriver: true,
    }).start();
    return () => {
      mountedRef.current = false;
    };
  }, [enterAnim, onLogin]);

  const changeTab = (next: 'login' | 'register') => {
    if (next === tab) return;
    setError('');
    Animated.sequence([
      Animated.timing(fadeAnim, { toValue: 0.3, duration: 110, useNativeDriver: true }),
      Animated.timing(fadeAnim, { toValue: 1, duration: 240, useNativeDriver: true }),
    ]).start();
    setTab(next);
  };

  const completeGoogleLogin = async (idToken: string) => {
    if (authLock.current) return;
    authLock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await verifyIdTokenWithServer(idToken);
      if (!result.ok) {
        setError(result.error || 'Verifikasi Google gagal. Coba lagi.');
        return;
      }
      if (result.pendingFace) {
        setPendingFace(result.pendingFace);
        return;
      }
      if (!result.session) {
        setError('Verifikasi Google gagal. Coba lagi.');
        return;
      }
      onLogin(result.session.user);
    } catch (e: any) {
      setError(e?.message || 'Login Google gagal.');
    } finally {
      authLock.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || !GOOGLE_CONFIGURED || isLocalPreview || inAppBrowser || pendingFace) return;
    let cancelled = false;
    setGsiFailed(false);
    const renderGsi = () => {
      const google = (window as any).google as GsiApi | undefined;
      if (!google?.accounts?.id || cancelled) return;
      google.accounts.id.initialize({
        client_id: GOOGLE_WEB_CLIENT_ID,
        callback: ({ credential }) => {
          if (credential) void completeGoogleLogin(credential);
        },
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      setGsiReady(true);
      setGsiFailed(false);
      if (gsiRef.current) {
        google.accounts.id.renderButton(gsiRef.current, {
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'pill',
          width: Math.min(320, Math.max(220, width - 48)),
        });
      }
    };
    const handleGsiError = () => {
      if (!cancelled) setGsiFailed(true);
    };

    let targetScript: HTMLScriptElement | null = document.getElementById('gsi-script') as HTMLScriptElement | null;
    if ((window as any).google?.accounts?.id) {
      renderGsi();
    } else if (targetScript) {
      targetScript.addEventListener('load', renderGsi);
      targetScript.addEventListener('error', handleGsiError);
    } else {
      const script = document.createElement('script');
      script.id = 'gsi-script';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.addEventListener('load', renderGsi);
      script.addEventListener('error', handleGsiError);
      document.head.appendChild(script);
      targetScript = script;
    }
    return () => {
      cancelled = true;
      if (targetScript) {
        targetScript.removeEventListener('load', renderGsi);
        targetScript.removeEventListener('error', handleGsiError);
      }
    };
  }, [width, pendingFace]);

  useEffect(() => {
    if (Platform.OS === 'web' || !GOOGLE_CONFIGURED) return;
    GoogleSignIn.GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
  }, []);

  const handleGoogleLogin = async () => {
    if (!GOOGLE_CONFIGURED) {
      setError('Login Google belum dikonfigurasi. Gunakan email untuk masuk.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await GoogleSignIn.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const result = await GoogleSignIn.GoogleSignin.signIn();
      const token = (result as any)?.data?.idToken ?? (result as any)?.idToken;
      if (!token) {
        setError('Token Google tidak diterima. Periksa konfigurasi APK.');
        return;
      }
      await completeGoogleLogin(token);
    } catch (e: any) {
      setError(e?.message || 'Login Google gagal.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async () => {
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    if (tab === 'register') {
      if (!name.trim()) return setError('Nama wajib diisi.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return setError('Format email tidak valid.');
    } else if (!cleanEmail) {
      return setError('Email atau username wajib diisi.');
    }
    if (password.length < 6) return setError('Password minimal 6 karakter.');
    setBusy(true);
    try {
      const result =
        tab === 'register'
          ? await registerWithEmail(cleanEmail, password, name.trim())
          : await loginWithEmail(cleanEmail, password);
      if (!result.ok) {
        setError(result.error || 'Email atau password tidak sesuai.');
        return;
      }
      if (result.pendingFace) {
        setPendingFace(result.pendingFace);
        return;
      }
      if (!result.session) {
        setError(result.error || 'Email atau password tidak sesuai.');
        return;
      }
      onLogin(result.session.user);
    } catch (e: any) {
      setError(e?.message || 'Tidak dapat menghubungi server.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenInChrome = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const host = window.location.hostname === 'www.pkljaya.my.id' ? 'pkljaya.my.id' : window.location.host;
    const path = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const intentUrl = `intent://${host}${path}#Intent;scheme=https;package=com.android.chrome;end`;
    window.location.href = intentUrl;
  };

  const handleCopyLink = async () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const canonicalUrl =
      window.location.hostname === 'www.pkljaya.my.id'
        ? `https://pkljaya.my.id${window.location.pathname}${window.location.search}`
        : window.location.href;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(canonicalUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = canonicalUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedLink(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedLink(false);
      }, 2500);
    } catch {
      showAlert('Salin Link', `Salin manual link ini lalu buka di Chrome:\n${canonicalUrl}`);
    }
  };

  if (pendingFace) {
    return (
      <FaceVerificationScreen
        pending={pendingFace}
        onSuccess={(verifiedUser) => {
          setPendingFace(null);
          onLogin(verifiedUser);
        }}
        onCancel={() => {
          setPendingFace(null);
          setError('');
        }}
      />
    );
  }

  const isRegister = tab === 'register';
  const cardMaxWidth = Math.min(width - horizontalPadding * 2, wide ? 420 : 460);

  return (
    <LinearGradient colors={[SKY_TOP, SKY_BOTTOM]} style={styles.gradient}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={[styles.scroll, { minHeight: Math.max(height, 620) }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Animated.View
              style={[
                styles.header,
                {
                  opacity: enterAnim,
                  transform: [{ translateY: enterAnim.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
                },
              ]}
            >
              <View style={styles.logoCircle}>
                <Ionicons name="school" size={26} color={SOFT_BLUE} />
              </View>
              <Text style={styles.headerTitle}>PKL JAYA</Text>
              <Text style={styles.headerSubtitle}>Laporan Kegiatan Harian Magang</Text>
            </Animated.View>

            <Animated.View
              style={[
                styles.card,
                {
                  width: cardMaxWidth,
                  opacity: enterAnim,
                  transform: [{ translateY: enterAnim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
                },
              ]}
            >
              <View style={styles.tabRow}>
                <Pressable
                  style={[styles.tabButton, tab === 'login' && styles.tabActive]}
                  onPress={() => changeTab('login')}
                >
                  <Text style={[styles.tabText, tab === 'login' && styles.tabTextActive]}>Masuk</Text>
                </Pressable>
                <Pressable
                  style={[styles.tabButton, tab === 'register' && styles.tabActive]}
                  onPress={() => changeTab('register')}
                >
                  <Text style={[styles.tabText, tab === 'register' && styles.tabTextActive]}>Daftar</Text>
                </Pressable>
              </View>

              <Animated.View style={{ opacity: fadeAnim }}>
                <Text style={[styles.formHeading, { color: '#1F2029' }]}>
                  {isRegister ? 'Selamat Datang!' : 'Welcome Back!'}
                </Text>
                <Text style={styles.formHint}>
                  {isRegister
                    ? 'Buat akun untuk mulai menyimpan laporan Anda.'
                    : 'Masuk untuk melanjutkan ke laporan magang.'}
                </Text>

                {isRegister && (
                  <>
                    <Text style={styles.label}>Nama Lengkap</Text>
                    <View style={styles.inputBox}>
                      <TextInput
                        style={styles.input}
                        value={name}
                        onChangeText={setName}
                        placeholder="Nama Anda"
                        placeholderTextColor="#9AA3AF"
                        autoCapitalize="words"
                        autoComplete="name"
                      />
                      <Ionicons name="person-outline" size={18} color="#9AA3AF" />
                    </View>
                  </>
                )}

                <Text style={styles.label}>{tab === 'register' ? 'Email' : 'Email / Username'}</Text>
                <View style={styles.inputBox}>
                  <TextInput
                    style={styles.input}
                    value={email}
                    onChangeText={setEmail}
                    placeholder={tab === 'register' ? 'nama@email.com' : 'nama@email.com atau admin'}
                    placeholderTextColor="#9AA3AF"
                    keyboardType={tab === 'register' ? 'email-address' : 'default'}
                    autoCapitalize="none"
                    autoComplete={tab === 'register' ? 'email' : 'username'}
                  />
                  <Ionicons name="person-circle-outline" size={18} color="#9AA3AF" />
                </View>

                <Text style={styles.label}>Password</Text>
                <View style={styles.inputBox}>
                  <TextInput
                    style={styles.input}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Minimal 6 karakter"
                    placeholderTextColor="#9AA3AF"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    onSubmitEditing={handleEmailSubmit}
                  />
                  <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={10}>
                    <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color="#9AA3AF" />
                  </Pressable>
                </View>

                {!!error && (
                  <View style={styles.errorRow}>
                    <Ionicons name="alert-circle-outline" size={15} color="#E14D4D" />
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                )}

                <Pressable
                  disabled={busy}
                  style={({ pressed }) => [styles.submitButton, pressed && { opacity: 0.85 }]}
                  onPress={handleEmailSubmit}
                >
                  <Text style={styles.submitText}>
                    {busy ? 'Memproses…' : isRegister ? 'Daftar Sekarang' : 'Masuk'}
                  </Text>
                </Pressable>

                <View style={styles.orRow}>
                  <View style={styles.orLine} />
                  <Text style={styles.orText}>{isLocalPreview ? 'preview lokal' : 'atau'}</Text>
                  <View style={styles.orLine} />
                </View>

                {isLocalPreview ? (
                  <View style={styles.localBox}>
                    <Text style={styles.hintText}>
                      Mode preview lokal: gunakan Email &amp; Password di atas untuk masuk.
                    </Text>
                  </View>
                ) : Platform.OS === 'web' && inAppBrowser ? (
                  <View style={styles.inAppBox}>
                    <View style={styles.inAppHeader}>
                      <Ionicons name="warning-outline" size={18} color="#B45309" />
                      <Text style={styles.inAppTitle}>
                        Dibuka di browser {inAppBrowser.name}
                      </Text>
                    </View>
                    <Text style={styles.inAppDesc}>
                      Login Google diblokir di browser bawaan {inAppBrowser.name}. Buka halaman ini di Chrome/Safari untuk login Google, atau gunakan Email & Password di atas.
                    </Text>
                    <View style={styles.inAppActions}>
                      {inAppBrowser.isAndroid && (
                        <Pressable
                          style={({ pressed }) => [styles.inAppPrimaryBtn, pressed && { opacity: 0.85 }]}
                          onPress={handleOpenInChrome}
                        >
                          <Ionicons name="open-outline" size={15} color="#fff" />
                          <Text style={styles.inAppPrimaryText}>Buka di Chrome</Text>
                        </Pressable>
                      )}
                      <Pressable
                        style={({ pressed }) => [styles.inAppSecondaryBtn, pressed && { opacity: 0.85 }]}
                        onPress={handleCopyLink}
                      >
                        <Ionicons name={copiedLink ? 'checkmark-outline' : 'copy-outline'} size={15} color="#92400E" />
                        <Text style={styles.inAppSecondaryText}>
                          {copiedLink ? 'Link Tersalin!' : 'Salin Link'}
                        </Text>
                      </Pressable>
                    </View>
                    <Text style={styles.inAppTip}>
                      Tips: Ketuk titik tiga (⋮) di pojok kanan atas → "Buka di browser eksternal".
                    </Text>
                  </View>
                ) : Platform.OS === 'web' ? (
                  <View style={styles.gsiWrap}>
                    <div ref={(el: HTMLDivElement | null) => { gsiRef.current = el; }} style={styles.gsiTarget as any} />
                    {!gsiReady && (
                      <Text style={styles.hintText}>
                        {gsiFailed
                          ? 'Google Sign-In gagal dimuat (periksa koneksi). Gunakan Email & Password di atas.'
                          : 'Menyiapkan Google Sign-In…'}
                      </Text>
                    )}
                  </View>
                ) : (
                  <Pressable
                    disabled={busy}
                    style={({ pressed }) => [styles.googleButton, pressed && { opacity: 0.85 }]}
                    onPress={handleGoogleLogin}
                  >
                    <Ionicons name="logo-google" size={17} color="#fff" />
                    <Text style={styles.googleButtonText}>Masuk dengan Google</Text>
                  </Pressable>
                )}
                {!GOOGLE_CONFIGURED && !isLocalPreview && (
                  <Text style={[styles.hintText, { color: '#E14D4D' }]}>Google Sign-In belum dikonfigurasi.</Text>
                )}
              </Animated.View>
            </Animated.View>

            <Text style={styles.footer}>Akun dan laporan Anda tersimpan secara pribadi.</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  gradient: { flex: 1 },
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  header: { alignItems: 'center', marginBottom: 22 },
  logoCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    elevation: 3,
    shadowColor: '#2C6E9E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
  },
  headerTitle: { color: '#fff', fontSize: 26, fontWeight: '800', letterSpacing: 1.5 },
  headerSubtitle: { color: 'rgba(255,255,255,0.92)', fontSize: 12.5, marginTop: 4, fontWeight: '500' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 24,
    padding: 24,
    elevation: 6,
    shadowColor: '#2C6E9E',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 26,
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#F2F5F9',
    borderRadius: 14,
    padding: 4,
    marginBottom: 20,
  },
  tabButton: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabActive: {
    backgroundColor: '#fff',
    elevation: 2,
    shadowColor: '#2C6E9E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
  },
  tabText: { fontSize: 13.5, fontWeight: '600', color: '#8A93A3' },
  tabTextActive: { color: SOFT_BLUE, fontWeight: '700' },
  formHeading: { fontSize: 21, fontWeight: '800', textAlign: 'center' },
  formHint: { fontSize: 12, color: '#8A93A3', textAlign: 'center', marginTop: 4, marginBottom: 14, lineHeight: 17 },
  label: { fontSize: 12, fontWeight: '600', color: '#3C4350', marginBottom: 6, marginTop: 12 },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: INPUT_BG,
    borderRadius: 11,
    paddingHorizontal: 14,
    height: 47,
    gap: 10,
  },
  input: { flex: 1, minWidth: 0, fontSize: 14.5, color: '#1F2029', paddingVertical: 0 },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 },
  errorText: { flex: 1, color: '#E14D4D', fontSize: 12, lineHeight: 17 },
  submitButton: {
    marginTop: 18,
    height: 48,
    borderRadius: 24,
    backgroundColor: SOFT_BLUE,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    shadowColor: SOFT_BLUE,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  submitText: { color: '#fff', fontSize: 15, fontWeight: '700', letterSpacing: 0.3 },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 16 },
  orLine: { flex: 1, height: 1, backgroundColor: '#E4E9F0' },
  orText: { color: '#9AA3AF', fontSize: 11 },
  gsiWrap: { alignItems: 'center', minHeight: 44 },
  gsiTarget: { width: '100%', maxWidth: 320, minHeight: 44 } as any,
  googleButton: {
    height: 46,
    borderRadius: 23,
    backgroundColor: '#4285F4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  localBox: {
    width: '100%',
    gap: 6,
  },
  adminPreviewBtn: {
    height: 46,
    borderRadius: 23,
    backgroundColor: '#6D28D9',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 3,
    shadowColor: '#6D28D9',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  googleButtonText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  inAppBox: {
    width: '100%',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  inAppHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inAppTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
  },
  inAppDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: '#78350F',
  },
  inAppActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  inAppPrimaryBtn: {
    flex: 1,
    minWidth: 130,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  inAppPrimaryText: {
    color: '#fff',
    fontSize: 12.5,
    fontWeight: '700',
  },
  inAppSecondaryBtn: {
    flex: 1,
    minWidth: 110,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  inAppSecondaryText: {
    color: '#92400E',
    fontSize: 12.5,
    fontWeight: '700',
  },
  inAppTip: {
    fontSize: 11,
    lineHeight: 15,
    color: '#92400E',
  },
  hintText: { fontSize: 11, color: '#9AA3AF', textAlign: 'center', marginTop: 8 },
  footer: { color: 'rgba(255,255,255,0.85)', fontSize: 11, marginTop: 18, textAlign: 'center' },
});
