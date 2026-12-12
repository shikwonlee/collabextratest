import { useSyncExternalStore } from 'react';
import { isMobileDevice } from './device';
import {
  downloadClipBlob,
  sanitizeClipFilename,
  triggerServerClipDownload,
} from './videoClipper';

export type ClipSaveStatus = 'saving' | 'saved' | 'error';

export interface ClipSaveJob {
  id: string;
  title: string;
  status: ClipSaveStatus;
  progress: number;
  downloadUrl?: string;
  blobUrl?: string;
  filename: string;
  durationSeconds: number;
  error?: string;
  createdAt: number;
}

export interface ClipSaveResult {
  downloadUrl?: string;
  blob?: Blob;
  filename: string;
  durationSeconds?: number;
}

interface InternalJobMeta {
  abortController: AbortController;
  dismissTimer?: number;
}

let jobs: ClipSaveJob[] = [];
const jobMetaMap = new Map<string, InternalJobMeta>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ClipSaveJob[] {
  return jobs;
}

function updateJob(id: string, updater: (job: ClipSaveJob) => ClipSaveJob): void {
  let changed = false;
  jobs = jobs.map((job) => {
    if (job.id !== id) return job;
    changed = true;
    return updater(job);
  });
  if (changed) {
    notifyListeners();
  }
}

export function dismissClipSaveJob(id: string): void {
  const meta = jobMetaMap.get(id);
  if (meta?.dismissTimer) {
    window.clearTimeout(meta.dismissTimer);
  }
  jobMetaMap.delete(id);

  const existing = jobs.find((j) => j.id === id);
  if (existing?.blobUrl) {
    URL.revokeObjectURL(existing.blobUrl);
  }

  const next = jobs.filter((j) => j.id !== id);
  if (next.length !== jobs.length) {
    jobs = next;
    notifyListeners();
  }
}

export function cancelClipSaveJob(id: string): void {
  const meta = jobMetaMap.get(id);
  if (meta) {
    meta.abortController.abort();
  }
  dismissClipSaveJob(id);
}

function scheduleAutoDismiss(id: string, delayMs: number): void {
  const meta = jobMetaMap.get(id);
  if (!meta) return;
  if (meta.dismissTimer) {
    window.clearTimeout(meta.dismissTimer);
  }
  meta.dismissTimer = window.setTimeout(() => {
    dismissClipSaveJob(id);
  }, delayMs);
}

export function enqueueBackgroundClipSave(params: {
  title: string;
  durationSeconds: number;
  task: (helpers: {
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<ClipSaveResult>;
}): string {
  const id = `clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const abortController = new AbortController();
  const initialFilename = sanitizeClipFilename(params.title, 'mp4');

  const newJob: ClipSaveJob = {
    id,
    title: params.title,
    status: 'saving',
    progress: 8,
    filename: initialFilename,
    durationSeconds: params.durationSeconds,
    createdAt: Date.now(),
  };

  jobMetaMap.set(id, { abortController });
  jobs = [...jobs.slice(-2), newJob];
  notifyListeners();

  const onProgress = (pct: number) => {
    if (abortController.signal.aborted) return;
    const clamped = Math.max(5, Math.min(99, Math.round(pct)));
    updateJob(id, (job) =>
      job.status === 'saving' ? { ...job, progress: clamped } : job
    );
  };

  void (async () => {
    try {
      const result = await params.task({
        onProgress,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted) {
        return;
      }

      const finalFilename = result.filename || initialFilename;

      const savedToastTtlMs = isMobileDevice() ? 30_000 : 12_000;

      if (result.downloadUrl) {
        triggerServerClipDownload(result.downloadUrl, finalFilename);
        updateJob(id, (job) => ({
          ...job,
          status: 'saved',
          progress: 100,
          downloadUrl: result.downloadUrl,
          filename: finalFilename,
          durationSeconds: result.durationSeconds ?? job.durationSeconds,
        }));
        scheduleAutoDismiss(id, savedToastTtlMs);
        return;
      }

      if (result.blob && result.blob.size > 0) {
        const blobUrl = URL.createObjectURL(result.blob);
        downloadClipBlob(result.blob, finalFilename);
        updateJob(id, (job) => ({
          ...job,
          status: 'saved',
          progress: 100,
          blobUrl,
          filename: finalFilename,
          durationSeconds: result.durationSeconds ?? job.durationSeconds,
        }));
        scheduleAutoDismiss(id, savedToastTtlMs);
        return;
      }

      throw new Error('Clip output was empty.');
    } catch (err) {
      if (
        abortController.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        dismissClipSaveJob(id);
        return;
      }

      const msg = err instanceof Error ? err.message : 'Unable to save clip.';
      updateJob(id, (job) => ({
        ...job,
        status: 'error',
        error: msg,
      }));
      scheduleAutoDismiss(id, 12_000);
    }
  })();

  return id;
}

export function hasActiveClipSaves(): boolean {
  return jobs.some((job) => job.status === 'saving');
}

export function useClipSaveJobs(): ClipSaveJob[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
