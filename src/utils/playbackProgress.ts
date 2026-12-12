const PLAYBACK_STORAGE_KEY = 'collabextra_playback_progress';
const MIN_SAVE_SECONDS = 2;
const END_CLEAR_THRESHOLD_SECONDS = 15;

export interface PlaybackProgressEntry {
  time: number;
  duration?: number;
  updatedAt: number;
}

type PlaybackProgressMap = Record<string, PlaybackProgressEntry>;

function readProgressMap(): PlaybackProgressMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PLAYBACK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as PlaybackProgressMap;
    }
  } catch {
    // Ignore storage read/parse errors
  }
  return {};
}

function writeProgressMap(map: PlaybackProgressMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PLAYBACK_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota/access errors
  }
}

export function getSavedPlaybackTime(videoId: string): number {
  if (!videoId) return 0;
  const map = readProgressMap();
  const entry = map[videoId];
  if (!entry || typeof entry.time !== 'number' || !Number.isFinite(entry.time)) {
    return 0;
  }
  if (entry.time < MIN_SAVE_SECONDS) {
    return 0;
  }
  if (
    typeof entry.duration === 'number' &&
    Number.isFinite(entry.duration) &&
    entry.duration > 30 &&
    entry.time >= entry.duration - END_CLEAR_THRESHOLD_SECONDS
  ) {
    return 0;
  }
  return Math.floor(entry.time);
}

export function savePlaybackTime(videoId: string, time: number, duration?: number): void {
  if (!videoId || typeof time !== 'number' || !Number.isFinite(time) || time < 0) {
    return;
  }

  const validDuration =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? Math.floor(duration)
      : undefined;

  if (validDuration && validDuration > 30 && time >= validDuration - END_CLEAR_THRESHOLD_SECONDS) {
    clearPlaybackTime(videoId);
    return;
  }

  if (time < MIN_SAVE_SECONDS) {
    return;
  }

  const map = readProgressMap();
  map[videoId] = {
    time: Math.floor(time),
    ...(validDuration ? { duration: validDuration } : {}),
    updatedAt: Date.now(),
  };
  writeProgressMap(map);
}

export function clearPlaybackTime(videoId: string): void {
  if (!videoId) return;
  const map = readProgressMap();
  if (videoId in map) {
    delete map[videoId];
    writeProgressMap(map);
  }
}
