/**
 * Shared image upload helpers for Storage (avatars, marker photos).
 * On Android, fetch(fileUri).blob() often reports type as text/plain — that
 * must not be sent to buckets that only allow image/*. Prefer FileSystem reads
 * for local URIs so content-type is under our control.
 */

import * as FileSystem from 'expo-file-system/legacy';

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export function normalizeImageMime(
  mime: string | null | undefined,
  uri?: string | null
): AllowedImageMime {
  const m = (mime ?? '').toLowerCase().trim();
  if (m === 'image/png') return 'image/png';
  if (m === 'image/webp') return 'image/webp';
  if (m === 'image/jpeg' || m === 'image/jpg') return 'image/jpeg';

  const u = (uri ?? '').toLowerCase();
  if (u.includes('.png') || u.endsWith('png')) return 'image/png';
  if (u.includes('.webp') || u.endsWith('webp')) return 'image/webp';
  return 'image/jpeg';
}

export function extFromImageMime(mime: AllowedImageMime): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = globalThis.atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function isLocalImageUri(uri: string): boolean {
  return (
    uri.startsWith('file:') ||
    uri.startsWith('content:') ||
    uri.startsWith('ph://') ||
    uri.startsWith('assets-library:')
  );
}

/** Copy content:// (and similar) into cache so FileSystem / upload can read them. */
export async function materializeLocalImageUri(uri: string): Promise<string> {
  if (uri.startsWith('file:')) return uri;
  if (!isLocalImageUri(uri)) return uri;
  const dest = `${FileSystem.cacheDirectory ?? ''}avatar-${Date.now()}.jpg`;
  try {
    await FileSystem.copyAsync({ from: uri, to: dest });
    return dest;
  } catch {
    return uri;
  }
}

/** Read a local/picked image URI as bytes + a Storage-safe content type. */
export async function readLocalImage(opts: {
  uri: string;
  mimeType?: string | null;
}): Promise<{ body: ArrayBuffer; contentType: AllowedImageMime; ext: 'jpg' | 'png' | 'webp' }> {
  const contentType = normalizeImageMime(opts.mimeType, opts.uri);
  const ext = extFromImageMime(contentType);
  const uri = await materializeLocalImageUri(opts.uri);

  if (isLocalImageUri(uri) || uri.startsWith(FileSystem.cacheDirectory ?? 'file:')) {
    try {
      const b64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (b64) {
        return { body: base64ToArrayBuffer(b64), contentType, ext };
      }
    } catch {
      // fall through to fetch
    }
  }

  const res = await fetch(uri);
  if (!res.ok) throw new Error('Could not read image');
  const blob = await res.blob();
  // Never trust blob.type from Android file:// — force our normalised MIME.
  const body = await blob.arrayBuffer();
  return { body, contentType, ext };
}
