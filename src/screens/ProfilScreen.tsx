import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, TextInput, KeyboardAvoidingView, Platform, ScrollView, Switch, Linking } from 'react-native';
import { Text, Card, Avatar, Button, HelperText, ActivityIndicator } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import * as Updates from 'expo-updates';
import { File as FsFile, Paths } from 'expo-file-system';
import { DEFAULT_SYNC_URL, getServerUrl, setServerUrl, testServer } from '../lib/sync';
import { getStoredUser, clearSession, changePassword, GoogleUser } from '../lib/auth';
import { syncBackgroundGeofenceRegistration, BgGeofenceState } from '../lib/geofence';
import { useThemeMode } from '../context/ThemeContext';
import { useResponsive } from '../lib/responsive';
import { showAlert } from '../lib/alert';
import {
  UnifiedProfile,
  DEFAULT_UNIFIED_PROFILE,
  loadLocalUnifiedProfile,
  syncUnifiedProfileFromRemote,
  saveUnifiedProfile,
  isProfileComplete,
  getMissingProfileFields,
  mergeProfiles,
  normalizeProfile,
  persistUnifiedProfileLocally,
} from '../lib/profile';

export default function ProfilScreen() {
  const { isDark, toggleTheme, theme } = useThemeMode();
  const { horizontalPadding, isWide } = useResponsive();
  const [form, setForm] = useState<UnifiedProfile>({ ...DEFAULT_UNIFIED_PROFILE });
  const [savedProfile, setSavedProfile] = useState<UnifiedProfile>({ ...DEFAULT_UNIFIED_PROFILE });
  const [attemptedSave, setAttemptedSave] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [serverUrl, setServerUrlState] = useState('');
  const [serverStatus, setServerStatus] = useState<'idle' | 'checking' | 'ok' | 'err'>('idle');
  const [googleUser, setGoogleUser] = useState<GoogleUser | null>(null);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);
  const [bgGeoState, setBgGeoState] = useState<BgGeofenceState>('unsupported');
  const [bgGeoBusy, setBgGeoBusy] = useState(false);

  const loadProfileData = useCallback(async () => {
    const [u, local] = await Promise.all([getStoredUser(), loadLocalUnifiedProfile()]);
    if (u) setGoogleUser(u);

    // Jika nama di profil belum diisi, tampilkan nama akun sebagai saran awal (tanpa menimpa data lain)
    const initial: UnifiedProfile = {
      ...local,
      nama: local.nama || u?.name || '',
    };
    setForm(initial);
    setSavedProfile(local);

    const synced = await syncUnifiedProfileFromRemote(local);
    if (JSON.stringify(synced) !== JSON.stringify(local)) {
      setSavedProfile(synced);
      setForm({
        ...synced,
        nama: synced.nama || u?.name || '',
      });
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadProfileData();
      if (Platform.OS !== 'web') {
        syncBackgroundGeofenceRegistration(false)
          .then((r) => setBgGeoState(r.state))
          .catch(() => {});
      }
    }, [loadProfileData])
  );

  const handleEnableBgGeofence = async () => {
    setBgGeoBusy(true);
    try {
      const res = await syncBackgroundGeofenceRegistration(true);
      setBgGeoState(res.state);
      if (res.state === 'active') {
        showAlert(
          'Geofence Latar Belakang Aktif',
          `Absensi otomatis (radius ${res.radius ?? 50}m) sekarang aktif meski aplikasi ditutup. Pilih "Izinkan sepanjang waktu" di pengaturan lokasi HP jika diminta.`
        );
      } else if (res.state === 'permission_needed') {
        showAlert(
          'Izin Lokasi Diperlukan',
          'Buka Pengaturan HP → Aplikasi → PKL JAYA → Izin → Lokasi → pilih "Izinkan sepanjang waktu" agar absen otomatis bekerja di latar belakang.',
          [
            { text: 'Nanti', style: 'cancel' },
            { text: 'Buka Pengaturan', onPress: () => Linking.openSettings().catch(() => {}) },
          ]
        );
      } else if (res.state === 'no_config') {
        showAlert('Lokasi Belum Diatur', 'Admin belum menentukan titik lokasi geofence magang.');
      }
    } finally {
      setBgGeoBusy(false);
    }
  };

  useEffect(() => {
    getServerUrl()
      .then((u) => {
        setServerUrlState(u);
        testServer(u).then((ok) => setServerStatus(ok ? 'ok' : 'err'));
      })
      .catch(() => setServerUrlState(DEFAULT_SYNC_URL));
  }, []);

  const updateField = (key: keyof UnifiedProfile, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    setAttemptedSave(true);
    const missing = getMissingProfileFields(form);
    if (missing.length > 0) {
      showAlert(
        'Data Profil Belum Lengkap',
        `Mohon lengkapi kolom wajib berikut sebelum menyimpan:\n• ${missing.join('\n• ')}`
      );
      return;
    }
    const tanggalMasuk = form.tanggalMasuk.trim();
    if (tanggalMasuk && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalMasuk)) {
      showAlert('Format Salah', 'Tanggal masuk PKL harus berformat YYYY-MM-DD, contoh: 2026-07-24');
      return;
    }

    setSavingProfile(true);
    try {
      const saved = await saveUnifiedProfile(form);
      setForm(saved);
      setSavedProfile(saved);
      setAttemptedSave(false);
      showAlert(
        'Profil Tersimpan',
        'Data profil magang Anda sudah lengkap dan tersimpan. Sekarang Anda dapat mengisi Laporan Absensi!'
      );
    } catch {
      showAlert('Gagal menyimpan', 'Coba lagi ya.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async () => {
    if (!curPwd || newPwd.length < 6) {
      showAlert('Periksa Input', 'Masukkan password saat ini dan password baru (minimal 6 karakter).');
      return;
    }
    setChangingPwd(true);
    try {
      const res = await changePassword(curPwd, newPwd);
      if (!res.ok) {
        showAlert('Gagal', res.error || 'Password saat ini tidak sesuai.');
        return;
      }
      setCurPwd('');
      setNewPwd('');
      showAlert('Berhasil', 'Password berhasil diperbarui dan sesi diperbarui secara aman.');
    } finally {
      setChangingPwd(false);
    }
  };

  const handleConnect = async () => {
    const url = serverUrl.trim() || DEFAULT_SYNC_URL;
    setServerStatus('checking');
    const ok = await testServer(url);
    if (ok) {
      await setServerUrl(url);
      setServerUrlState(url);
      setServerStatus('ok');
      showAlert('Terhubung', 'Server sinkronisasi berhasil dihubungkan.');
    } else {
      setServerStatus('err');
      showAlert('Tidak terhubung', 'Server tidak bisa dijangkau. Pastikan PC server online dan URL benar.');
    }
  };

  const handleExportBackup = async () => {
    try {
      const [custom, removed, history, profile, drafts, absensiEntries, absensiProfile, quickTemplates, absensiCustomStatuses] = await Promise.all([
        AsyncStorage.getItem('kegiatan_harian_custom'),
        AsyncStorage.getItem('kegiatan_harian_removed'),
        AsyncStorage.getItem('laporan_history'),
        AsyncStorage.getItem('profil_user'),
        AsyncStorage.getItem('kegiatan_harian_draft_photos'),
        AsyncStorage.getItem('absensi_excel_entries'),
        AsyncStorage.getItem('absensi_excel_profile'),
        AsyncStorage.getItem('kegiatan_quick_templates_custom'),
        AsyncStorage.getItem('absensi_custom_statuses'),
      ]);

      const serializeFileUri = async (uri?: string | null): Promise<string | null | undefined> => {
        if (!uri || Platform.OS === 'web' || !uri.startsWith('file://')) return uri;
        try {
          const f = new FsFile(uri);
          if (!f.exists) return uri;
          const b64 = await f.base64();
          const mime = uri.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
          return `data:${mime};base64,${b64}`;
        } catch {
          return uri;
        }
      };

      const parsedCustom = custom ? JSON.parse(custom) : [];
      const exportedCustom = [];
      for (const item of parsedCustom) {
        exportedCustom.push({
          ...item,
          image: await serializeFileUri(item.image),
        });
      }

      const parsedDrafts = drafts ? JSON.parse(drafts) : [];
      const exportedDrafts = [];
      for (const d of parsedDrafts) {
        exportedDrafts.push({
          ...d,
          uri: await serializeFileUri(d.uri),
        });
      }

      const backupData = {
        app: 'PKL_JAYA',
        version: '1.0.1',
        exportedAt: new Date().toISOString(),
        kegiatan_harian_custom: exportedCustom,
        kegiatan_harian_removed: removed ? JSON.parse(removed) : [],
        laporan_history: history ? JSON.parse(history) : [],
        profil_user: profile ? JSON.parse(profile) : {},
        kegiatan_harian_draft_photos: exportedDrafts,
        absensi_excel_entries: absensiEntries ? JSON.parse(absensiEntries) : [],
        absensi_excel_profile: absensiProfile ? JSON.parse(absensiProfile) : {},
        kegiatan_quick_templates_custom: quickTemplates ? JSON.parse(quickTemplates) : [],
        absensi_custom_statuses: absensiCustomStatuses ? JSON.parse(absensiCustomStatuses) : [],
      };

      const jsonStr = JSON.stringify(backupData, null, 2);
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `Backup_Laporan_Magang_${dateStr}.json`;

      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showAlert('Sukses', `File cadangan "${filename}" berhasil diunduh.`);
        return;
      }

      const file = new FsFile(Paths.document, filename);
      file.write(jsonStr);

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/json',
          dialogTitle: 'Simpan / Bagikan File Cadangan Laporan',
          UTI: 'public.json',
        });
      } else {
        showAlert('Sukses', `File cadangan dibuat: ${filename}`);
      }
    } catch (err) {
      console.error('Export error:', err);
      showAlert('Gagal Cadangkan', 'Terjadi kesalahan saat membuat file cadangan.');
    }
  };

  const handleImportBackup = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) return;

      const fileAsset = result.assets[0];
      let fileContent = '';
      if (Platform.OS === 'web') {
        if ((fileAsset as any).file && typeof (fileAsset as any).file.text === 'function') {
          fileContent = await (fileAsset as any).file.text();
        } else {
          const resp = await fetch(fileAsset.uri);
          fileContent = await resp.text();
        }
      } else {
        fileContent = await new FsFile(fileAsset.uri).text();
      }
      
      const cleanedContent = fileContent.trim();
      const data = JSON.parse(cleanedContent);

      if (!data || typeof data !== 'object') {
        showAlert('Format Salah', 'File yang dipilih bukan file cadangan aplikasi magang.');
        return;
      }

      const hasCustom = Array.isArray(data.kegiatan_harian_custom);
      const hasReports = Array.isArray(data.reports);
      
      if (!hasCustom && !hasReports && !data.profil_user && !data.absensi_excel_entries) {
        showAlert('Format Salah', 'File cadangan tidak berisi laporan atau profil.');
        return;
      }

      const rawItems = hasCustom ? data.kegiatan_harian_custom : (hasReports ? data.reports : []);
      const processedItems: any[] = [];

      // Mengekstrak gambar base64 besar dari JSON dan menyimpannya sebagai file fisik di HP
      // untuk mencegah error "database or disk is full" (SQLITE_FULL) akibat batas AsyncStorage Android
      for (let i = 0; i < rawItems.length; i++) {
        const item = rawItems[i];
        let imageUri = item.image;

        if (Platform.OS !== 'web' && imageUri && imageUri.startsWith('data:image')) {
          try {
            const base64Data = imageUri.split(',')[1];
            const isPng = imageUri.includes('image/png');
            const filename = `restored_img_${item.id}_${i}.${isPng ? 'png' : 'jpg'}`;
            
            const file = new FsFile(Paths.document, filename);
            file.write(base64Data, { encoding: 'base64' });
            
            imageUri = file.uri;
          } catch (e) {
            console.warn('Gagal memproses gambar:', e);
          }
        }

        processedItems.push({
          ...item,
          image: imageUri,
        });
      }

      if (hasCustom || hasReports) {
        await AsyncStorage.setItem('kegiatan_harian_custom', JSON.stringify(processedItems));
      }

      if (data.kegiatan_harian_removed) {
        await AsyncStorage.setItem('kegiatan_harian_removed', JSON.stringify(data.kegiatan_harian_removed));
      }
      if (data.laporan_history) {
        await AsyncStorage.setItem('laporan_history', JSON.stringify(data.laporan_history));
      }
      if (data.profil_user || data.absensi_excel_profile) {
        const restored = mergeProfiles(
          normalizeProfile(data.absensi_excel_profile),
          normalizeProfile(data.profil_user)
        );
        await persistUnifiedProfileLocally(restored);
        setForm(restored);
        setSavedProfile(restored);
      }
      if (data.kegiatan_harian_draft_photos) {
        const processedDrafts: any[] = [];
        const rawDrafts = data.kegiatan_harian_draft_photos || [];
        for (let j = 0; j < rawDrafts.length; j++) {
          const draft = rawDrafts[j];
          let draftUri = draft.uri;
          if (Platform.OS !== 'web' && draftUri && draftUri.startsWith('data:image')) {
            try {
              const base64Data = draftUri.split(',')[1];
              const isPng = draftUri.includes('image/png');
              const filename = `restored_draft_${draft.id}_${j}.${isPng ? 'png' : 'jpg'}`;
              const file = new FsFile(Paths.document, filename);
              file.write(base64Data, { encoding: 'base64' });
              draftUri = file.uri;
            } catch {}
          }
          processedDrafts.push({ ...draft, uri: draftUri });
        }
        await AsyncStorage.setItem('kegiatan_harian_draft_photos', JSON.stringify(processedDrafts));
      }
      if (data.absensi_excel_entries) {
        await AsyncStorage.setItem('absensi_excel_entries', JSON.stringify(data.absensi_excel_entries));
      }
      if (data.kegiatan_quick_templates_custom) {
        await AsyncStorage.setItem('kegiatan_quick_templates_custom', JSON.stringify(data.kegiatan_quick_templates_custom));
      }
      if (data.absensi_custom_statuses) {
        await AsyncStorage.setItem('absensi_custom_statuses', JSON.stringify(data.absensi_custom_statuses));
      }

      showAlert(
        'Pulihkan Berhasil!',
        'Seluruh data kegiatan harian, laporan absensi Excel, draf foto, template, dan profil telah dipulihkan 100% dari file cadangan.',
        [{ text: 'OK' }]
      );
    } catch (err: any) {
      console.error('Import error:', err);
      showAlert('Gagal Pulihkan', `Kesalahan membaca file cadangan: ${err.message || err}`);
    }
  };

  const handleCheckAppUpdate = async () => {
    if (Platform.OS === 'web') {
      showAlert('Sudah Terkini', 'Pada versi Web/Desktop, pembaruan diterapkan secara otomatis saat halaman dimuat.');
      return;
    }
    try {
      const update = await Updates.checkForUpdateAsync();
      if (update.isAvailable) {
        showAlert('Pembaruan Ditemukan!', 'Mengunduh fitur terbaru...');
        await Updates.fetchUpdateAsync();
        showAlert('Selesai', 'Aplikasi akan direstart untuk menerapkan fitur terbaru.', [
          {
            text: 'Restart Sekarang',
            onPress: async () => {
              await Updates.reloadAsync();
            },
          },
        ]);
      } else {
        showAlert('Sudah Terkini', 'Aplikasi Anda sudah menggunakan versi fitur paling baru.');
      }
    } catch (err: any) {
      showAlert('Gagal Cek Update', `Detail kesalahan: ${err.message || err}`);
    }
  };

  const hasName = (savedProfile.nama || form.nama).trim().length > 0;
  const profileComplete = isProfileComplete(savedProfile);
  const missingSavedFields = getMissingProfileFields(savedProfile);
  const hasUnsavedChanges =
    form.nama.trim() !== savedProfile.nama.trim() ||
    form.asal.trim() !== savedProfile.asal.trim() ||
    form.jurusan.trim() !== savedProfile.jurusan.trim() ||
    form.unit.trim() !== savedProfile.unit.trim() ||
    form.periode.trim() !== savedProfile.periode.trim() ||
    form.tanggalMasuk.trim() !== savedProfile.tanggalMasuk.trim();

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.headerBar, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <Ionicons name="person-circle" size={22} color={theme.primary} />
          <Text style={[styles.headerTitle, { color: theme.text }]}>Profil</Text>
        </View>

        <ScrollView
          contentContainerStyle={{ padding: horizontalPadding, paddingBottom: 32 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.pageContainer}>
          <Card style={[styles.profileCard, { backgroundColor: theme.card }]}>
            <Card.Content style={styles.profileContent}>
              {googleUser?.picture ? (
                <Avatar.Image
                  size={80}
                  source={{ uri: googleUser.picture }}
                  style={[styles.avatar, { backgroundColor: theme.primarySoft }]}
                />
              ) : (
                <Avatar.Icon size={80} icon="account" style={[styles.avatar, { backgroundColor: theme.primarySoft }]} color={theme.primary} />
              )}
              <Text style={[styles.name, { color: theme.text }]}>
                {hasName ? (savedProfile.nama || form.nama) : 'Belum ada nama'}
              </Text>
              {savedProfile.asal ? (
                <Text style={[styles.role, { color: theme.textSecondary }]}>
                  {savedProfile.asal}{savedProfile.jurusan ? ` • ${savedProfile.jurusan}` : ''}
                </Text>
              ) : googleUser?.email ? (
                <Text style={[styles.role, { color: theme.textSecondary }]}>{googleUser.email}</Text>
              ) : (
                <Text style={[styles.role, { color: theme.textSecondary }]}>Peserta Magang</Text>
              )}

              <View
                style={[
                  styles.profileBadge,
                  {
                    backgroundColor: profileComplete
                      ? isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5'
                      : isDark ? 'rgba(245, 158, 11, 0.16)' : '#FFFBEB',
                    borderColor: profileComplete
                      ? isDark ? 'rgba(52, 211, 153, 0.35)' : '#A7F3D0'
                      : isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
                  },
                ]}
              >
                <Ionicons
                  name={profileComplete ? 'checkmark-circle' : 'alert-circle'}
                  size={15}
                  color={profileComplete ? theme.success : theme.warning}
                />
                <Text
                  style={[
                    styles.profileBadgeText,
                    { color: profileComplete ? (isDark ? '#6EE7B7' : '#047857') : (isDark ? '#FCD34D' : '#B45309') },
                  ]}
                >
                  {profileComplete
                    ? 'Profil Lengkap — Siap Mengisi Absensi'
                    : `Profil Belum Lengkap (${missingSavedFields.length} kolom wajib)`}
                </Text>
              </View>
            </Card.Content>
          </Card>

          <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
            <Card.Content>
              <View style={styles.cardHeaderRow}>
                <Ionicons name="id-card" size={19} color={theme.primary} />
                <Text style={[styles.labelNoMargin, { color: theme.text, fontSize: 15 }]}>
                  Data Profil Peserta Magang
                </Text>
              </View>
              <Text style={[styles.hint, { color: theme.textSecondary }]}>
                Data ini digunakan di seluruh aplikasi (Beranda & Laporan Absensi Excel). Wajib dilengkapi sebelum mengisi absensi magang.
              </Text>

              <View style={[styles.fieldsGrid, isWide && styles.fieldsGridWide]}>
                <View style={isWide ? styles.fieldHalf : styles.fieldFull}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    Nama Lengkap <Text style={{ color: theme.danger }}>*</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.text,
                        borderColor: attemptedSave && !form.nama.trim() ? theme.danger : theme.border,
                      },
                    ]}
                    value={form.nama}
                    onChangeText={(v) => updateField('nama', v)}
                    placeholder="cth: Davin Pratama"
                    placeholderTextColor={theme.textMuted}
                    maxLength={60}
                  />
                  {attemptedSave && !form.nama.trim() && (
                    <HelperText type="error" padding="none">Nama lengkap wajib diisi</HelperText>
                  )}
                </View>

                <View style={isWide ? styles.fieldHalf : styles.fieldFull}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    Asal Universitas / Sekolah <Text style={{ color: theme.danger }}>*</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.text,
                        borderColor: attemptedSave && !form.asal.trim() ? theme.danger : theme.border,
                      },
                    ]}
                    value={form.asal}
                    onChangeText={(v) => updateField('asal', v)}
                    placeholder="cth: SMK-Almadani / ITENAS"
                    placeholderTextColor={theme.textMuted}
                    maxLength={80}
                  />
                  {attemptedSave && !form.asal.trim() && (
                    <HelperText type="error" padding="none">Asal universitas/sekolah wajib diisi</HelperText>
                  )}
                </View>

                <View style={isWide ? styles.fieldHalf : styles.fieldFull}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    Jurusan <Text style={{ color: theme.danger }}>*</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.text,
                        borderColor: attemptedSave && !form.jurusan.trim() ? theme.danger : theme.border,
                      },
                    ]}
                    value={form.jurusan}
                    onChangeText={(v) => updateField('jurusan', v)}
                    placeholder="cth: RPL (Rekayasa Perangkat Lunak)"
                    placeholderTextColor={theme.textMuted}
                    maxLength={80}
                  />
                  {attemptedSave && !form.jurusan.trim() && (
                    <HelperText type="error" padding="none">Jurusan wajib diisi</HelperText>
                  )}
                </View>

                <View style={isWide ? styles.fieldHalf : styles.fieldFull}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    Unit Penempatan <Text style={{ color: theme.danger }}>*</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.text,
                        borderColor: attemptedSave && !form.unit.trim() ? theme.danger : theme.border,
                      },
                    ]}
                    value={form.unit}
                    onChangeText={(v) => updateField('unit', v)}
                    placeholder="cth: AIRPORT TECHNOLOGY"
                    placeholderTextColor={theme.textMuted}
                    maxLength={80}
                  />
                  {attemptedSave && !form.unit.trim() && (
                    <HelperText type="error" padding="none">Unit penempatan wajib diisi</HelperText>
                  )}
                </View>

                <View style={isWide ? styles.fieldHalf : styles.fieldFull}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    Periode Magang <Text style={{ color: theme.danger }}>*</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.text,
                        borderColor: attemptedSave && !form.periode.trim() ? theme.danger : theme.border,
                      },
                    ]}
                    value={form.periode}
                    onChangeText={(v) => updateField('periode', v)}
                    placeholder="cth: JULI - DESEMBER 2026"
                    placeholderTextColor={theme.textMuted}
                    maxLength={60}
                  />
                  {attemptedSave && !form.periode.trim() && (
                    <HelperText type="error" padding="none">Periode magang wajib diisi</HelperText>
                  )}
                </View>

                <View style={isWide ? styles.fieldHalf : styles.fieldFull}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    Tanggal Masuk PKL (Opsional)
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.text,
                        borderColor: theme.border,
                      },
                    ]}
                    value={form.tanggalMasuk}
                    onChangeText={(v) => updateField('tanggalMasuk', v)}
                    placeholder="YYYY-MM-DD (cth: 2026-07-24)"
                    placeholderTextColor={theme.textMuted}
                    maxLength={10}
                  />
                </View>
              </View>

              <Text style={[styles.helperSmall, { color: theme.textSecondary }]}>
                Jika tanggal masuk diisi, tanggal sebelum tanggal tersebut tetap tampil di Laporan Absensi namun dibiarkan kosong.
              </Text>

              <Button
                mode="contained"
                icon="content-save-check"
                onPress={handleSave}
                loading={savingProfile}
                disabled={savingProfile || (profileComplete && !hasUnsavedChanges)}
                style={[styles.saveButton, { backgroundColor: theme.primary }]}
              >
                {profileComplete && !hasUnsavedChanges ? 'Profil Sudah Tersimpan' : 'Simpan Profil'}
              </Button>
            </Card.Content>
          </Card>

          <Button
            mode="outlined"
            icon="logout"
            onPress={() =>
              showAlert('Keluar Akun', 'Keluar dari akun Google di perangkat ini?', [
                { text: 'Batal', style: 'cancel' },
                {
                  text: 'Keluar',
                  style: 'destructive',
                  onPress: async () => {
                    await clearSession();
                    if (Platform.OS === 'web' && typeof window !== 'undefined') {
                      window.location.reload();
                    }
                  },
                },
              ])
            }
            textColor={theme.danger}
            style={[styles.logoutButton, { borderColor: theme.danger }]}
          >
            Keluar Akun
          </Button>


          {Platform.OS !== 'web' && bgGeoState !== 'admin' && (
            <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
              <Card.Content>
                <View style={styles.cardHeaderRow}>
                  <Ionicons
                    name={bgGeoState === 'active' ? 'radio' : 'location-outline'}
                    size={18}
                    color={bgGeoState === 'active' ? theme.success : theme.primary}
                  />
                  <Text style={[styles.labelNoMargin, { color: theme.text, flex: 1 }]}>
                    Absensi Otomatis di Latar Belakang
                  </Text>
                </View>
                <Text style={[styles.hint, { color: theme.textSecondary }]}>
                  {bgGeoState === 'active'
                    ? 'Aktif! Jam kedatangan Anda akan tercatat otomatis 1x sehari saat masuk radius lokasi magang meskipun aplikasi sedang tertutup.'
                    : 'Aktifkan izin lokasi "Sepanjang Waktu" agar jam masuk otomatis tercatat saat Anda tiba di kantor tanpa harus membuka aplikasi.'}
                </Text>
                <Button
                  mode={bgGeoState === 'active' ? 'outlined' : 'contained'}
                  icon={bgGeoState === 'active' ? 'check-circle' : 'crosshairs-gps'}
                  onPress={handleEnableBgGeofence}
                  loading={bgGeoBusy}
                  disabled={bgGeoBusy}
                  style={[
                    styles.saveButton,
                    bgGeoState === 'active'
                      ? { backgroundColor: 'transparent', borderColor: theme.success }
                      : { backgroundColor: theme.primary },
                  ]}
                  textColor={bgGeoState === 'active' ? theme.success : '#fff'}
                >
                  {bgGeoState === 'active' ? 'Aktif (Perbarui Area Geofence)' : 'Aktifkan Geofence Latar Belakang'}
                </Button>
              </Card.Content>
            </Card>
          )}

          <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
            <Card.Content>
              <View style={styles.cardHeaderRow}>
                <Ionicons name="lock-closed" size={18} color={theme.primary} />
                <Text style={[styles.labelNoMargin, { color: theme.text }]}>Keamanan Akun (Ganti Password)</Text>
              </View>
              <Text style={[styles.hint, { color: theme.textSecondary }]}>
                Untuk akun login email/username, ganti password secara berkala agar akun tetap aman.
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border, marginBottom: 8 }]}
                value={curPwd}
                onChangeText={setCurPwd}
                placeholder="Password saat ini"
                placeholderTextColor={theme.textMuted}
                secureTextEntry
                autoCapitalize="none"
              />
              <TextInput
                style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                value={newPwd}
                onChangeText={setNewPwd}
                placeholder="Password baru (minimal 6 karakter)"
                placeholderTextColor={theme.textMuted}
                secureTextEntry
                autoCapitalize="none"
              />
              <Button
                mode="contained"
                icon="key-change"
                onPress={handleChangePassword}
                loading={changingPwd}
                disabled={changingPwd || !curPwd || newPwd.length < 6}
                style={[styles.saveButton, { backgroundColor: theme.primary }]}
              >
                Perbarui Password
              </Button>
            </Card.Content>
          </Card>

          <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
            <Card.Content>
              <View style={styles.cardHeaderRow}>
                <Ionicons name={isDark ? "moon" : "sunny"} size={18} color={theme.primary} />
                <Text style={[styles.labelNoMargin, { color: theme.text, flex: 1 }]}>Mode Malam (Dark Mode)</Text>
                <Switch
                  value={isDark}
                  onValueChange={toggleTheme}
                  trackColor={{ false: '#CBD5E1', true: theme.primary }}
                  thumbColor="#fff"
                />
              </View>
              <Text style={[styles.hint, { color: theme.textSecondary }]}>
                {isDark ? 'Tema gelap aktif, nyaman untuk mata di malam hari.' : 'Ubah tampilan aplikasi menjadi gelap agar hemat baterai dan nyaman di mata.'}
              </Text>
            </Card.Content>
          </Card>

          <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
            <Card.Content>
              <View style={styles.cardHeaderRow}>
                <Ionicons name="shield-checkmark" size={18} color={theme.primary} />
                <Text style={[styles.labelNoMargin, { color: theme.text }]}>Cadangkan & Pulihkan Offline</Text>
              </View>
              <Text style={[styles.hint, { color: theme.textSecondary }]}>
                Data laporan dan foto sepenuhnya milik Anda pribadi. Anda dapat mengunduh file cadangan (.json) ke HP dan memulihkannya kapan saja tanpa internet/server.
              </Text>

              <View style={styles.backupBtnRow}>
                <Button
                  mode="contained"
                  icon="download"
                  onPress={handleExportBackup}
                  style={styles.backupBtn}
                  buttonColor={theme.primary}
                >
                  Cadangkan
                </Button>

                <Button
                  mode="outlined"
                  icon="folder-open"
                  onPress={handleImportBackup}
                  style={[styles.restoreBtn, { borderColor: theme.primary }]}
                  textColor={theme.primary}
                >
                  Pulihkan
                </Button>
              </View>
            </Card.Content>
          </Card>

          <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
            <Card.Content>
              <View style={styles.cardHeaderRow}>
                <Ionicons name="refresh-circle" size={18} color="#43A047" />
                <Text style={[styles.labelNoMargin, { color: theme.text }]}>Update Fitur Langsung (Tanpa Uninstall)</Text>
              </View>
              <Text style={[styles.hint, { color: theme.textSecondary }]}>
                Perbarui fitur aplikasi secara instan tanpa perlu meng-uninstall atau mendownload file APK baru. Seluruh data lama Anda dijamin tetap tersimpan rapi.
              </Text>

              <Button
                mode="contained"
                icon="cloud-download"
                onPress={handleCheckAppUpdate}
                style={styles.saveButton}
                buttonColor="#43A047"
              >
                Cek & Terapkan Pembaruan
              </Button>
            </Card.Content>
          </Card>

          <Card style={[styles.formCard, { backgroundColor: theme.card }]}>
            <Card.Content>
              <Text style={[styles.label, { color: theme.text }]}>Server Sinkronisasi</Text>
              <Text style={[styles.hint, { color: theme.textSecondary }]}>
                Alamat server sinkronisasi (bawaan: https://pkljaya.my.id) agar data di Web Chrome dan APK Android selalu sinkron otomatis lewat akun Google yang sama.
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
                value={serverUrl}
                onChangeText={(t) => {
                  setServerUrlState(t);
                  setServerStatus('idle');
                }}
                placeholder={DEFAULT_SYNC_URL}
                placeholderTextColor={theme.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              {serverStatus === 'checking' && (
                <View style={styles.statusRow}>
                  <ActivityIndicator size={12} color={theme.primary} />
                  <Text style={[styles.statusText, { color: theme.primary }]}>Memeriksa koneksi...</Text>
                </View>
              )}
              {serverStatus === 'ok' && (
                <View style={styles.statusRow}>
                  <Ionicons name="cloud-done" size={14} color="#43A047" />
                  <Text style={styles.statusText}>Terhubung ke server</Text>
                </View>
              )}
              {serverStatus === 'err' && (
                <View style={styles.statusRow}>
                  <Ionicons name="cloud-offline" size={14} color="#E53935" />
                  <Text style={[styles.statusText, { color: '#E53935' }]}>Tidak terhubung</Text>
                </View>
              )}

              <Button
                mode="contained"
                onPress={handleConnect}
                disabled={serverStatus === 'checking'}
                style={[styles.saveButton, { backgroundColor: theme.primary }]}
              >
                Sambungkan
              </Button>
            </Card.Content>
          </Card>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F6FC' },
  pageContainer: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  headerBar: {
    flexDirection: 'row', alignItems: 'center', padding: 16,
    backgroundColor: '#fff', borderBottomWidth: 0, elevation: 2,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold', color: '#2E6FFF', marginLeft: 10 },
  profileCard: { backgroundColor: '#fff', borderRadius: 16, marginBottom: 14 },
  profileContent: { alignItems: 'center', paddingVertical: 24 },
  avatar: { backgroundColor: '#2E6FFF', marginBottom: 12 },
  name: { fontSize: 20, fontWeight: 'bold', color: '#333' },
  role: { fontSize: 14, color: '#888', marginTop: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 10 },
  statusText: { fontSize: 12, color: '#43A047' },
  formCard: { backgroundColor: '#fff', borderRadius: 16, marginBottom: 14 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  labelNoMargin: { fontSize: 13, fontWeight: '700', color: '#333' },
  backupBtnRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  backupBtn: { flex: 1, borderRadius: 10 },
  restoreBtn: { flex: 1, borderRadius: 10, borderColor: '#2E6FFF', borderWidth: 1 },
  label: { fontSize: 13, fontWeight: '600', color: '#333', marginBottom: 6, marginTop: 10 },
  hint: { fontSize: 12, color: '#888', marginBottom: 8, lineHeight: 17 },
  helperSmall: { fontSize: 11.5, marginTop: 10, lineHeight: 16 },
  profileBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  profileBadgeText: { fontSize: 12, fontWeight: '700' },
  fieldsGrid: { width: '100%' },
  fieldsGridWide: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  fieldFull: { width: '100%' },
  fieldHalf: { width: '48.5%' },
  input: {
    borderWidth: 1, borderColor: '#ddd', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#333',
  },
  saveButton: { marginTop: 14, borderRadius: 10, backgroundColor: '#2E6FFF' },
  logoutButton: { marginTop: 16, marginBottom: 8, borderRadius: 12, borderWidth: 1.5 },
});