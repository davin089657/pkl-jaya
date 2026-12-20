import { Platform } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { File as FsFile, Paths } from 'expo-file-system';
import { getServerUrl } from './sync';

function base64Of(dataUri: string): string {
  const idx = dataUri.indexOf(',');
  return idx >= 0 ? dataUri.slice(idx + 1) : '';
}

function extensionOf(dataUri: string): string {
  const commaIdx = dataUri.indexOf(',');
  const header = commaIdx >= 0 ? dataUri.slice(0, commaIdx).toLowerCase() : dataUri.toLowerCase();
  if (header.includes('png')) return 'png';
  if (header.includes('webp')) return 'webp';
  return 'jpg';
}

async function resolveImageUrl(image: string): Promise<string> {
  if (image.startsWith('/')) {
    const base = await getServerUrl();
    return base ? `${base.replace(/\/+$/, '')}${image}` : image;
  }
  return image;
}

async function saveToGallery(uri: string): Promise<boolean> {
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) return false;
  await MediaLibrary.saveToLibraryAsync(uri);
  return true;
}

async function saveDataUriToGallery(dataUri: string): Promise<boolean> {
  const rawBase64 = base64Of(dataUri);
  if (!rawBase64) return false;
  const tmp = new FsFile(Paths.cache, `download_${Date.now()}.${extensionOf(dataUri)}`);
  try {
    tmp.write(rawBase64, { encoding: 'base64' });
    const ok = await saveToGallery(tmp.uri);
    if (tmp.exists) tmp.delete();
    return ok;
  } catch {
    if (tmp.exists) tmp.delete();
    return false;
  }
}

async function fetchToDataUri(url: string): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('gagal membaca'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadReportImage(image: string): Promise<boolean> {
  if (!image) return false;
  const resolved = await resolveImageUrl(image);

  if (Platform.OS === 'web') {
    try {
      let href = resolved;
      let revokeAfter = false;
      let ext = resolved.startsWith('data:') ? extensionOf(resolved) : 'jpg';
      if (!resolved.startsWith('data:') && !resolved.startsWith('blob:')) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await fetch(resolved, { signal: ctrl.signal });
          if (res.ok) {
            const blob = await res.blob();
            if (blob.type.includes('png')) ext = 'png';
            else if (blob.type.includes('webp')) ext = 'webp';
            href = URL.createObjectURL(blob);
            revokeAfter = true;
          }
        } catch {
          // Fallback ke tautan langsung bila CORS tidak mendukung fetch blob
        } finally {
          clearTimeout(timer);
        }
      }
      const a = document.createElement('a');
      a.href = href;
      a.download = `laporan_${Date.now()}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (revokeAfter) {
        setTimeout(() => URL.revokeObjectURL(href), 5000);
      }
      return true;
    } catch {
      return false;
    }
  }

  try {
    if (resolved.startsWith('file://')) {
      return await saveToGallery(resolved);
    }
    if (resolved.startsWith('data:')) {
      return await saveDataUriToGallery(resolved);
    }
    const dataUri = await fetchToDataUri(resolved);
    if (!dataUri) return false;
    return await saveDataUriToGallery(dataUri);
  } catch {
    return false;
  }
}