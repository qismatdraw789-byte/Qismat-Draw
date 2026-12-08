import { auth } from './firebase';

export type DrawMusicSlot = 'suspense' | 'winner';

export interface DrawMusicConfig {
  suspenseTrackUrl: string;
  suspenseTrackName: string;
  winnerTrackUrl: string;
  winnerTrackName: string;
  updatedAt: string;
  updatedBy: string;
}

export const EMPTY_DRAW_MUSIC_CONFIG: DrawMusicConfig = {
  suspenseTrackUrl: '',
  suspenseTrackName: '',
  winnerTrackUrl: '',
  winnerTrackName: '',
  updatedAt: '',
  updatedBy: '',
};

async function getAdminAuthHeader(): Promise<Record<string, string>> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => undefined);
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to manage live draw music.');
  }
  const token = await user.getIdToken();
  return { 'X-Firebase-Auth': token };
}

export async function fetchDrawMusicConfig(): Promise<DrawMusicConfig> {
  const resp = await fetch('/api/draw-music', {
    cache: 'no-store',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  const text = await resp.text();
  let data: { config?: DrawMusicConfig; error?: string } = {};
  try {
    data = text ? (JSON.parse(text) as { config?: DrawMusicConfig; error?: string }) : {};
  } catch {
    data = {};
  }
  if (!resp.ok || !data.config) {
    return { ...EMPTY_DRAW_MUSIC_CONFIG };
  }
  return {
    ...EMPTY_DRAW_MUSIC_CONFIG,
    ...data.config,
  };
}

export async function uploadDrawMusicFile(
  file: File,
  slot: DrawMusicSlot
): Promise<DrawMusicConfig> {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Audio file must be 15 MB or smaller.');
  }
  const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const mime = (file.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();

  const authHeaders = await getAdminAuthHeader();
  const resp = await fetch('/api/draw-music/upload', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...authHeaders,
      'Content-Type': mime || 'application/octet-stream',
      'x-mime-type': mime,
      'x-file-ext': ext,
      'x-file-name': encodeURIComponent(file.name.slice(0, 80)),
      'x-music-slot': slot,
    },
    body: file,
  });

  const text = await resp.text();
  let data: { config?: DrawMusicConfig; error?: string } = {};
  try {
    data = text ? (JSON.parse(text) as { config?: DrawMusicConfig; error?: string }) : {};
  } catch {
    data = {};
  }

  if (!resp.ok || !data.config) {
    throw new Error(data.error || 'Unable to upload audio track.');
  }
  return {
    ...EMPTY_DRAW_MUSIC_CONFIG,
    ...data.config,
  };
}

export async function saveDrawMusicConfig(
  patch: Partial<Pick<DrawMusicConfig, 'suspenseTrackUrl' | 'suspenseTrackName' | 'winnerTrackUrl' | 'winnerTrackName'>>
): Promise<DrawMusicConfig> {
  const authHeaders = await getAdminAuthHeader();
  const resp = await fetch('/api/draw-music/config', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...authHeaders,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(patch),
  });

  const text = await resp.text();
  let data: { config?: DrawMusicConfig; error?: string } = {};
  try {
    data = text ? (JSON.parse(text) as { config?: DrawMusicConfig; error?: string }) : {};
  } catch {
    data = {};
  }

  if (!resp.ok || !data.config) {
    throw new Error(data.error || 'Unable to save draw music settings.');
  }
  return {
    ...EMPTY_DRAW_MUSIC_CONFIG,
    ...data.config,
  };
}
