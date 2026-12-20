import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchAppData, pushAppData } from './sync';

export const PROFIL_USER_KEY = 'profil_user';
export const ABSENSI_PROFILE_KEY = 'absensi_excel_profile';

export interface UnifiedProfile {
  nama: string;
  asal: string;
  jurusan: string;
  unit: string;
  periode: string;
  tanggalMasuk: string;
}

export const DEFAULT_UNIFIED_PROFILE: UnifiedProfile = {
  nama: '',
  asal: '',
  jurusan: '',
  unit: '',
  periode: '',
  tanggalMasuk: '',
};

const REQUIRED_FIELDS: { key: keyof UnifiedProfile; label: string }[] = [
  { key: 'nama', label: 'Nama Lengkap' },
  { key: 'asal', label: 'Asal Universitas / Sekolah' },
  { key: 'jurusan', label: 'Jurusan' },
  { key: 'unit', label: 'Unit Penempatan' },
  { key: 'periode', label: 'Periode Magang' },
];

export function normalizeProfile(raw?: Record<string, any> | null): UnifiedProfile {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_UNIFIED_PROFILE };
  return {
    nama: String(raw.nama ?? raw.name ?? '').trim(),
    asal: String(raw.asal ?? '').trim(),
    jurusan: String(raw.jurusan ?? '').trim(),
    unit: String(raw.unit ?? '').trim(),
    periode: String(raw.periode ?? '').trim(),
    tanggalMasuk: String(raw.tanggalMasuk ?? '').trim(),
  };
}

export function mergeProfiles(
  base: Partial<UnifiedProfile>,
  overlay: Partial<UnifiedProfile>
): UnifiedProfile {
  return {
    nama: (overlay.nama ?? '').trim() || (base.nama ?? '').trim(),
    asal: (overlay.asal ?? '').trim() || (base.asal ?? '').trim(),
    jurusan: (overlay.jurusan ?? '').trim() || (base.jurusan ?? '').trim(),
    unit: (overlay.unit ?? '').trim() || (base.unit ?? '').trim(),
    periode: (overlay.periode ?? '').trim() || (base.periode ?? '').trim(),
    tanggalMasuk: (overlay.tanggalMasuk ?? '').trim() || (base.tanggalMasuk ?? '').trim(),
  };
}

export function getMissingProfileFields(profile: UnifiedProfile): string[] {
  return REQUIRED_FIELDS.filter(({ key }) => !String(profile[key] ?? '').trim()).map(
    ({ label }) => label
  );
}

export function isProfileComplete(profile: UnifiedProfile): boolean {
  return getMissingProfileFields(profile).length === 0;
}

export async function loadLocalUnifiedProfile(): Promise<UnifiedProfile> {
  try {
    const [rawUser, rawAbsensi] = await Promise.all([
      AsyncStorage.getItem(PROFIL_USER_KEY),
      AsyncStorage.getItem(ABSENSI_PROFILE_KEY),
    ]);
    const userProf = rawUser ? normalizeProfile(JSON.parse(rawUser)) : DEFAULT_UNIFIED_PROFILE;
    const absensiProf = rawAbsensi ? normalizeProfile(JSON.parse(rawAbsensi)) : DEFAULT_UNIFIED_PROFILE;
    // Prioritaskan data dari profil_user (sumber utama), fallback ke absensi_excel_profile untuk migrasi mulus
    return mergeProfiles(absensiProf, userProf);
  } catch {
    return { ...DEFAULT_UNIFIED_PROFILE };
  }
}

export async function syncUnifiedProfileFromRemote(
  local: UnifiedProfile
): Promise<UnifiedProfile> {
  try {
    const remoteApp = await fetchAppData();
    if (!remoteApp) return local;
    const remoteUser = remoteApp.profilUser ? normalizeProfile(remoteApp.profilUser) : DEFAULT_UNIFIED_PROFILE;
    const remoteAbsensi = remoteApp.absensiProfile
      ? normalizeProfile(remoteApp.absensiProfile)
      : DEFAULT_UNIFIED_PROFILE;
    const remoteMerged = mergeProfiles(remoteAbsensi, remoteUser);
    const combined = mergeProfiles(local, remoteMerged);
    // Jika server secara eksplisit mengosongkan field opsional tanggalMasuk, ikuti server
    if (
      remoteApp.profilUser &&
      Object.prototype.hasOwnProperty.call(remoteApp.profilUser, 'tanggalMasuk') &&
      String(remoteApp.profilUser.tanggalMasuk ?? '').trim() === ''
    ) {
      combined.tanggalMasuk = '';
    }

    const changed = JSON.stringify(combined) !== JSON.stringify(local);
    if (changed) {
      await persistUnifiedProfileLocally(combined);
    }
    return combined;
  } catch {
    return local;
  }
}

export async function persistUnifiedProfileLocally(profile: UnifiedProfile): Promise<void> {
  const clean: UnifiedProfile = {
    nama: profile.nama.trim(),
    asal: profile.asal.trim(),
    jurusan: profile.jurusan.trim(),
    unit: profile.unit.trim(),
    periode: profile.periode.trim(),
    tanggalMasuk: profile.tanggalMasuk.trim(),
  };
  await Promise.all([
    AsyncStorage.setItem(PROFIL_USER_KEY, JSON.stringify({ name: clean.nama, ...clean })),
    AsyncStorage.setItem(ABSENSI_PROFILE_KEY, JSON.stringify(clean)),
  ]);
}

export async function saveUnifiedProfile(profile: UnifiedProfile): Promise<UnifiedProfile> {
  const clean: UnifiedProfile = {
    nama: profile.nama.trim(),
    asal: profile.asal.trim(),
    jurusan: profile.jurusan.trim(),
    unit: profile.unit.trim(),
    periode: profile.periode.trim(),
    tanggalMasuk: profile.tanggalMasuk.trim(),
  };
  await persistUnifiedProfileLocally(clean);
  await pushAppData({
    profilUser: { name: clean.nama, ...clean },
    absensiProfile: clean,
  }).catch(() => {});
  return clean;
}
