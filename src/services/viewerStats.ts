import { supabase } from '../lib/supabase';
import { hasSameOriginNodeBackendSync } from '../utils/streamProtection';

const VOD_STORAGE_KEY = 'collabextra_vod_view_counts';
const VIEW_DEDUPE_WINDOW_MS = 1500;

function generateTabViewerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ---------------------------------------------------------------------------
// VOD View Counter (Supabase REST `video_views` + local fallback if table missing)
// ---------------------------------------------------------------------------

const lastIncrementTimestamps = new Map<string, number>();
const VOD_LOCAL_EVENT = 'collabextra:vod-view-updated';
let supabaseTableUnavailable = false;

function loadLocalVodCounts(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(VOD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const normalized: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        normalized[key] = Math.floor(val);
      }
    }
    return normalized;
  } catch {
    return {};
  }
}

function saveLocalVodCount(videoId: string, count: number): void {
  try {
    const current = loadLocalVodCounts();
    current[videoId] = count;
    window.localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(current));
    window.dispatchEvent(
      new CustomEvent(VOD_LOCAL_EVENT, { detail: { videoId, views: count } })
    );
  } catch {
    // Ignore storage write errors
  }
}

export function getCachedVideoViewCounts(videoIds: string[]): Record<string, number> {
  const local = loadLocalVodCounts();
  const result: Record<string, number> = {};
  for (const id of videoIds) {
    result[id] = local[id] ?? 0;
  }
  return result;
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: unknown; message?: unknown; status?: unknown };
  return (
    err.code === 'PGRST205' ||
    err.status === 404 ||
    (typeof err.message === 'string' && err.message.includes('video_views'))
  );
}

export async function fetchVideoViewCounts(
  videoIds: string[]
): Promise<Record<string, number>> {
  const baseline = getCachedVideoViewCounts(videoIds);
  if (videoIds.length === 0) return baseline;

  if (!supabaseTableUnavailable) {
    try {
      const { data, error } = await supabase
        .from('video_views')
        .select('video_id, views')
        .in('video_id', videoIds);

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (typeof row.video_id === 'string') {
            const parsed = Number(row.views ?? 0);
            if (Number.isFinite(parsed) && parsed >= 0) {
              const count = Math.floor(parsed);
              baseline[row.video_id] = count;
              saveLocalVodCount(row.video_id, count);
            }
          }
        }
        return baseline;
      }

      if (isMissingTableError(error)) {
        supabaseTableUnavailable = true;
      }
    } catch {
      // Fall through to server fallback
    }
  }

  if (hasSameOriginNodeBackendSync()) {
    try {
      const res = await fetch(`/api/video-views?ids=${encodeURIComponent(videoIds.join(','))}`);
      if (res.ok) {
        const json = (await res.json()) as { counts?: Record<string, unknown> };
        if (json.counts && typeof json.counts === 'object') {
          for (const id of videoIds) {
            const parsed = Number(json.counts[id] ?? 0);
            if (Number.isFinite(parsed) && parsed >= 0) {
              const serverCount = Math.floor(parsed);
              const merged = Math.max(baseline[id] ?? 0, serverCount);
              baseline[id] = merged;
              saveLocalVodCount(id, merged);
            }
          }
        }
      }
    } catch {
      // Keep local cached counts
    }
  }

  return baseline;
}

export async function incrementVideoView(videoId: string): Promise<number> {
  const now = Date.now();
  const prevTimestamp = lastIncrementTimestamps.get(videoId) ?? 0;

  if (now - prevTimestamp < VIEW_DEDUPE_WINDOW_MS) {
    const counts = await fetchVideoViewCounts([videoId]);
    return counts[videoId] ?? 0;
  }
  lastIncrementTimestamps.set(videoId, now);

  if (!supabaseTableUnavailable) {
    // 1. Prefer atomic RPC if configured in Supabase
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc('increment_video_view', {
        p_video_id: videoId,
      });

      if (!rpcError && rpcData !== null && rpcData !== undefined) {
        const parsed = Number(rpcData);
        if (Number.isFinite(parsed) && parsed >= 0) {
          const nextCount = Math.floor(parsed);
          saveLocalVodCount(videoId, nextCount);
          return nextCount;
        }
      }

      if (isMissingTableError(rpcError)) {
        supabaseTableUnavailable = true;
      }
    } catch {
      // Try direct REST upsert below
    }

    // 2. Fallback to direct REST read + upsert on `video_views` table
    if (!supabaseTableUnavailable) {
      try {
        const { data: existingRow, error: selectError } = await supabase
          .from('video_views')
          .select('views')
          .eq('video_id', videoId)
          .maybeSingle();

        if (!selectError) {
          const current = Number(existingRow?.views ?? 0);
          const nextCount =
            (Number.isFinite(current) && current >= 0 ? Math.floor(current) : 0) + 1;

          const { data: upsertedRow, error: upsertError } = await supabase
            .from('video_views')
            .upsert(
              {
                video_id: videoId,
                views: nextCount,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'video_id' }
            )
            .select('views')
            .maybeSingle();

          if (!upsertError) {
            const confirmed = Number(upsertedRow?.views ?? nextCount);
            const finalCount = Number.isFinite(confirmed) ? Math.floor(confirmed) : nextCount;
            saveLocalVodCount(videoId, finalCount);
            return finalCount;
          }
        } else if (isMissingTableError(selectError)) {
          supabaseTableUnavailable = true;
        }
      } catch {
        // Fall through to server/local fallback
      }
    }
  }

  // 3. Server-side fallback endpoint (persists across browsers on Node server only)
  const local = loadLocalVodCounts();
  const nextLocal = (local[videoId] ?? 0) + 1;
  if (hasSameOriginNodeBackendSync()) {
    try {
      const res = await fetch('/api/video-views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId }),
      });
      if (res.ok) {
        const json = (await res.json()) as { views?: unknown };
        const parsed = Number(json.views ?? 0);
        if (Number.isFinite(parsed) && parsed >= 0) {
          const merged = Math.max(nextLocal, Math.floor(parsed));
          saveLocalVodCount(videoId, merged);
          return merged;
        }
      }
    } catch {
      // Fall through to local storage fallback
    }
  }

  // 4. Local storage fallback
  saveLocalVodCount(videoId, nextLocal);
  return nextLocal;
}

export function subscribeToVideoViewCounts(
  onUpdate: (videoId: string, views: number) => void
): () => void {
  const channel = supabaseTableUnavailable
    ? null
    : supabase
        .channel(`collabextra:vod-changes:${generateTabViewerId()}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'video_views',
          },
          (payload) => {
            const record = (payload.new || payload.old) as
              | { video_id?: unknown; views?: unknown }
              | undefined;
            if (record && typeof record.video_id === 'string') {
              const parsed = Number(record.views ?? 0);
              onUpdate(
                record.video_id,
                Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0
              );
            }
          }
        )
        .subscribe();

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== VOD_STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as Record<string, unknown>;
      for (const [id, val] of Object.entries(parsed)) {
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
          onUpdate(id, Math.floor(val));
        }
      }
    } catch {
      // Ignore malformed storage payload
    }
  };

  const handleLocalEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ videoId?: string; views?: number }>).detail;
    if (detail && typeof detail.videoId === 'string' && typeof detail.views === 'number') {
      onUpdate(detail.videoId, detail.views);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
    window.addEventListener(VOD_LOCAL_EVENT, handleLocalEvent);
  }

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(VOD_LOCAL_EVENT, handleLocalEvent);
    }
    if (channel) {
      void supabase.removeChannel(channel);
    }
  };
}

// ---------------------------------------------------------------------------
// Live Stream Realtime Viewer Counter (Scalable WS hub — 1,000+ viewers)
// ---------------------------------------------------------------------------

import {
  subscribeRealtimeLiveViewerCounts,
  trackRealtimeLiveWatcher,
} from './liveRealtime';

type LiveCountsListener = (counts: Record<string, number>) => void;

export function subscribeLiveViewerCounts(listener: LiveCountsListener): () => void {
  return subscribeRealtimeLiveViewerCounts(listener);
}

export function trackLiveStreamViewer(streamId: string): () => void {
  return trackRealtimeLiveWatcher(streamId);
}
