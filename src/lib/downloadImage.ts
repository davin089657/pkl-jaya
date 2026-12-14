import { Platform } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { File as FsFile, Paths } from 'expo-file-system';

function base64Of(dataUri: string): string {
  return dataUri.slice(dataUri.indexOf(',') + 1);
}

function extensionOf(dataUri: string): string {
  return dataUri.includes('png') ? 'png' : 'jpg';
}

async function saveToGallery(uri: string): Promise<boolean> {
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) return false;
  await MediaLibrary.saveToLibraryAsync(uri);
  return true;
}

async function saveDataUriToGallery(dataUri: string): Promise<boolean> {
  const tmp = new FsFile(Paths.cache, `download_${Date.now()}.${extensionOf(dataUri)}`);
  try {
    tmp.write(base64Of(dataUri), { encoding: 'base64' });
    const ok = await saveToGallery(tmp.uri);
    if (tmp.exists) tmp.delete();
    return ok;
  } catch {
    if (tmp.exists) tmp.delete();
    return false;
  }
}

async function fetchToDataUri(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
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
  }
}

export async function downloadReportImage(image: string): Promise<boolean> {
  if (!image) return false;

  if (Platform.OS === 'web') {
    try {
      const a = document.createElement('a');
      a.href = image;
      a.download = `laporan_${Date.now()}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    } catch {
      return false;
    }
  }

  try {
    if (image.startsWith('file://')) {
      return await saveToGallery(image);
    }
    if (image.startsWith('data:')) {
      return await saveDataUriToGallery(image);
    }
    const dataUri = await fetchToDataUri(image);
    if (!dataUri) return false;
    return await saveDataUriToGallery(dataUri);
  } catch {
    return false;
  }
}