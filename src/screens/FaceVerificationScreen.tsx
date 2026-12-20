import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as ImageManipulator from 'expo-image-manipulator';
import {
  AttendanceFaceVerifyResult,
  GoogleUser,
  PendingFaceAuth,
  submitFaceAuth,
  verifyAttendanceWithFace,
} from '../lib/auth';
import { getLocationPositionSafe, todayISO } from '../lib/geofence';

interface Props {
  pending: PendingFaceAuth;
  onSuccess: (user: GoogleUser) => void;
  onAttendanceVerified?: (res: AttendanceFaceVerifyResult) => void;
  onCancel: () => void;
}

type ScanPhase =
  | 'init'
  | 'ready'
  | 'scanning'
  | 'retry_wait'
  | 'paused'
  | 'rejected'
  | 'unlocked';

const TICK_COUNT = 48;
const RING_SIZE = 286;
const CAMERA_SIZE = 240;
const AUTO_RETRY_LIMIT = 3;

const RETRYABLE_CODES = new Set([
  'NO_FACE',
  'FACE_TOO_SMALL',
  'LOW_QUALITY',
  'MULTIPLE_FACES',
  'STATIC_FRAME',
  'LIVENESS_MISMATCH',
]);

function triggerHaptic(kind: 'light' | 'success' | 'error') {
  if (Platform.OS === 'web') return;
  try {
    if (kind === 'success') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } else if (kind === 'error') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } else {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  } catch {}
}

export default function FaceVerificationScreen({
  pending,
  onSuccess,
  onAttendanceVerified,
  onCancel,
}: Props) {
  const [activeMode, setActiveMode] = useState<PendingFaceAuth['mode']>(pending.mode);
  const isEnroll = activeMode === 'enroll' || activeMode === 'session_enroll';
  const isAddAlt = activeMode === 'add_appearance';
  const isAttendance = activeMode === 'attendance_verify';
  const continueAttendanceAfterEnrollRef = useRef(false);

  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<ScanPhase>('init');
  const [headline, setHeadline] = useState(
    pending.mode === 'attendance_verify'
      ? 'Menyiapkan Verifikasi Absensi...'
      : pending.mode === 'add_appearance'
        ? 'Menyiapkan Tampilan Alternatif...'
        : pending.mode === 'enroll' || pending.mode === 'session_enroll'
          ? 'Menyiapkan pendaftaran Face ID...'
          : 'Menyiapkan pemindai wajah...'
  );
  const [subHint, setSubHint] = useState(
    pending.mode === 'attendance_verify'
      ? 'Mengecek lokasi kantor & memindai wajah Anda. Jam kedatangan pertama tetap tersimpan.'
      : 'Arahkan wajah ke dalam lingkaran. Kacamata, topi, atau hijab tetap dikenali selama wajah tidak tertutup penuh.'
  );
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'checking' | 'ready' | 'error'>('idle');
  const [gpsLabel, setGpsLabel] = useState('');
  const gpsCoordsRef = useRef<{ latitude: number; longitude: number; accuracy?: number } | null>(null);
  const gpsPromiseRef = useRef<Promise<{ latitude: number; longitude: number; accuracy?: number } | null> | null>(null);
  const [progressRatio, setProgressRatio] = useState(0); // 0..1
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [camMountKey, setCamMountKey] = useState(0);
  const [sweepIndex, setSweepIndex] = useState(0);

  const videoRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const webCamSessionRef = useRef(0);
  const askedPermissionRef = useRef(false);
  const nativeCamRef = useRef<CameraView | null>(null);
  const mountedRef = useRef(true);
  const scanningLockRef = useRef(false);
  const autoRetryCountRef = useRef(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    setActiveMode(pending.mode);
  }, [pending.mode]);

  // Animasi Lockscreen Face ID: shake saat ditolak, sweep garis pindai, dan pop saat terbuka
  const shakeAnim = useRef(new Animated.Value(0)).current;
  const scanLineAnim = useRef(new Animated.Value(0)).current;
  const unlockScaleAnim = useRef(new Animated.Value(0.6)).current;

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      if (mountedRef.current) fn();
    }, ms);
    timersRef.current.push(t);
    return t;
  }, []);

  const clearAllTimers = useCallback(() => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
  }, []);

  const playShake = useCallback(() => {
    shakeAnim.setValue(0);
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: -14, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 14, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -10, duration: 50, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 10, duration: 50, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -5, duration: 45, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 45, useNativeDriver: true }),
    ]).start();
  }, [shakeAnim]);

  const playUnlockPop = useCallback(() => {
    unlockScaleAnim.setValue(0.5);
    Animated.spring(unlockScaleAnim, {
      toValue: 1,
      friction: 5,
      tension: 120,
      useNativeDriver: true,
    }).start();
  }, [unlockScaleAnim]);

  // Garis pemindai halus naik-turun saat sedang memindai
  useEffect(() => {
    if (phase !== 'scanning' && phase !== 'ready') {
      scanLineAnim.stopAnimation();
      return;
    }
    scanLineAnim.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scanLineAnim, {
          toValue: 1,
          duration: 1250,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(scanLineAnim, {
          toValue: 0,
          duration: 1250,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [phase, scanLineAnim]);

  // Efek lingkaran radial berputar saat memindai verifikasi
  useEffect(() => {
    if (phase !== 'scanning' && phase !== 'ready' && phase !== 'retry_wait') return;
    const iv = setInterval(() => {
      setSweepIndex((prev) => (prev + 2) % TICK_COUNT);
    }, 48);
    return () => clearInterval(iv);
  }, [phase]);

  // --- Kamera Web (getUserMedia langsung, cermin depan) ---
  const stopWebCamera = useCallback(() => {
    webCamSessionRef.current += 1;
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
      } catch {}
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const startWebCamera = useCallback(async () => {
    if (Platform.OS !== 'web' || typeof navigator === 'undefined') return;
    setCameraError('');
    setPhase('init');
    setHeadline('Menyalakan kamera depan...');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Browser tidak mendukung akses kamera langsung. Gunakan Chrome/Safari terbaru.');
      setPhase('paused');
      return;
    }
    stopWebCamera();
    const mySession = webCamSessionRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      if (!mountedRef.current || webCamSessionRef.current !== mySession) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const vid = videoRef.current as HTMLVideoElement | null;
      if (vid) {
        vid.srcObject = stream;
        await vid.play().catch(() => {});
        if (vid.readyState < 2) {
          await new Promise<void>((resolve) => {
            const onReady = () => {
              clearTimeout(fallbackTimer);
              vid.removeEventListener('loadeddata', onReady);
              resolve();
            };
            const fallbackTimer = setTimeout(() => {
              vid.removeEventListener('loadeddata', onReady);
              resolve();
            }, 1500);
            vid.addEventListener('loadeddata', onReady, { once: true });
          });
        }
      }
      if (!mountedRef.current || webCamSessionRef.current !== mySession) return;
      setCameraReady(true);
      setPhase('ready');
    } catch (e: any) {
      if (!mountedRef.current || webCamSessionRef.current !== mySession) return;
      const denied = e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError';
      setCameraError(
        denied
          ? 'Izin kamera ditolak. Ketuk ikon gembok di sebelah alamat situs → izinkan Kamera lalu coba lagi.'
          : 'Kamera depan tidak ditemukan atau sedang dipakai aplikasi lain.'
      );
      setPhase('paused');
    }
  }, [stopWebCamera]);

  // Cleanup saat layar ditutup agar kamera & timer langsung berhenti
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearAllTimers();
      stopWebCamera();
    };
  }, [clearAllTimers, stopWebCamera]);

  // Nyalakan kamera langsung di Web atau minta izin kamera otomatis sekali di Android/iOS
  useEffect(() => {
    if (Platform.OS === 'web') {
      startWebCamera();
    }
  }, [startWebCamera]);

  useEffect(() => {
    if (
      Platform.OS !== 'web' &&
      permission &&
      !permission.granted &&
      permission.canAskAgain &&
      !askedPermissionRef.current
    ) {
      askedPermissionRef.current = true;
      requestPermission().catch(() => {});
    }
  }, [permission, requestPermission]);

  // --- Tangkap 1 frame cepat tanpa suara shutter (Web & Android CameraView) ---
  const captureSingleFrame = useCallback(async (): Promise<string | null> => {
    if (Platform.OS === 'web') {
      const video = videoRef.current as HTMLVideoElement | null;
      if (!video || !video.videoWidth || !video.videoHeight) return null;
      const maxDim = 480;
      const scale =
        Math.max(video.videoWidth, video.videoHeight) > maxDim
          ? maxDim / Math.max(video.videoWidth, video.videoHeight)
          : 1;
      const w = Math.round(video.videoWidth * scale);
      const h = Math.round(video.videoHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.80);
    }

    // Native Android / iOS: tangkap senyap dari CameraView tersemat, lalu luruskan EXIF & perkecil ke 480px
    const cam = nativeCamRef.current;
    if (!cam) return null;
    try {
      const pic = await cam.takePictureAsync({
        quality: 0.72,
        shutterSound: false,
      });
      if (!pic || !pic.uri) return null;
      const manipulated = await ImageManipulator.manipulateAsync(
        pic.uri,
        [{ resize: { width: 480 } }],
        { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );
      if (!manipulated.base64) return null;
      return `data:image/jpeg;base64,${manipulated.base64}`;
    } catch {
      return null;
    }
  }, []);

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      scheduleTimer(resolve, ms);
    });

  // Pastikan stream Web selalu terikat ke elemen <video> meski baru dipasang ulang setelah error izin
  useEffect(() => {
    if (Platform.OS !== 'web' || !cameraReady || !streamRef.current || !videoRef.current) return;
    if (videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play?.().catch(() => {});
    }
  }, [cameraReady, cameraError]);

  // Ambil GPS otomatis secara paralel (terdeduplikasi agar tidak memicu 2 kunci GPS serentak)
  const fetchFreshGps = useCallback(async () => {
    if (gpsPromiseRef.current) return gpsPromiseRef.current;
    const p = (async () => {
      setGpsStatus('checking');
      setGpsLabel('Memeriksa lokasi GPS kantor/terminal...');
      const loc = await getLocationPositionSafe();
      if (!mountedRef.current) return null;
      if (!loc.ok) {
        gpsCoordsRef.current = null;
        setGpsStatus('error');
        setGpsLabel(
          loc.reason === 'denied'
            ? 'Izin lokasi GPS ditolak — aktifkan lokasi untuk verifikasi absensi'
            : 'GPS belum terkunci — ketuk Pindai Ulang untuk cek lokasi lagi'
        );
        return null;
      }
      const coords = { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy };
      gpsCoordsRef.current = coords;
      setGpsStatus('ready');
      setGpsLabel(
        typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy)
          ? `Lokasi GPS siap (±${Math.round(loc.accuracy)}m)`
          : 'Lokasi GPS siap'
      );
      return coords;
    })().finally(() => {
      gpsPromiseRef.current = null;
    });
    gpsPromiseRef.current = p;
    return p;
  }, []);

  useEffect(() => {
    if (isAttendance) {
      fetchFreshGps().catch(() => {});
    }
  }, [isAttendance, fetchFreshGps]);

  // --- Proses Pindai Otomatis seperti Face ID Lockscreen ---
  const runFaceScan = useCallback(
    async (isManualTrigger = false) => {
      if (!mountedRef.current || scanningLockRef.current || !cameraReady) return;
      if (isManualTrigger) {
        autoRetryCountRef.current = 0;
      }
      scanningLockRef.current = true;
      let scheduledRetry = false;
      setPhase('scanning');

      try {
        if (isEnroll) {
          // Mode Daftar Face ID: ambil 3 frame halus (lurus + gerak ringan) dalam ~1.2 detik
          setProgressRatio(0.18);
          setHeadline('Lihat lurus ke kamera...');
          setSubHint('Tahan sebentar, sistem sedang merekam wajah Anda.');
          const f1 = await captureSingleFrame();
          if (!mountedRef.current) return;
          if (!f1) {
            setPhase('paused');
            setHeadline('Kamera belum siap');
            setSubHint('Ketuk tombol di bawah untuk memindai wajah Anda.');
            return;
          }

          triggerHaptic('light');
          setProgressRatio(0.48);
          setHeadline('Sedikit gerakkan kepala atau kedipkan mata...');
          await sleep(Platform.OS === 'web' ? 520 : 380);
          if (!mountedRef.current) return;
          const f2 = await captureSingleFrame();

          setProgressRatio(0.75);
          setHeadline('Hampir selesai, menyimpan Face ID...');
          await sleep(Platform.OS === 'web' ? 420 : 280);
          if (!mountedRef.current) return;
          const f3 = await captureSingleFrame();

          const extras = [f2, f3].filter((v): v is string => !!v);
          const res = await submitFaceAuth(
            activeMode === 'session_enroll' ? 'session_enroll' : 'enroll',
            pending.pendingToken,
            f1,
            extras[0],
            extras.slice(1)
          );
          if (!mountedRef.current) return;

          if (res.ok) {
            if (continueAttendanceAfterEnrollRef.current) {
              continueAttendanceAfterEnrollRef.current = false;
              setProgressRatio(0.4);
              setHeadline('Wajah terdaftar! Memverifikasi absensi...');
              setSubHint('Mengecek lokasi kantor & mengesahkan kehadiran hari ini...');
              setActiveMode('attendance_verify');
              autoRetryCountRef.current = 0;
              scheduledRetry = true;
              scheduleTimer(() => {
                scanningLockRef.current = false;
                setPhase('ready');
              }, 350);
              return;
            }
            const resolvedUser = res.session?.user || pending.user;
            if (resolvedUser) {
              setProgressRatio(1);
              setPhase('unlocked');
              setHeadline('Face ID Terdaftar');
              setSubHint('Wajah pemilik akun berhasil disimpan. Membuka aplikasi...');
              triggerHaptic('success');
              playUnlockPop();
              stopWebCamera();
              scheduleTimer(() => onSuccess(resolvedUser), 680);
              return;
            }
          }

          const code = res.code || '';
          if (RETRYABLE_CODES.has(code) && autoRetryCountRef.current < AUTO_RETRY_LIMIT) {
            autoRetryCountRef.current += 1;
            scheduledRetry = true;
            setProgressRatio(0);
            setPhase('retry_wait');
            setHeadline(code === 'NO_FACE' ? 'Arahkan wajah ke lingkaran' : 'Posisikan ulang wajah');
            setSubHint(res.error || 'Pastikan pencahayaan cukup dan hanya 1 wajah di kamera.');
            scheduleTimer(() => {
              scanningLockRef.current = false;
              runFaceScan(false);
            }, 1150);
            return;
          }

          setProgressRatio(0);
          setPhase(RETRYABLE_CODES.has(code) ? 'paused' : 'rejected');
          setHeadline(
            code === 'DUPLICATE_FACE' ? 'Wajah Sudah Terdaftar di Akun Lain' : 'Pendaftaran Belum Berhasil'
          );
          setSubHint(res.error || 'Silakan coba pindai wajah Anda kembali.');
          triggerHaptic('error');
          if (!RETRYABLE_CODES.has(code)) playShake();
        } else if (isAttendance) {
          // Mode Verifikasi Absensi di Kantor: cek GPS geofence + tanggal WIB + wajah 128D
          setProgressRatio(0.28);
          setHeadline('Memindai wajah & lokasi kantor...');
          setSubHint('Tetap lihat ke kamera depan');
          const [f1, coords] = await Promise.all([
            captureSingleFrame(),
            gpsCoordsRef.current ? Promise.resolve(gpsCoordsRef.current) : fetchFreshGps(),
          ]);
          if (!mountedRef.current) return;
          if (!f1) {
            setPhase('paused');
            setHeadline('Kamera belum siap');
            setSubHint('Ketuk Pindai Ulang untuk memulai verifikasi wajah.');
            return;
          }
          if (!coords) {
            setProgressRatio(0);
            setPhase('rejected');
            setHeadline('Lokasi GPS Tidak Terdeteksi');
            setSubHint('Aktifkan GPS & izinkan lokasi agar sistem bisa memastikan Anda berada di area kantor.');
            triggerHaptic('error');
            playShake();
            return;
          }

          let f2: string | null = null;
          if (Platform.OS === 'web') {
            await sleep(240);
            if (!mountedRef.current) return;
            f2 = await captureSingleFrame();
          }

          setProgressRatio(0.74);
          setHeadline('Memvalidasi wajah, tanggal & geofence...');
          const attRes = await verifyAttendanceWithFace({
            imageBase64: f1,
            livenessBase64: f2 || undefined,
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: coords.accuracy,
            clientDate: todayISO(),
          });
          if (!mountedRef.current) return;

          if (attRes.ok) {
            setProgressRatio(1);
            setPhase('unlocked');
            const jamMasuk = attRes.entry?.jamRealtimeMasuk ? `${attRes.entry.jamRealtimeMasuk} WIB` : '';
            const simText = typeof attRes.similarity === 'number' ? ` • ${attRes.similarity}% cocok` : '';
            const locText = attRes.locationName
              ? ` • ${attRes.locationName}${typeof attRes.distanceMeters === 'number' ? ` (${attRes.distanceMeters}m)` : ''}`
              : typeof attRes.distanceMeters === 'number'
                ? ` • ${attRes.distanceMeters}m`
                : '';
            setHeadline(attRes.alreadyVerified ? 'Absensi Sudah Terverifikasi' : 'Absensi Terverifikasi');
            setSubHint(
              attRes.keptArrivalTime && jamMasuk
                ? `Jam datang tetap ${jamMasuk}${simText}${locText}`
                : jamMasuk
                  ? `Jam datang tercatat ${jamMasuk}${simText}${locText}`
                  : `Kehadiran hari ini sah${simText}${locText}`
            );
            triggerHaptic('success');
            playUnlockPop();
            stopWebCamera();
            scheduleTimer(() => {
              if (onAttendanceVerified) {
                onAttendanceVerified(attRes);
              } else {
                onSuccess(pending.user);
              }
            }, 820);
            return;
          }

          const code = attRes.code || '';
          if (code === 'NOT_ENROLLED') {
            // Akun lama belum pernah daftar wajah -> arahkan pendaftaran 1x otomatis lalu lanjut verifikasi absen!
            continueAttendanceAfterEnrollRef.current = true;
            setActiveMode('session_enroll');
            autoRetryCountRef.current = 0;
            scheduledRetry = true;
            setProgressRatio(0);
            setHeadline('Daftarkan Face ID Anda (1x)');
            setSubHint('Wajah belum terdaftar. Sistem akan merekam wajah Anda sekali lalu langsung memverifikasi absen.');
            scheduleTimer(() => {
              scanningLockRef.current = false;
              setPhase('ready');
            }, 700);
            return;
          }

          if (RETRYABLE_CODES.has(code) && autoRetryCountRef.current < AUTO_RETRY_LIMIT) {
            autoRetryCountRef.current += 1;
            scheduledRetry = true;
            setProgressRatio(0);
            setPhase('retry_wait');
            setHeadline(
              code === 'FACE_TOO_SMALL'
                ? 'Dekatkan wajah sedikit'
                : code === 'MULTIPLE_FACES'
                  ? 'Hanya 1 wajah di kamera'
                  : 'Arahkan wajah ke lingkaran'
            );
            setSubHint(attRes.error || 'Mencoba memindai ulang secara otomatis...');
            scheduleTimer(() => {
              scanningLockRef.current = false;
              runFaceScan(false);
            }, 950);
            return;
          }

          // Untuk OUTSIDE_GEOFENCE, bersihkan cache GPS agar tombol Pindai Ulang cek lokasi baru
          if (code === 'OUTSIDE_GEOFENCE') {
            gpsCoordsRef.current = null;
          }
          setProgressRatio(0);
          setPhase(RETRYABLE_CODES.has(code) ? 'paused' : 'rejected');
          setHeadline(
            code === 'OUTSIDE_GEOFENCE'
              ? 'Di Luar Area Kantor'
              : code === 'DATE_MISMATCH'
                ? 'Tanggal Perangkat Tidak Sesuai'
                : code === 'WEEKEND_HOLIDAY'
                  ? 'Hari Libur Akhir Pekan'
                  : code === 'FACE_MISMATCH'
                    ? 'Wajah Tidak Cocok'
                    : 'Verifikasi Absensi Gagal'
          );
          setSubHint(attRes.error || 'Pastikan Anda di lokasi kantor lalu ketuk Pindai Ulang.');
          triggerHaptic('error');
          if (!RETRYABLE_CODES.has(code)) playShake();
        } else {
          // Mode Face Unlock (Login): pindai super cepat otomatis seperti lockscreen HP!
          setProgressRatio(0.35);
          setHeadline('Memindai wajah...');
          setSubHint('Tetap lihat ke kamera depan');
          const f1 = await captureSingleFrame();
          if (!mountedRef.current) return;
          if (!f1) {
            setPhase('paused');
            setHeadline('Kamera belum siap');
            setSubHint('Ketuk Pindai Ulang untuk memulai verifikasi wajah.');
            return;
          }

          // Frame kedua super cepat (~240ms) untuk cek keaslian kamera live (anti foto beku)
          let f2: string | null = null;
          if (Platform.OS === 'web') {
            await sleep(240);
            if (!mountedRef.current) return;
            f2 = await captureSingleFrame();
          }

          setProgressRatio(0.72);
          setHeadline(isAddAlt ? 'Menyimpan tampilan alternatif...' : 'Mengenali wajah...');
          const res = await submitFaceAuth(
            isAddAlt ? 'add_appearance' : 'verify',
            pending.pendingToken,
            f1,
            f2 || undefined
          );
          if (!mountedRef.current) return;

          if (res.ok && res.session) {
            setProgressRatio(1);
            setPhase('unlocked');
            const simLabel = typeof res.similarity === 'number' ? ` • ${res.similarity}% cocok` : '';
            setHeadline(isAddAlt ? 'Tampilan Alternatif Disimpan' : 'Wajah Dikenali');
            setSubHint(
              isAddAlt
                ? 'Variasi kacamata/atribut Anda kini dikenali lebih cepat oleh Face ID.'
                : `Identitas terverifikasi${simLabel}. Membuka aplikasi...`
            );
            triggerHaptic('success');
            playUnlockPop();
            stopWebCamera();
            scheduleTimer(() => onSuccess(res.session!.user), 620);
            return;
          }

          const code = res.code || '';
          if (RETRYABLE_CODES.has(code) && autoRetryCountRef.current < AUTO_RETRY_LIMIT) {
            autoRetryCountRef.current += 1;
            scheduledRetry = true;
            setProgressRatio(0);
            setPhase('retry_wait');
            setHeadline(
              code === 'FACE_TOO_SMALL'
                ? 'Dekatkan wajah sedikit'
                : code === 'MULTIPLE_FACES'
                  ? 'Hanya 1 wajah di kamera'
                  : 'Arahkan wajah ke lingkaran'
            );
            setSubHint(res.error || 'Mencoba memindai ulang secara otomatis...');
            scheduleTimer(() => {
              scanningLockRef.current = false;
              runFaceScan(false);
            }, 950);
            return;
          }

          setProgressRatio(0);
          setPhase(RETRYABLE_CODES.has(code) ? 'paused' : 'rejected');
          setHeadline(
            code === 'FACE_MISMATCH'
              ? 'Wajah Tidak Cocok'
              : code === 'FACE_MISMATCH_LOCKED'
                ? 'Akses Diblokir Sementara'
                : 'Wajah Belum Terdeteksi'
          );
          setSubHint(res.error || 'Posisikan wajah Anda lalu ketuk Pindai Ulang.');
          triggerHaptic('error');
          if (!RETRYABLE_CODES.has(code)) playShake();
        }
      } finally {
        if (!scheduledRetry) {
          scanningLockRef.current = false;
        }
      }
    },
    [
      activeMode,
      cameraReady,
      captureSingleFrame,
      fetchFreshGps,
      isAddAlt,
      isAttendance,
      isEnroll,
      onAttendanceVerified,
      onSuccess,
      pending.pendingToken,
      pending.user,
      playShake,
      playUnlockPop,
      scheduleTimer,
      stopWebCamera,
    ]
  );

  // Mulai pindai otomatis segera setelah kamera depan siap (hands-free lockscreen!)
  useEffect(() => {
    if (!cameraReady || phase !== 'ready') return;
    setHeadline(isEnroll ? 'Posisikan wajah di lingkaran' : 'Mencari wajah...');
    const delay = isEnroll ? 650 : 420;
    const t = scheduleTimer(() => {
      runFaceScan(false);
    }, delay);
    return () => clearTimeout(t);
  }, [cameraReady, phase, isEnroll, runFaceScan, scheduleTimer]);

  const handleBackToLogin = () => {
    clearAllTimers();
    stopWebCamera();
    onCancel();
  };

  // Hitung 48 titik/strip radial di sekeliling lingkaran kamera
  const ticks = useMemo(() => {
    const arr: { idx: number; angleDeg: number }[] = [];
    for (let i = 0; i < TICK_COUNT; i++) {
      arr.push({ idx: i, angleDeg: (i * 360) / TICK_COUNT });
    }
    return arr;
  }, []);

  const getTickColor = (idx: number): string => {
    if (phase === 'unlocked') return '#10B981';
    if (phase === 'rejected') return '#EF4444';
    if (isEnroll && progressRatio > 0) {
      const filled = Math.round(progressRatio * TICK_COUNT);
      if (idx < filled) return '#38BDF8';
    }
    if (phase === 'scanning' || phase === 'ready' || phase === 'retry_wait') {
      const dist = (idx - sweepIndex + TICK_COUNT) % TICK_COUNT;
      if (dist < 10) return '#38BDF8';
      if (dist < 16) return 'rgba(56, 189, 248, 0.45)';
    }
    return 'rgba(148, 163, 184, 0.24)';
  };

  const getTickHeight = (idx: number): number => {
    if (phase === 'unlocked') return 14;
    if (phase === 'rejected') return 12;
    if (isEnroll && progressRatio > 0 && idx < Math.round(progressRatio * TICK_COUNT)) return 14;
    if (phase === 'scanning' || phase === 'ready') {
      const dist = (idx - sweepIndex + TICK_COUNT) % TICK_COUNT;
      if (dist < 8) return 14;
    }
    return 9;
  };

  const accentColor =
    phase === 'unlocked'
      ? '#10B981'
      : phase === 'rejected'
        ? '#EF4444'
        : '#38BDF8';

  const scanLineTranslateY = scanLineAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-CAMERA_SIZE / 2 + 16, CAMERA_SIZE / 2 - 16],
  });

  const nativePermissionDenied =
    Platform.OS !== 'web' && permission !== null && !permission.granted;

  return (
    <LinearGradient colors={['#060A14', '#0D172B', '#050811']} style={styles.root}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {/* Ikon Gembok / Face ID di bagian atas (ala lockscreen) */}
          <Animated.View style={[styles.topLockWrap, { transform: [{ translateX: shakeAnim }] }]}>
            <View
              style={[
                styles.lockBadge,
                {
                  borderColor: `${accentColor}55`,
                  backgroundColor: `${accentColor}1A`,
                },
              ]}
            >
              <Ionicons
                name={
                  phase === 'unlocked'
                    ? 'lock-open'
                    : phase === 'rejected'
                      ? 'close-circle'
                      : 'scan-outline'
                }
                size={24}
                color={accentColor}
              />
            </View>
            <Text style={styles.lockTitle}>
              {isAttendance
                ? 'Verifikasi Wajah Absensi'
                : isAddAlt
                  ? 'Tambah Tampilan Alternatif'
                  : isEnroll
                    ? 'Pendaftaran Face ID'
                    : 'Face ID'}
            </Text>
            <Text style={styles.accountLabel} numberOfLines={1}>
              {pending.user.name || 'Peserta Magang'}
              {pending.user.email ? ` • ${pending.user.email}` : ''}
            </Text>
            {isAttendance && gpsLabel ? (
              <View
                style={[
                  styles.gpsPill,
                  {
                    borderColor:
                      gpsStatus === 'ready'
                        ? 'rgba(52,211,153,0.4)'
                        : gpsStatus === 'error'
                          ? 'rgba(248,113,113,0.45)'
                          : 'rgba(56,189,248,0.35)',
                    backgroundColor:
                      gpsStatus === 'ready'
                        ? 'rgba(16,185,129,0.14)'
                        : gpsStatus === 'error'
                          ? 'rgba(239,68,68,0.14)'
                          : 'rgba(56,189,248,0.12)',
                  },
                ]}
              >
                <Ionicons
                  name={gpsStatus === 'ready' ? 'location' : gpsStatus === 'error' ? 'alert-circle' : 'navigate'}
                  size={12}
                  color={gpsStatus === 'ready' ? '#34D399' : gpsStatus === 'error' ? '#FCA5A5' : '#38BDF8'}
                />
                <Text
                  style={[
                    styles.gpsPillText,
                    { color: gpsStatus === 'ready' ? '#A7F3D0' : gpsStatus === 'error' ? '#FECACA' : '#BAE6FD' },
                  ]}
                  numberOfLines={1}
                >
                  {gpsLabel}
                </Text>
              </View>
            ) : null}
          </Animated.View>

          {/* Lingkaran Pemindai Biometrik Kamera Depan Live */}
          <Animated.View
            style={[
              styles.scannerArea,
              { transform: [{ translateX: shakeAnim }] },
            ]}
          >
            {/* Cahaya ambient halus di belakang lingkaran */}
            <View
              pointerEvents="none"
              style={[
                styles.ambientGlow,
                {
                  shadowColor: accentColor,
                  borderColor: `${accentColor}22`,
                },
              ]}
            />

            {/* 48 Strip Radial Biometrik */}
            <View pointerEvents="none" style={styles.ticksLayer}>
              {ticks.map(({ idx, angleDeg }) => {
                const color = getTickColor(idx);
                const h = getTickHeight(idx);
                return (
                  <View
                    key={idx}
                    style={[
                      styles.tickPivot,
                      { transform: [{ rotate: `${angleDeg}deg` }] },
                    ]}
                  >
                    <View
                      style={[
                        styles.tickBar,
                        { backgroundColor: color, height: h },
                      ]}
                    />
                  </View>
                );
              })}
            </View>

            {/* Jendela Lingkaran Kamera Depan Live (Web & Android tersemat langsung) */}
            <View
              style={[
                styles.cameraCircle,
                {
                  borderColor:
                    phase === 'unlocked'
                      ? '#10B981'
                      : phase === 'rejected'
                        ? '#EF4444'
                        : 'rgba(148,163,184,0.35)',
                },
              ]}
            >
              {Platform.OS === 'web' ? (
                cameraError ? (
                  <View style={styles.camFallback}>
                    <Ionicons name="videocam-off-outline" size={38} color="#94A3B8" />
                    <Text style={styles.camFallbackText}>{cameraError}</Text>
                  </View>
                ) : (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      transform: 'scaleX(-1)',
                    }}
                  />
                )
              ) : nativePermissionDenied ? (
                <View style={styles.camFallback}>
                  <Ionicons name="camera-outline" size={38} color="#94A3B8" />
                  <Text style={styles.camFallbackText}>
                    Izinkan kamera depan agar Face ID bisa mengenali wajah Anda secara otomatis.
                  </Text>
                </View>
              ) : cameraError ? (
                <View style={styles.camFallback}>
                  <Ionicons name="videocam-off-outline" size={38} color="#94A3B8" />
                  <Text style={styles.camFallbackText}>{cameraError}</Text>
                </View>
              ) : !permission?.granted ? (
                <View style={styles.camFallback}>
                  <Ionicons name="camera-outline" size={34} color="#94A3B8" />
                  <Text style={styles.camFallbackText}>Memeriksa izin kamera depan...</Text>
                </View>
              ) : (
                <CameraView
                  key={camMountKey}
                  ref={nativeCamRef}
                  style={styles.nativeCam}
                  facing="front"
                  mirror
                  animateShutter={false}
                  onCameraReady={() => {
                    if (!mountedRef.current) return;
                    setCameraError('');
                    setCameraReady(true);
                    setPhase((prev) => (prev === 'init' ? 'ready' : prev));
                  }}
                  onMountError={() => {
                    if (!mountedRef.current) return;
                    setCameraReady(false);
                    setCameraError('Gagal menyalakan kamera depan. Pastikan tidak dipakai aplikasi lain.');
                    setPhase('paused');
                  }}
                />
              )}

              {/* Garis cahaya pemindai halus saat aktif */}
              {(phase === 'scanning' || phase === 'ready') && cameraReady && (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.scanBeam,
                    { transform: [{ translateY: scanLineTranslateY }] },
                  ]}
                />
              )}

              {/* Overlay centang hijau saat terbuka / terdaftar */}
              {phase === 'unlocked' && (
                <View style={styles.unlockedOverlay}>
                  <Animated.View
                    style={[
                      styles.unlockedCircle,
                      { transform: [{ scale: unlockScaleAnim }] },
                    ]}
                  >
                    <Ionicons name="checkmark" size={48} color="#FFFFFF" />
                  </Animated.View>
                </View>
              )}

              {/* Overlay merah lembut saat ditolak */}
              {phase === 'rejected' && (
                <View style={styles.rejectedOverlay}>
                  <Ionicons name="close" size={46} color="#FCA5A5" />
                </View>
              )}
            </View>
          </Animated.View>

          {/* Status & Panduan Real-time */}
          <View style={styles.statusBlock}>
            <Text
              style={[
                styles.headline,
                phase === 'unlocked' && { color: '#34D399' },
                phase === 'rejected' && { color: '#FCA5A5' },
              ]}
            >
              {headline}
            </Text>
            <Text style={styles.subHint}>{subHint}</Text>
          </View>

          {/* Tombol Aksi Kontekstual (hanya muncul bila perlu pindai ulang / izin kamera) */}
          <View style={styles.actionsWrap}>
            {nativePermissionDenied ? (
              <View style={styles.permActions}>
                <Pressable
                  onPress={() => requestPermission().catch(() => {})}
                  style={({ pressed }) => [styles.primaryPill, pressed && { opacity: 0.86 }]}
                >
                  <Ionicons name="camera" size={18} color="#fff" />
                  <Text style={styles.primaryPillText}>Izinkan Kamera Depan</Text>
                </Pressable>
                <Pressable
                  onPress={() => Linking.openSettings().catch(() => {})}
                  style={styles.secondaryGhostBtn}
                >
                  <Ionicons name="settings-outline" size={15} color="#94A3B8" />
                  <Text style={styles.secondaryGhostText}>Buka Pengaturan HP</Text>
                </Pressable>
              </View>
            ) : cameraError ? (
              <Pressable
                onPress={() => {
                  if (Platform.OS === 'web') {
                    startWebCamera();
                  } else {
                    setCameraError('');
                    setCameraReady(false);
                    setPhase('init');
                    setCamMountKey((k) => k + 1);
                  }
                }}
                style={({ pressed }) => [styles.primaryPill, pressed && { opacity: 0.86 }]}
              >
                <Ionicons name="refresh" size={18} color="#fff" />
                <Text style={styles.primaryPillText}>Nyalakan Kamera</Text>
              </Pressable>
            ) : phase === 'paused' || phase === 'rejected' ? (
              <Pressable
                onPress={() => {
                  scanningLockRef.current = false;
                  if (isAttendance) gpsCoordsRef.current = null;
                  runFaceScan(true);
                }}
                style={({ pressed }) => [styles.primaryPill, pressed && { opacity: 0.86 }]}
              >
                <Ionicons name="scan" size={18} color="#fff" />
                <Text style={styles.primaryPillText}>
                  {isAttendance ? 'Cek Lokasi & Pindai Ulang' : 'Pindai Ulang Wajah'}
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.infoNote}>
              <Ionicons name="shield-checkmark-outline" size={14} color="#64748B" />
              <Text style={styles.infoNoteText}>
                {isAttendance
                  ? 'Wajib berada di area geofence kantor. Jam kedatangan pertama Anda tetap tersimpan meski verifikasi wajah dilakukan setelah selesai bekerja.'
                  : 'Kacamata, hijab, atau topi tetap mudah dikenali. Percobaan wajah orang lain ditolak & dicatat ke Admin.'}
              </Text>
            </View>

            {phase !== 'unlocked' && (
              <Pressable onPress={handleBackToLogin} style={styles.cancelBtn}>
                <Ionicons name="arrow-back" size={15} color="#94A3B8" />
                <Text style={styles.cancelBtnText}>
                  {isAddAlt || isAttendance || activeMode === 'session_enroll' ? 'Tutup' : 'Kembali ke Login'}
                </Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safe: { flex: 1 },
  scroll: {
    flexGrow: 1,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 20,
  },
  topLockWrap: {
    alignItems: 'center',
    marginTop: 6,
  },
  lockBadge: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  lockTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: '#F8FAFC',
    letterSpacing: 0.2,
  },
  accountLabel: {
    fontSize: 12.5,
    color: '#94A3B8',
    marginTop: 4,
    maxWidth: 320,
    textAlign: 'center',
  },
  gpsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 8,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 320,
  },
  gpsPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  scannerArea: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 18,
    position: 'relative',
  },
  ambientGlow: {
    position: 'absolute',
    width: RING_SIZE - 8,
    height: RING_SIZE - 8,
    borderRadius: (RING_SIZE - 8) / 2,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 28,
  },
  ticksLayer: {
    position: 'absolute',
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickPivot: {
    position: 'absolute',
    width: 3,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  tickBar: {
    width: 3,
    borderRadius: 2,
  },
  cameraCircle: {
    width: CAMERA_SIZE,
    height: CAMERA_SIZE,
    borderRadius: CAMERA_SIZE / 2,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  nativeCam: {
    width: '100%',
    height: '100%',
  },
  camFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  camFallbackText: {
    fontSize: 12,
    color: '#CBD5E1',
    textAlign: 'center',
    lineHeight: 17,
  },
  scanBeam: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: 'rgba(56, 189, 248, 0.72)',
    shadowColor: '#38BDF8',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 10,
  },
  unlockedOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(16, 185, 129, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  unlockedCircle: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
  },
  rejectedOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(239, 68, 68, 0.26)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBlock: {
    alignItems: 'center',
    paddingHorizontal: 12,
    maxWidth: 360,
  },
  headline: {
    fontSize: 18,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
  },
  subHint: {
    fontSize: 12.8,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18.5,
  },
  actionsWrap: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    marginTop: 18,
    gap: 12,
  },
  permActions: {
    width: '100%',
    alignItems: 'center',
    gap: 8,
  },
  primaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#2563EB',
    borderRadius: 999,
    paddingHorizontal: 26,
    paddingVertical: 13,
    minWidth: 220,
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
  },
  primaryPillText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryGhostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  secondaryGhostText: {
    color: '#94A3B8',
    fontSize: 12.5,
    fontWeight: '600',
  },
  infoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: 'rgba(30, 41, 59, 0.55)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.14)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 4,
  },
  infoNoteText: {
    flex: 1,
    fontSize: 11.2,
    color: '#94A3B8',
    lineHeight: 16,
  },
  cancelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    marginTop: 2,
  },
  cancelBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#94A3B8',
  },
});
