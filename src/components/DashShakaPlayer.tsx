import {
  AlertCircle,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ChangeEvent,
  MouseEvent,
  PointerEvent,
  RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import shaka from 'shaka-player';
import {
  exitDocumentFullscreen,
  getFullscreenElement,
  isMobileDevice,
  requestElementFullscreen,
} from '../utils/device';
import {
  getActiveLiveDvrMeta,
  getDvrChunk,
  putDvrChunk,
  subscribeDvrEvictions,
  updateLiveDvrSessionMeta,
} from '../utils/liveDvrStore';
import {
  clearCachedDirectHlsSession,
  createDynamicHlsPlaylistTracker,
  createProtectedStreamSession,
  detectNodeBackendHost,
  detectSameOriginNodeBackend,
  DynamicHlsPlaylistTracker,
  extractEdgeCamIdFromUrl,
  fetchWithTimeout,
  getConfiguredEdgeProxyOrigins,
  getOrderedEdgeProxyCandidates,
  injectMpdBaseUrlIfNeeded,
  isDashStreamUrl,
  isDynamicHlsFeedUrl,
  isHlsStreamUrl,
  isProtectedVirtualUrl,
  markEdgeProxyFailed,
  markEdgeProxyHealthy,
  ProtectedStreamSession,
  requestServerStreamSession,
  resolveProtectedDashRequest,
} from '../utils/streamProtection';
import {
  captureVideoFrameDataUrl,
  PlaybackFrameStore,
} from '../utils/timelineThumbnails';
import { TimelinePreviewTooltip } from './TimelinePreviewTooltip';

interface DashShakaPlayerProps {
  src: string;
  streamType?: string;
  posterUrl?: string;
  dvrSessionId?: string | null;
  stageRef: RefObject<HTMLDivElement | null>;
  isControlsVisible: boolean;
  onControlsVisibilityChange: (visible: boolean) => void;
  onPlayingChange: (playing: boolean) => void;
  onMobileExitFullscreen: () => void;
}

interface QualityOption {
  height: number;
  label: string;
}

type WebkitVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSupportsPresentationMode?: (
    mode: 'inline' | 'fullscreen' | 'picture-in-picture'
  ) => boolean;
  webkitSetPresentationMode?: (
    mode: 'inline' | 'fullscreen' | 'picture-in-picture'
  ) => void;
  webkitPresentationMode?: 'inline' | 'fullscreen' | 'picture-in-picture';
};

interface WindowWithMediaSource extends Window {
  ManagedMediaSource?: typeof MediaSource;
}

interface ActiveDashDvrState {
  sessionId: string;
  originPeriodSec: number | null;
  anchorPeriodSec: number | null;
  minAvailablePeriodSec: number | null;
  startNumber: number | null;
  segDurationSec: number;
}

let activeDashDvrState: ActiveDashDvrState | null = null;

function formatDvrTimeLabel(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function applyDashDvrTimeShiftToMpdXml(xml: string): string {
  if (!activeDashDvrState) return xml;
  const availMatch = xml.match(/availabilityStartTime="([^"]+)"/i);
  const pubMatch = xml.match(/publishTime="([^"]+)"/i);
  if (!availMatch || !pubMatch) return xml;

  const availMs = Date.parse(availMatch[1]);
  const pubMs = Date.parse(pubMatch[1]);
  if (!Number.isFinite(availMs) || !Number.isFinite(pubMs) || pubMs <= availMs) {
    return xml;
  }

  const videoAdaptMatch = xml.match(
    /<AdaptationSet\b[^>]*mimeType="video\/mp4"[^>]*>([\s\S]*?)<\/AdaptationSet>/i
  );
  if (videoAdaptMatch) {
    const vBody = videoAdaptMatch[1];
    const startMatch = vBody.match(/\bstartNumber="(\d+)"/i);
    const tsMatch = vBody.match(/\btimescale="(\d+)"/i);
    const durMatch = vBody.match(/\bduration="(\d+)"/i);
    if (startMatch) {
      const parsedStart = Number.parseInt(startMatch[1], 10);
      if (Number.isFinite(parsedStart) && parsedStart > 0) {
        if (
          activeDashDvrState.startNumber !== null &&
          activeDashDvrState.startNumber !== parsedStart
        ) {
          // Period rolled over cleanly — reset persisted offsets to match new period
          activeDashDvrState.originPeriodSec = null;
          activeDashDvrState.anchorPeriodSec = null;
          activeDashDvrState.minAvailablePeriodSec = null;
        }
        activeDashDvrState.startNumber = parsedStart;
      }
    }
    if (tsMatch && durMatch) {
      const ts = Number.parseInt(tsMatch[1], 10);
      const dur = Number.parseInt(durMatch[1], 10);
      if (ts > 0 && dur > 0) {
        activeDashDvrState.segDurationSec = dur / ts;
      }
    }
  }

  const liveEdgeSec = Math.max(0, (pubMs - availMs) / 1000 - 18);
  if (
    activeDashDvrState.originPeriodSec === null ||
    activeDashDvrState.originPeriodSec > liveEdgeSec + 120
  ) {
    activeDashDvrState.originPeriodSec = Math.max(0, liveEdgeSec - 8);
    activeDashDvrState.anchorPeriodSec = null;
    activeDashDvrState.minAvailablePeriodSec = null;
    updateLiveDvrSessionMeta(activeDashDvrState.sessionId, {
      originPeriodSec: activeDashDvrState.originPeriodSec,
      anchorPeriodSec: undefined,
      minAvailablePeriodSec: undefined,
    });
  }

  const floorSec = Math.max(
    activeDashDvrState.originPeriodSec,
    activeDashDvrState.minAvailablePeriodSec ?? 0
  );
  const depthSec = Math.max(120, Math.ceil(liveEdgeSec - floorSec + 36));
  if (/timeShiftBufferDepth="[^"]+"/i.test(xml)) {
    return xml.replace(/timeShiftBufferDepth="[^"]+"/i, `timeShiftBufferDepth="PT${depthSec}S"`);
  }
  return xml.replace(/(<MPD\b[^>]*>)/i, (m) =>
    m.replace(/>$/, ` timeShiftBufferDepth="PT${depthSec}S">`)
  );
}

function extractShakaHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const shakaErr = err as { code?: unknown; data?: unknown; status?: unknown };
  if (typeof shakaErr.status === 'number' && shakaErr.status >= 400 && shakaErr.status < 600) {
    return shakaErr.status;
  }
  if (
    shakaErr.code === shaka.util.Error.Code.BAD_HTTP_STATUS &&
    Array.isArray(shakaErr.data)
  ) {
    const status = Number(shakaErr.data[1]);
    if (Number.isFinite(status) && status >= 400 && status < 600) {
      return status;
    }
  }
  if (Array.isArray(shakaErr.data)) {
    for (const item of shakaErr.data) {
      if (typeof item === 'number' && item >= 400 && item < 600) {
        return item;
      }
    }
  }
  return null;
}

function describeHttpStreamError(status: number | null): string {
  if (status === 400) {
    return 'Error 400: Edge proxy rejected stream — proxy server needs the latest update.';
  }
  if (status === 403) {
    return 'Error 403: Access denied — stream token expired or blocked.';
  }
  if (status === 404) {
    return 'Error 404: Stream not found — live feed is currently offline.';
  }
  if (status === 401) {
    return 'Error 401: Unauthorized — stream authentication failed.';
  }
  if (status === 410) {
    return 'Error 410: Stream ended or no longer available.';
  }
  if (status === 429) {
    return 'Error 429: Too many requests — please wait and retry.';
  }
  if (status !== null && status >= 500) {
    return `Error ${status}: Stream server unavailable.`;
  }
  if (status !== null && status >= 400) {
    return `Error ${status}: Unable to load stream.`;
  }
  return 'Stream connection failed — live feed may be offline.';
}

interface ClientLiveSpec {
  camId: '1' | '2' | '3';
  baseDir: string;
  authQuery: string;
  fullQuery?: string;
  keyHex: string;
  videoPrefix: 'manifest_' | 'manifest';
  availStart: string;
  p2StartNum: number;
  periodStartSec: number;
  clockOffsetMs: number;
  verifiedAtMs: number;
  cryptoKeyPromise: Promise<CryptoKey> | null;
}

const CLIENT_LIVE_SPECS: Record<'1' | '2' | '3', ClientLiveSpec> = {
  '1': {
    camId: '1',
    baseDir: 'https://absp-live.akamaized.net/dash/live/2099522/pbbcollaballaccesslivestream/',
    authQuery:
      '?hdntl=exp=1796828814~acl=%2f*~id=7eb558eb-431c-4f7d-80dc-6ab7275f4d37~data=hdntl~hmac=9a9dc7fbd89b0d4b8cf2724be2caf7662df5deb141691b5654b48338925530ae',
    fullQuery:
      '?hdntl=exp=1796828814~acl=%2f*~id=7eb558eb-431c-4f7d-80dc-6ab7275f4d37~data=hdntl~hmac=9a9dc7fbd89b0d4b8cf2724be2caf7662df5deb141691b5654b48338925530ae&app_bundle=&app_name=iwant&app_store_url=&channel_name=PBBCollab30Extra&conparid=09f9149f-acaa-42ca-a18f-5e2735f5de6a&contentType=Live&content_id=09f9149f-acaa-42ca-a18f-5e2735f5de6a&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=26933c94-3800-59c8-895d-0c0c0be9101a&dnt=0&dur=50400&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=7eb558eb-431c-4f7d-80dc-6ab7275f4d37&title=PBBCollab30Extra&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%3B%20rv%3A161.0%29%20Gecko%2F20100101%20Firefox%2F161.0&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F09f9149f-acaa-42ca-a18f-5e2735f5de6a&us_privacy=1---&sentinel=awake',
    keyHex: '39876c3c4f32a11dee56078febbb67dd',
    videoPrefix: 'manifest_',
    availStart: '2026-12-07T01:24:46.000Z',
    p2StartNum: 1796606680,
    periodStartSec: 1796606686,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    cryptoKeyPromise: null,
  },
  '2': {
    camId: '2',
    baseDir:
      'https://absp-live.akamaized.net/dash/live/2099522/pinoybigbrothercollabedition30live/',
    authQuery:
      '?hdntl=exp=1796219123~acl=%2f*~id=33b3e72b-1d93-4a3d-a781-f0524796fcbf~data=hdntl~hmac=6ef999e3bb6d3369045dae8f218d737baf9906bfd7a94825ec423797919e0704',
    keyHex: 'f5e17f169ff05ea40c5d3f065f523942',
    videoPrefix: 'manifest',
    availStart: '2026-12-02T10:16:24.000Z',
    p2StartNum: 1796206579,
    periodStartSec: 1796206584,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    cryptoKeyPromise: null,
  },
  '3': {
    camId: '3',
    baseDir: 'https://abslive.akamaized.net/dash/live/2027618/pbbhousetalk/',
    authQuery: '',
    keyHex: '39876c3c4f32a11dee56078febbb67dd',
    videoPrefix: 'manifest_',
    availStart: '2026-12-07T01:36:28.000Z',
    p2StartNum: 1796607382,
    periodStartSec: 1796607388,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    cryptoKeyPromise: null,
  },
};

function readAscii4(u8: Uint8Array, off: number): string {
  return String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
}

function writeAscii4(u8: Uint8Array, off: number, text: string): void {
  for (let i = 0; i < 4; i += 1) {
    u8[off + i] = text.charCodeAt(i);
  }
}

function getTrakHandlerType(u8: Uint8Array, start: number, end: number): string | null {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = start;
  while (off + 8 <= end) {
    let sz = view.getUint32(off, false);
    const tp = readAscii4(u8, off + 4);
    if (sz === 0) sz = end - off;
    if (sz < 8 || off + sz > end) break;
    if (tp === 'mdia') {
      let mOff = off + 8;
      while (mOff + 8 <= off + sz) {
        let mSz = view.getUint32(mOff, false);
        const mTp = readAscii4(u8, mOff + 4);
        if (mSz === 0) mSz = off + sz - mOff;
        if (mSz < 8 || mOff + mSz > off + sz) break;
        if (mTp === 'hdlr' && mOff + 20 <= off + sz) {
          return readAscii4(u8, mOff + 16);
        }
        mOff += mSz;
      }
    }
    off += sz;
  }
  return null;
}

function getTrakId(u8: Uint8Array, start: number, end: number): number | null {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = start;
  while (off + 8 <= end) {
    let sz = view.getUint32(off, false);
    const tp = readAscii4(u8, off + 4);
    if (sz === 0) sz = end - off;
    if (sz < 8 || off + sz > end) break;
    if (tp === 'tkhd' && off + 32 <= end) {
      const ver = u8[off + 8];
      return view.getUint32(off + (ver === 0 ? 20 : 28), false);
    }
    off += sz;
  }
  return null;
}

function cleanMp4InitInPlace(u8: Uint8Array): Uint8Array {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const removedTrackIds = new Set<number>();

  const walk = (start: number, end: number) => {
    let off = start;
    while (off + 8 <= end) {
      let sz = view.getUint32(off, false);
      const tp = readAscii4(u8, off + 4);
      if (sz === 0) sz = end - off;
      if (sz < 8 || off + sz > end) break;
      if (tp === 'pssh' || tp === 'sinf') {
        writeAscii4(u8, off + 4, 'free');
        u8.fill(0, off + 8, off + sz);
      } else if (tp === 'trak') {
        const handler = getTrakHandlerType(u8, off + 8, off + sz);
        if (handler && handler !== 'vide' && handler !== 'soun') {
          const trackId = getTrakId(u8, off + 8, off + sz);
          if (trackId !== null) removedTrackIds.add(trackId);
          writeAscii4(u8, off + 4, 'free');
          u8.fill(0, off + 8, off + sz);
        } else {
          walk(off + 8, off + sz);
        }
      } else if (tp === 'trex' && off + 16 <= end) {
        const trackId = view.getUint32(off + 12, false);
        if (removedTrackIds.has(trackId)) {
          writeAscii4(u8, off + 4, 'free');
          u8.fill(0, off + 8, off + sz);
        }
      } else if (tp === 'encv') {
        writeAscii4(u8, off + 4, 'avc1');
        walk(off + 86, off + sz);
      } else if (tp === 'enca') {
        writeAscii4(u8, off + 4, 'mp4a');
        walk(off + 36, off + sz);
      } else if (tp === 'stsd') {
        walk(off + 16, off + sz);
      } else if (
        tp === 'moov' ||
        tp === 'mvex' ||
        tp === 'mdia' ||
        tp === 'minf' ||
        tp === 'stbl'
      ) {
        walk(off + 8, off + sz);
      }
      off += sz;
    }
  };
  walk(0, u8.byteLength);
  return u8;
}

async function getClientCryptoKey(spec: ClientLiveSpec): Promise<CryptoKey> {
  if (!spec.cryptoKeyPromise) {
    const clean = spec.keyHex.replace(/[^0-9a-fA-F]/g, '');
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    spec.cryptoKeyPromise = window.crypto.subtle.importKey(
      'raw',
      bytes.buffer as ArrayBuffer,
      { name: 'AES-CTR' },
      false,
      ['decrypt']
    );
  }
  return spec.cryptoKeyPromise;
}

async function decryptMp4SegmentInPlace(u8: Uint8Array, cryptoKey: CryptoKey): Promise<Uint8Array> {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = 0;

  while (off + 8 <= u8.byteLength) {
    let sz = view.getUint32(off, false);
    const tp = readAscii4(u8, off + 4);
    if (sz === 0) sz = u8.byteLength - off;
    if (sz < 8 || off + sz > u8.byteLength) break;

    if (tp === 'moov') {
      cleanMp4InitInPlace(u8.subarray(off, off + sz));
    } else if (tp === 'moof') {
      const moofOff = off;
      const moofEnd = off + sz;
      const trafs: Array<{
        defSize: number;
        trunBox: { offset: number; size: number };
        sencBox: { offset: number; size: number };
      }> = [];

      let p = moofOff + 8;
      while (p + 8 <= moofEnd) {
        let bsz = view.getUint32(p, false);
        const btp = readAscii4(u8, p + 4);
        if (bsz === 0) bsz = moofEnd - p;
        if (bsz < 8 || p + bsz > moofEnd) break;

        if (btp === 'pssh') {
          writeAscii4(u8, p + 4, 'free');
          u8.fill(0, p + 8, p + bsz);
        } else if (btp === 'traf') {
          let defSize = 0;
          let trunBox: { offset: number; size: number } | null = null;
          let sencBox: { offset: number; size: number } | null = null;
          let q = p + 8;
          const trafEnd = p + bsz;

          while (q + 8 <= trafEnd) {
            let csz = view.getUint32(q, false);
            const ctp = readAscii4(u8, q + 4);
            if (csz === 0) csz = trafEnd - q;
            if (csz < 8 || q + csz > trafEnd) break;

            if (ctp === 'tfhd') {
              const fl = view.getUint32(q + 8, false) & 0xffffff;
              let r = q + 16;
              if (fl & 1) r += 8;
              if (fl & 2) r += 4;
              if (fl & 8) r += 4;
              if ((fl & 0x10) !== 0 && r + 4 <= q + csz) {
                defSize = view.getUint32(r, false);
              }
            } else if (ctp === 'trun') {
              trunBox = { offset: q, size: csz };
            } else if (ctp === 'senc') {
              sencBox = { offset: q, size: csz };
            } else if (
              ctp === 'pssh' ||
              ctp === 'saio' ||
              ctp === 'saiz' ||
              ctp === 'sbgp' ||
              ctp === 'sgpd'
            ) {
              writeAscii4(u8, q + 4, 'free');
              u8.fill(0, q + 8, q + csz);
            }
            q += csz;
          }

          if (trunBox && sencBox) {
            trafs.push({ defSize, trunBox, sencBox });
          }
        }
        p += bsz;
      }

      for (const traf of trafs) {
        const { defSize, trunBox, sencBox } = traf;
        const trunFlags = view.getUint32(trunBox.offset + 8, false) & 0xffffff;
        const sampleCount = view.getUint32(trunBox.offset + 12, false);
        let tPos = trunBox.offset + 16;
        let dataOffset = 0;

        if (trunFlags & 0x01) {
          dataOffset = view.getInt32(tPos, false);
          tPos += 4;
        }
        if (trunFlags & 0x04) {
          tPos += 4;
        }

        const sampleSizes = new Uint32Array(sampleCount);
        for (let i = 0; i < sampleCount; i += 1) {
          if (trunFlags & 0x100) tPos += 4;
          if (trunFlags & 0x200) {
            sampleSizes[i] = view.getUint32(tPos, false);
            tPos += 4;
          } else {
            sampleSizes[i] = defSize;
          }
          if (trunFlags & 0x400) tPos += 4;
          if (trunFlags & 0x800) tPos += 4;
        }

        const sencFlags = view.getUint32(sencBox.offset + 8, false) & 0xffffff;
        const sencSampleCount = view.getUint32(sencBox.offset + 12, false);
        let sPos = sencBox.offset + 16;
        let mediaCursor = moofOff + dataOffset;
        const count = Math.min(sampleCount, sencSampleCount);

        for (let i = 0; i < count; i += 1) {
          const iv = new Uint8Array(16);
          for (let b = 0; b < 8; b += 1) {
            iv[b] = u8[sPos + b];
          }
          sPos += 8;

          const sampleSize = sampleSizes[i];
          if (sencFlags & 0x02) {
            const subCount = view.getUint16(sPos, false);
            sPos += 2;
            let subCursor = mediaCursor;
            let totalEncBytes = 0;
            const ranges: Array<{ start: number; len: number }> = [];

            for (let j = 0; j < subCount; j += 1) {
              const clearBytes = view.getUint16(sPos, false);
              const encBytes = view.getUint32(sPos + 2, false);
              sPos += 6;
              subCursor += clearBytes;
              if (encBytes > 0 && subCursor + encBytes <= u8.byteLength) {
                ranges.push({ start: subCursor, len: encBytes });
                totalEncBytes += encBytes;
              }
              subCursor += encBytes;
            }

            if (totalEncBytes > 0) {
              const combined = new Uint8Array(totalEncBytes);
              let writeOff = 0;
              for (const range of ranges) {
                combined.set(u8.subarray(range.start, range.start + range.len), writeOff);
                writeOff += range.len;
              }
              const decryptedBuf = await window.crypto.subtle.decrypt(
                { name: 'AES-CTR', counter: iv, length: 64 },
                cryptoKey,
                combined
              );
              const decrypted = new Uint8Array(decryptedBuf);
              let readOff = 0;
              for (const range of ranges) {
                u8.set(decrypted.subarray(readOff, readOff + range.len), range.start);
                readOff += range.len;
              }
            }
          } else if (sampleSize > 0 && mediaCursor + sampleSize <= u8.byteLength) {
            const cipherSlice = u8.slice(mediaCursor, mediaCursor + sampleSize);
            const decryptedBuf = await window.crypto.subtle.decrypt(
              { name: 'AES-CTR', counter: iv, length: 64 },
              cryptoKey,
              cipherSlice
            );
            u8.set(new Uint8Array(decryptedBuf), mediaCursor);
          }

          mediaCursor += sampleSize;
        }

        writeAscii4(u8, sencBox.offset + 4, 'free');
        u8.fill(0, sencBox.offset + 8, sencBox.offset + sencBox.size);
      }
    }

    off += sz;
  }

  return u8;
}

function buildClientMpdXml(spec: ClientLiveSpec): string {
  const pubIso = new Date(Date.now() + spec.clockOffsetMs).toISOString();
  const periodStartSec = spec.periodStartSec || Math.floor(Date.parse(spec.availStart) / 1000);
  const periodStartIso = new Date(periodStartSec * 1000).toISOString();

  const videoReps =
    spec.videoPrefix === 'manifest'
      ? `      <Representation id="1" width="1920" height="1080" bandwidth="4000000" codecs="avc1.4d4029">
        <SegmentTemplate media="manifest1080p_$Number$.mp4" initialization="manifest1080p_init.mp4"/>
      </Representation>
      <Representation id="2" width="1280" height="720" bandwidth="2500000" codecs="avc1.4d4029">
        <SegmentTemplate media="manifest720p_$Number$.mp4" initialization="manifest720p_init.mp4"/>
      </Representation>
      <Representation id="3" width="854" height="480" bandwidth="1000000" codecs="avc1.4d4029">
        <SegmentTemplate media="manifest480p_$Number$.mp4" initialization="manifest480p_init.mp4"/>
      </Representation>
      <Representation id="4" width="640" height="360" bandwidth="500000" codecs="avc1.4d4029">
        <SegmentTemplate media="manifest360p_$Number$.mp4" initialization="manifest360p_init.mp4"/>
      </Representation>`
      : `      <Representation id="1" width="1920" height="1080" bandwidth="4000000" codecs="avc1.4d4028">
        <SegmentTemplate media="manifest_1080p_$Number$.mp4" initialization="manifest_1080p_init.mp4"/>
      </Representation>
      <Representation id="2" width="1280" height="720" bandwidth="2000000" codecs="avc1.4d401f">
        <SegmentTemplate media="manifest_720p_$Number$.mp4" initialization="manifest_720p_init.mp4"/>
      </Representation>
      <Representation id="3" width="640" height="360" bandwidth="1000000" codecs="avc1.4d401e">
        <SegmentTemplate media="manifest_360p_$Number$.mp4" initialization="manifest_360p_init.mp4"/>
      </Representation>
      <Representation id="4" width="320" height="180" bandwidth="500000" codecs="avc1.4d400d">
        <SegmentTemplate media="manifest_180p_$Number$.mp4" initialization="manifest_180p_init.mp4"/>
      </Representation>`;

  return `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" minimumUpdatePeriod="PT60S" availabilityStartTime="${periodStartIso}" timeShiftBufferDepth="PT120S" minBufferTime="PT4.000S" suggestedPresentationDelay="PT18S" profiles="urn:mpeg:dash:profile:isoff-live:2011" publishTime="${pubIso}">
  <Period start="PT0S" id="p_${spec.p2StartNum}">
    <AdaptationSet mimeType="video/mp4" frameRate="30000/1001" segmentAlignment="true" subsegmentAlignment="true" startWithSAP="1" subsegmentStartsWithSAP="1" bitstreamSwitching="false">
      <SegmentTemplate timescale="90000" duration="360360" startNumber="${spec.p2StartNum}"/>
${videoReps}
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="true" startWithSAP="1">
      <SegmentTemplate timescale="48000" media="manifest_audio_$Number$.mp4" initialization="manifest_audio_init.mp4" duration="192192" startNumber="${spec.p2StartNum}"/>
      <Representation id="5" bandwidth="96000" audioSamplingRate="48000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
  <UTCTiming schemeIdUri="urn:mpeg:dash:utc:direct:2014" value="${pubIso}"/>
</MPD>`;
}

function appendClientStreamQuery(baseUrl: string, authQuery: string, extraParams = ''): string {
  const base = baseUrl.split('?')[0];
  const q = authQuery.replace(/^\?/, '');
  const extra = extraParams.replace(/^[?&]/, '');
  const parts = [q, extra].filter(Boolean);
  return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
}

async function probeClientInitTiming(spec: ClientLiveSpec): Promise<{
  initSec: number;
  srvNowSec: number;
  clockOffsetMs: number;
} | null> {
  try {
    const url = appendClientStreamQuery(
      `${spec.baseDir}${spec.videoPrefix}360p_init.mp4`,
      spec.authQuery,
      `_cb=${Date.now()}`
    );
    const res = await fetch(url, { method: 'GET', referrerPolicy: 'no-referrer' });
    if (!res.ok) return null;
    await res.arrayBuffer();
    const lmStr = res.headers.get('last-modified') || '';
    const dtStr = res.headers.get('date') || '';
    const lmMs = lmStr ? Date.parse(lmStr) : 0;
    const dtMs = dtStr ? Date.parse(dtStr) : Date.now();
    const validSrvMs = dtMs > 0 ? dtMs : Date.now();
    const initSec =
      lmMs > 0 ? Math.floor(lmMs / 1000) : Math.floor(Date.parse(spec.availStart) / 1000);
    return {
      initSec,
      srvNowSec: Math.floor(validSrvMs / 1000),
      clockOffsetMs: validSrvMs - Date.now(),
    };
  } catch {
    return null;
  }
}

async function probeClientSegmentSidx(
  spec: ClientLiveSpec,
  segNum: number
): Promise<{
  startNum: number;
  periodStartSec: number;
  clockOffsetMs: number;
} | null> {
  if (!Number.isFinite(segNum) || segNum <= 0) return null;
  try {
    const url = appendClientStreamQuery(
      `${spec.baseDir}${spec.videoPrefix}360p_${segNum}.mp4`,
      spec.authQuery
    );
    const res = await fetch(url, {
      method: 'GET',
      referrerPolicy: 'no-referrer',
      headers: { Range: 'bytes=0-255' },
    });
    if (!res.ok) return null;

    const u8 = new Uint8Array(await res.arrayBuffer());
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let off = 0;

    while (off + 8 <= u8.byteLength) {
      const sz = dv.getUint32(off, false);
      const tp = readAscii4(u8, off + 4);
      if (tp === 'sidx' && off + 24 <= u8.byteLength) {
        const ver = u8[off + 8];
        const ept =
          ver === 0
            ? dv.getUint32(off + 20, false)
            : off + 28 <= u8.byteLength
              ? dv.getUint32(off + 20, false) * 4294967296 + dv.getUint32(off + 24, false)
              : 3003;
        const segIdx = Math.max(0, Math.round((ept - 3003) / 360360));
        const startNum = segNum - segIdx;
        const lmStr = res.headers.get('last-modified') || '';
        const dtStr = res.headers.get('date') || '';
        const lmMs = lmStr ? Date.parse(lmStr) : 0;
        const dtMs = dtStr ? Date.parse(dtStr) : 0;
        const periodStartSec =
          lmMs > 0
            ? Math.round(lmMs / 1000 - segIdx * 4.004)
            : startNum === spec.p2StartNum && spec.periodStartSec > 0
              ? spec.periodStartSec
              : startNum + (spec.camId === '1' ? 6 : 5);
        const clockOffsetMs = dtMs > 0 ? dtMs - Date.now() : 0;
        return { startNum, periodStartSec, clockOffsetMs };
      }
      if (sz < 8) break;
      off += sz;
    }
  } catch {
    // Ignore probe errors
  }
  return null;
}

async function ensureClientPeriodSynced(
  camId: '1' | '2' | '3',
  forceRescan = false
): Promise<ClientLiveSpec> {
  const spec = CLIENT_LIVE_SPECS[camId];
  // Only probe if explicitly resyncing after a 404; otherwise use the verified period constants immediately
  if (!forceRescan && spec.p2StartNum > 0 && spec.periodStartSec > 0) {
    return spec;
  }
  if (!forceRescan && spec.verifiedAtMs > 0 && Date.now() - spec.verifiedAtMs < 20000) {
    return spec;
  }

  const init = await probeClientInitTiming(spec);
  const srvNowSec = init?.srvNowSec || Math.floor((Date.now() + spec.clockOffsetMs) / 1000);
  if (init && Number.isFinite(init.clockOffsetMs)) {
    spec.clockOffsetMs = init.clockOffsetMs;
  }

  if (spec.p2StartNum && spec.periodStartSec) {
    const curEst =
      spec.p2StartNum + Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / 4.004) - 3);
    const curHit =
      (await probeClientSegmentSidx(spec, curEst)) ||
      (await Promise.all([curEst - 3, curEst + 2].map((s) => probeClientSegmentSidx(spec, s)))).find(
        Boolean
      );
    if (curHit) {
      const keepStable =
        spec.p2StartNum === curHit.startNum &&
        spec.periodStartSec > 0 &&
        curHit.periodStartSec > 0 &&
        Math.abs(curHit.periodStartSec - spec.periodStartSec) <= 2;
      spec.p2StartNum = curHit.startNum;
      spec.periodStartSec = keepStable
        ? spec.periodStartSec
        : curHit.periodStartSec || spec.periodStartSec;
      if (curHit.clockOffsetMs !== 0) {
        spec.clockOffsetMs = curHit.clockOffsetMs;
      }
      spec.verifiedAtMs = Date.now();
      return spec;
    }
  }

  if (init && init.initSec > 0) {
    const elapsed = Math.max(0, srvNowSec - init.initSec);
    const estFromInit = init.initSec - 1 + Math.max(0, Math.floor(elapsed / 4.004) - 3);
    const initHit =
      (await probeClientSegmentSidx(spec, estFromInit)) ||
      (
        await Promise.all(
          [estFromInit - 3, estFromInit - 8, estFromInit + 2].map((s) =>
            probeClientSegmentSidx(spec, s)
          )
        )
      ).find(Boolean);
    if (initHit) {
      spec.p2StartNum = initHit.startNum;
      spec.periodStartSec = initHit.periodStartSec || initHit.startNum + 6;
      if (initHit.clockOffsetMs !== 0) {
        spec.clockOffsetMs = initHit.clockOffsetMs;
      }
      spec.verifiedAtMs = Date.now();
      return spec;
    }
  }

  // Fast coarse scan (72h at 480s step) then fine 12h fallback
  const anchorOffset = spec.camId === '1' ? 6 : 5;
  const seen = new Set<number>();
  const coarseSegs: number[] = [];
  for (let T = srvNowSec - 12; T >= srvNowSec - 259200; T -= 480) {
    const est = T - anchorOffset + Math.max(0, Math.floor((srvNowSec - T) / 4.004));
    if (!seen.has(est)) {
      seen.add(est);
      coarseSegs.push(est);
    }
  }
  for (let i = 0; i < coarseSegs.length; i += 16) {
    const batch = coarseSegs.slice(i, i + 16);
    const hits = await Promise.all(batch.map((seg) => probeClientSegmentSidx(spec, seg)));
    const found = hits.find(Boolean);
    if (found) {
      spec.p2StartNum = found.startNum;
      spec.periodStartSec = found.periodStartSec || found.startNum + anchorOffset;
      if (found.clockOffsetMs !== 0) {
        spec.clockOffsetMs = found.clockOffsetMs;
      }
      spec.verifiedAtMs = Date.now();
      return spec;
    }
  }

  const fineSegs: number[] = [];
  for (let T = srvNowSec - 24; T >= srvNowSec - 43200; T -= 36) {
    const est = T - anchorOffset + Math.max(0, Math.floor((srvNowSec - T) / 4.004));
    if (!seen.has(est)) {
      seen.add(est);
      fineSegs.push(est);
    }
  }
  for (let i = 0; i < fineSegs.length; i += 16) {
    const batch = fineSegs.slice(i, i + 16);
    const hits = await Promise.all(batch.map((seg) => probeClientSegmentSidx(spec, seg)));
    const found = hits.find(Boolean);
    if (found) {
      spec.p2StartNum = found.startNum;
      spec.periodStartSec = found.periodStartSec || found.startNum + anchorOffset;
      if (found.clockOffsetMs !== 0) {
        spec.clockOffsetMs = found.clockOffsetMs;
      }
      spec.verifiedAtMs = Date.now();
      return spec;
    }
  }

  return spec;
}

let clientEdgeModeDetected: boolean | null = null;
const clientDirectOriginBlockedAtByCam = new Map<string, number>();
function isClientDirectOriginBlocked(camId?: string | null): boolean {
  const key = camId || 'global';
  const blockedAt = clientDirectOriginBlockedAtByCam.get(key) || 0;
  return blockedAt > 0 && Date.now() - blockedAt < 30_000;
}
function markClientDirectOriginBlocked(blocked: boolean, camId?: string | null): void {
  const key = camId || 'global';
  if (blocked) {
    clientDirectOriginBlockedAtByCam.set(key, Date.now());
  } else {
    clientDirectOriginBlockedAtByCam.delete(key);
  }
}
const activeIframeBridgeOriginByCam = new Map<string, string>();
const dynamicHlsTrackersBySid = new Map<string, DynamicHlsPlaylistTracker>();
let shakaEdgeSchemeRegistered = false;

export function unregisterDynamicHlsSids(sids: Iterable<string>): void {
  for (const sid of sids) {
    dynamicHlsTrackersBySid.delete(sid);
  }
}

interface BridgeFrameEntry {
  baseOrigin: string;
  iframeOrigin: string;
  iframe: HTMLIFrameElement;
  ready: boolean;
  readyPromise: Promise<boolean>;
  resolveReady: (ok: boolean) => void;
  failedAt: number;
}

interface PendingBridgeRequest {
  iframeOrigin: string;
  camId: '1' | '2' | '3';
  resolve: (val: { data: ArrayBuffer; contentType: string; status: number } | null) => void;
  reject: (err: unknown) => void;
  timer: number;
  cleanupAbort?: () => void;
}

const bridgeFramesByBase = new Map<string, BridgeFrameEntry>();
const pendingBridgeRequests = new Map<string, PendingBridgeRequest>();
let bridgeListenerAttached = false;
let bridgeRequestSeq = 0;

function ensureBridgeListenerAttached(): void {
  if (bridgeListenerAttached || typeof window === 'undefined') return;
  bridgeListenerAttached = true;

  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as
      | {
          type?: string;
          id?: string;
          status?: number;
          contentType?: string;
          data?: ArrayBuffer;
          timing?: {
            p2StartNum?: number;
            periodStartSec?: number;
            clockOffsetMs?: number;
          } | null;
        }
      | null
      | undefined;

    if (!data || typeof data !== 'object') return;

    if (data.type === 'cx-bridge-ready' || data.type === 'cx-bridge-pong') {
      for (const entry of bridgeFramesByBase.values()) {
        if (entry.iframeOrigin === event.origin && event.source === entry.iframe.contentWindow) {
          entry.ready = true;
          entry.failedAt = 0;
          entry.resolveReady(true);
        }
      }
      return;
    }

    if (data.type === 'cx-bridge-response' && typeof data.id === 'string') {
      const pending = pendingBridgeRequests.get(data.id);
      if (!pending || pending.iframeOrigin !== event.origin) return;

      pendingBridgeRequests.delete(data.id);
      window.clearTimeout(pending.timer);
      pending.cleanupAbort?.();

      if (data.timing && typeof data.timing === 'object') {
        const spec = CLIENT_LIVE_SPECS[pending.camId];
        if (
          spec &&
          typeof data.timing.p2StartNum === 'number' &&
          Number.isFinite(data.timing.p2StartNum) &&
          data.timing.p2StartNum > 0
        ) {
          spec.p2StartNum = data.timing.p2StartNum;
        }
        if (
          spec &&
          typeof data.timing.periodStartSec === 'number' &&
          Number.isFinite(data.timing.periodStartSec) &&
          data.timing.periodStartSec > 0
        ) {
          spec.periodStartSec = data.timing.periodStartSec;
        }
        if (
          spec &&
          typeof data.timing.clockOffsetMs === 'number' &&
          Number.isFinite(data.timing.clockOffsetMs)
        ) {
          spec.clockOffsetMs = data.timing.clockOffsetMs;
        }
      }

      const buf = data.data instanceof ArrayBuffer ? data.data : new ArrayBuffer(0);
      pending.resolve({
        data: buf,
        contentType: typeof data.contentType === 'string' ? data.contentType : 'video/mp4',
        status: typeof data.status === 'number' ? data.status : 502,
      });
    }
  });
}

async function ensureEdgeBridgeFrame(rawBaseUrl: string): Promise<BridgeFrameEntry | null> {
  if (typeof document === 'undefined') return null;
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl, window.location.origin);
  } catch {
    return null;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const baseOrigin = `${parsed.origin}${cleanPath}`;
  const iframeOrigin = parsed.origin;

  const existing = bridgeFramesByBase.get(baseOrigin);
  if (existing) {
    if (existing.ready) return existing;
    if (existing.failedAt > 0 && Date.now() - existing.failedAt < 30_000) {
      return null;
    }
    if (existing.failedAt > 0) {
      existing.iframe.remove();
      bridgeFramesByBase.delete(baseOrigin);
    } else {
      const ok = await existing.readyPromise;
      return ok ? existing : null;
    }
  }

  ensureBridgeListenerAttached();

  let resolveFn!: (ok: boolean) => void;
  let settled = false;
  const readyPromise = new Promise<boolean>((resolve) => {
    resolveFn = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
  });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.referrerPolicy = 'origin';
  iframe.style.position = 'fixed';
  iframe.style.width = '0px';
  iframe.style.height = '0px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.left = '-9999px';
  iframe.style.top = '-9999px';

  const entry: BridgeFrameEntry = {
    baseOrigin,
    iframeOrigin,
    iframe,
    ready: false,
    readyPromise,
    resolveReady: resolveFn,
    failedAt: 0,
  };
  bridgeFramesByBase.set(baseOrigin, entry);

  let postLoadTimer = 0;
  const overallTimer = window.setTimeout(() => {
    if (!entry.ready) {
      entry.failedAt = Date.now();
      resolveFn(false);
    }
  }, 4500);

  const finishWithStatus = (ok: boolean) => {
    window.clearTimeout(overallTimer);
    if (postLoadTimer) window.clearTimeout(postLoadTimer);
    if (!ok && !entry.ready) {
      entry.failedAt = Date.now();
    }
    resolveFn(ok);
  };

  iframe.addEventListener('load', () => {
    if (entry.ready) {
      finishWithStatus(true);
      return;
    }
    postLoadTimer = window.setTimeout(() => {
      if (!entry.ready) {
        finishWithStatus(false);
      }
    }, 800);
  });

  iframe.addEventListener('error', () => {
    finishWithStatus(false);
  });

  const hostParent = document.body || document.documentElement;
  if (!hostParent) {
    bridgeFramesByBase.delete(baseOrigin);
    return null;
  }
  hostParent.appendChild(iframe);
  iframe.src = `${baseOrigin}/edge-bridge.html`;

  const ok = await readyPromise;
  window.clearTimeout(overallTimer);
  if (postLoadTimer) window.clearTimeout(postLoadTimer);
  if (!ok) {
    entry.failedAt = Date.now();
    iframe.remove();
    return null;
  }
  return entry;
}

async function resolveEdgeRequestViaIframeBridge(
  baseOrigin: string,
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ data: ArrayBuffer; contentType: string; status: number } | null> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  try {
    const parsedUrl = new URL(rawUrl, window.location.origin);
    const match = parsedUrl.pathname.match(/\/api\/edge-fetch\/(1|2|3)\/([^/?#]+)$/);
    if (!match) return null;

    const camId = match[1] as '1' | '2' | '3';
    const fileName = match[2];
    const entry = await ensureEdgeBridgeFrame(baseOrigin);
    if (!entry || !entry.ready || !entry.iframe.contentWindow) {
      return null;
    }
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const spec = CLIENT_LIVE_SPECS[camId];
    const reqId = `br_${++bridgeRequestSeq}_${Date.now().toString(36)}`;
    const forceResync = parsedUrl.searchParams.get('resync') === '1';

    return await new Promise<{ data: ArrayBuffer; contentType: string; status: number } | null>(
      (resolve, reject) => {
        const cleanupAbort = signal
          ? () => {
              signal.removeEventListener('abort', onAbort);
            }
          : undefined;

        const timer = window.setTimeout(() => {
          pendingBridgeRequests.delete(reqId);
          cleanupAbort?.();
          resolve(null);
        }, 14000);

        const onAbort = () => {
          pendingBridgeRequests.delete(reqId);
          window.clearTimeout(timer);
          cleanupAbort?.();
          reject(new DOMException('Aborted', 'AbortError'));
        };

        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        pendingBridgeRequests.set(reqId, {
          iframeOrigin: entry.iframeOrigin,
          camId,
          resolve,
          reject,
          timer,
          cleanupAbort,
        });

        try {
          entry.iframe.contentWindow?.postMessage(
            {
              type: 'cx-bridge-fetch',
              id: reqId,
              camId,
              fileName,
              resync: forceResync,
              spec: {
                baseDir: spec.baseDir,
                authQuery: spec.authQuery,
                keyHex: spec.keyHex,
                videoPrefix: spec.videoPrefix,
                availStart: spec.availStart,
                p2StartNum: spec.p2StartNum,
                periodStartSec: spec.periodStartSec,
                clockOffsetMs: spec.clockOffsetMs,
              },
            },
            entry.iframeOrigin
          );
        } catch {
          pendingBridgeRequests.delete(reqId);
          window.clearTimeout(timer);
          cleanupAbort?.();
          resolve(null);
        }
      }
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return null;
  }
}

const BLOCKED_DIRECT_HOST_SUFFIXES = [
  'localhost',
  '127.0.0.1',
  '.dpdns.org',
  '.pages.dev',
  '.workers.dev',
  '.vercel.app',
  '.netlify.app',
  '.github.io',
  '.onrender.com',
];

function isHostnameBlockedByAkamai(host: string): boolean {
  const lower = host.toLowerCase();
  return BLOCKED_DIRECT_HOST_SUFFIXES.some((suffix) =>
    suffix.startsWith('.') ? lower.endsWith(suffix) : lower === suffix
  );
}

export function isKnownBlockedDirectOrigin(): boolean {
  return isHostnameBlockedByAkamai(window.location.hostname);
}

function isBlockedBridgeProxyOrigin(rawOrigin: string): boolean {
  try {
    const host = new URL(rawOrigin, window.location.origin).hostname;
    return isHostnameBlockedByAkamai(host);
  } catch {
    return true;
  }
}

function buildEdgeFetchUrlForOrigin(rawUrl: string, origin: string): string {
  if (!origin) return rawUrl;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.pathname.startsWith('/api/edge-fetch/')) {
      return `${origin}${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // Fallback to rawUrl
  }
  return rawUrl;
}

function parseClientIsoDurationSec(raw: string): number {
  const match = raw.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/i);
  if (!match) return 0;
  return (
    Number.parseFloat(match[1] || '0') * 3600 +
    Number.parseFloat(match[2] || '0') * 60 +
    Number.parseFloat(match[3] || '0')
  );
}

async function probeClientManifestMpdFallback(
  spec: ClientLiveSpec,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number }> {
  const manifestCandidates = Array.from(
    new Set(
      [
        `${spec.baseDir}manifest.mpd${spec.fullQuery || spec.authQuery}`,
        `${spec.baseDir}manifest.mpd${spec.authQuery}`,
      ].filter(Boolean)
    )
  );
  let lastStatus = 502;
  for (const mpdUrl of manifestCandidates) {
    try {
      const res = await fetch(mpdUrl, {
        method: 'GET',
        referrerPolicy: 'no-referrer',
        signal,
      });
      if (!res.ok) {
        lastStatus = res.status || lastStatus;
        continue;
      }
      const xml = await res.text();
      if (!xml.includes('<MPD')) {
        lastStatus = 502;
        continue;
      }
      const dtStr = res.headers.get('date') || '';
      const dtMs = dtStr ? Date.parse(dtStr) : 0;
      if (dtMs > 0) {
        spec.clockOffsetMs = dtMs - Date.now();
      }
      if (res.url) {
        try {
          const finalUrl = new URL(res.url);
          const hdntl = finalUrl.searchParams.get('hdntl');
          if (hdntl) {
            spec.authQuery = `?hdntl=${hdntl}`;
          }
          spec.baseDir = `${finalUrl.origin}${finalUrl.pathname.replace(/[^/]+$/, '')}`;
        } catch {
          // Ignore invalid redirect URL
        }
      }
      const availMatch = xml.match(/availabilityStartTime="([^"]+)"/i);
      const periods = [...xml.matchAll(/<Period\b([^>]*)>([\s\S]*?)<\/Period>/gi)];
      const activePeriod = periods.length > 0 ? periods[periods.length - 1] : null;
      if (activePeriod) {
        const periodAttrs = activePeriod[1] || '';
        const periodBody = activePeriod[2] || '';
        const periodStartMatch = periodAttrs.match(/\bstart="([^"]+)"/i);
        const availMs = availMatch ? Date.parse(availMatch[1]) : 0;
        const periodOffsetSec = periodStartMatch ? parseClientIsoDurationSec(periodStartMatch[1]) : 0;
        if (availMs > 0) {
          spec.availStart = availMatch![1];
          spec.periodStartSec = Math.round(availMs / 1000 + periodOffsetSec);
        }
        const videoAdaptMatch = periodBody.match(
          /<AdaptationSet\b[^>]*mimeType="video\/mp4"[^>]*>([\s\S]*?)<\/AdaptationSet>/i
        );
        if (videoAdaptMatch) {
          const vBody = videoAdaptMatch[1];
          const vStartMatch = vBody.match(/\bstartNumber="(\d+)"/i);
          if (vStartMatch) {
            spec.p2StartNum = Number.parseInt(vStartMatch[1], 10);
          }
          if (vBody.includes('manifest_360p') || vBody.includes('manifest_720p') || vBody.includes('manifest_1080p')) {
            spec.videoPrefix = 'manifest_';
          } else if (vBody.includes('manifest360p') || vBody.includes('manifest720p') || vBody.includes('manifest1080p')) {
            spec.videoPrefix = 'manifest';
          }
        }
        spec.verifiedAtMs = Date.now();
        return { ok: true, status: 200 };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastStatus = 502;
    }
  }
  return { ok: false, status: lastStatus };
}

async function resolveEdgeRequestClientSide(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ data: ArrayBuffer; contentType: string; status: number } | null> {
  try {
    const parsedUrl = new URL(rawUrl, window.location.origin);
    const match = parsedUrl.pathname.match(/\/api\/edge-fetch\/(1|2|3)\/([^/?#]+)$/);
    if (!match) return null;

    const camId = match[1] as '1' | '2' | '3';
    const fileName = match[2];

    if (isClientDirectOriginBlocked(camId)) {
      return {
        data: new ArrayBuffer(0),
        contentType: 'text/plain',
        status: 403,
      };
    }

    if (fileName === 'manifest.mpd') {
      const spec = CLIENT_LIVE_SPECS[camId];
      // Do one fast probe on the init URL (without extra cache-bust query params and without Referer)
      const probeUrl = appendClientStreamQuery(
        `${spec.baseDir}${spec.videoPrefix}360p_init.mp4`,
        spec.authQuery
      );
      let probeRes = await fetch(probeUrl, {
        method: 'GET',
        referrerPolicy: 'no-referrer',
        signal,
      });
      let manifestFallbackSynced = false;
      if (!probeRes.ok) {
        const mpdFallback = await probeClientManifestMpdFallback(spec, signal);
        if (mpdFallback.ok) {
          manifestFallbackSynced = true;
          const postMpdUrl = appendClientStreamQuery(
            `${spec.baseDir}${spec.videoPrefix}360p_init.mp4`,
            spec.authQuery
          );
          probeRes = await fetch(postMpdUrl, {
            method: 'GET',
            referrerPolicy: 'no-referrer',
            signal,
          });
        } else {
          const failStatus = mpdFallback.status === 403 || probeRes.status === 403 ? 403 : probeRes.status || mpdFallback.status || 502;
          if (failStatus === 403) {
            markClientDirectOriginBlocked(true, camId);
          }
          return {
            data: new ArrayBuffer(0),
            contentType: 'text/plain',
            status: failStatus,
          };
        }
      }
      if (!probeRes.ok && !manifestFallbackSynced) {
        if (probeRes.status === 403) {
          markClientDirectOriginBlocked(true, camId);
        }
        return {
          data: new ArrayBuffer(0),
          contentType: 'text/plain',
          status: probeRes.status || 502,
        };
      }

      const forceResync = !manifestFallbackSynced && parsedUrl.searchParams.get('resync') === '1';
      const syncedSpec = manifestFallbackSynced ? spec : await ensureClientPeriodSynced(camId, forceResync);
      const xml = buildClientMpdXml(syncedSpec);
      const encoded = new TextEncoder().encode(xml);
      return {
        data: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
        contentType: 'application/dash+xml; charset=utf-8',
        status: 200,
      };
    }

    const spec = CLIENT_LIVE_SPECS[camId];
    const isInit = fileName.endsWith('_init.mp4');
    const upstreamUrl = appendClientStreamQuery(
      `${spec.baseDir}${fileName}`,
      spec.authQuery
    );

    const res = await fetch(upstreamUrl, {
      method: 'GET',
      referrerPolicy: 'no-referrer',
      signal,
    });
    if (!res.ok) {
      if (res.status === 404 && !isInit) {
        spec.verifiedAtMs = 0;
      }
      if (res.status === 403) {
        markClientDirectOriginBlocked(true, camId);
      }
      return {
        data: new ArrayBuffer(0),
        contentType: 'text/plain',
        status: res.status || 502,
      };
    }

    const dtStr = res.headers.get('date') || '';
    if (dtStr) {
      const dtMs = Date.parse(dtStr);
      if (dtMs > 0) {
        spec.clockOffsetMs = dtMs - Date.now();
      }
    }

    const u8 = new Uint8Array(await res.arrayBuffer());
    if (isInit) {
      cleanMp4InitInPlace(u8);
    } else {
      const cryptoKey = await getClientCryptoKey(spec);
      await decryptMp4SegmentInPlace(u8, cryptoKey);
    }

    return {
      data: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength),
      contentType: fileName.includes('audio') ? 'audio/mp4' : 'video/mp4',
      status: 200,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return null;
  }
}

async function fetchEdgeOrClientFallback(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ data: ArrayBuffer; contentType: string; uri: string; status: number } | null> {
  const camId = extractEdgeCamIdFromUrl(rawUrl);
  const activeBridgeOrigin = camId ? activeIframeBridgeOriginByCam.get(camId) : undefined;
  if (activeBridgeOrigin) {
    const bridgeResult = await resolveEdgeRequestViaIframeBridge(activeBridgeOrigin, rawUrl, signal);
    if (!bridgeResult) {
      activeIframeBridgeOriginByCam.delete(camId!);
      return null;
    }
    return { ...bridgeResult, uri: rawUrl };
  }

  const configuredProxies = getConfiguredEdgeProxyOrigins(camId);
  const hasSameOrigin = await detectSameOriginNodeBackend();
  const canUseNodeBackendProxy = configuredProxies.length > 0 || hasSameOrigin;

  // On custom domains or static hosts without any proxy, or when browser-direct Akamai mode was activated, resolve via browser JS + WebCrypto
  if (
    !canUseNodeBackendProxy ||
    (clientEdgeModeDetected === true && !isKnownBlockedDirectOrigin() && !isClientDirectOriginBlocked(camId))
  ) {
    clientEdgeModeDetected = true;
    const directResult = await resolveEdgeRequestClientSide(rawUrl, signal);
    if (!directResult) return null;
    return { ...directResult, uri: rawUrl };
  }

  // On Node hosts without custom proxy overrides: try direct Akamai + WebCrypto first if origin isn't known-blocked
  if (
    clientEdgeModeDetected === null &&
    configuredProxies.length === 0 &&
    !isKnownBlockedDirectOrigin() &&
    !isClientDirectOriginBlocked(camId)
  ) {
    const directAttempt = await resolveEdgeRequestClientSide(rawUrl, signal);
    if (directAttempt && directAttempt.status === 200) {
      clientEdgeModeDetected = true;
      return { ...directAttempt, uri: rawUrl };
    }
    if (!directAttempt || directAttempt.status !== 403) {
      markClientDirectOriginBlocked(false, camId);
    }
    clientEdgeModeDetected = false;
  }

  const candidates = getOrderedEdgeProxyCandidates(hasSameOrigin, {
    includeCooledDown: false,
    camId,
  });
  let lastProxyStatus = 0;

  if (clientEdgeModeDetected !== true || configuredProxies.length > 0) {
    for (const origin of candidates) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const targetUrl = buildEdgeFetchUrlForOrigin(rawUrl, origin);
      try {
        const res = await fetchWithTimeout(targetUrl, { method: 'GET' }, 10000, signal);
        const ct = (res.headers.get('content-type') || '').toLowerCase();

        if (res.ok && !ct.includes('text/html')) {
          markEdgeProxyHealthy(origin);
          clientEdgeModeDetected = false;
          const buf = await res.arrayBuffer();
          return { data: buf, contentType: ct, uri: rawUrl, status: 200 };
        }

        lastProxyStatus = res.status || 502;
        markEdgeProxyFailed(origin);
      } catch (err) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
          throw err;
        }
        lastProxyStatus = 502;
        markEdgeProxyFailed(origin);
      }
    }
  }

  // Fall back to client-side WebCrypto resolution unless this domain's Origin is known-blocked by Akamai
  if (configuredProxies.length === 0 || (!isKnownBlockedDirectOrigin() && !isClientDirectOriginBlocked(camId))) {
    const fallback = await resolveEdgeRequestClientSide(rawUrl, signal);
    if (fallback) {
      return { ...fallback, uri: rawUrl };
    }
  }
  if (lastProxyStatus > 0) {
    return {
      data: new ArrayBuffer(0),
      contentType: 'text/plain',
      uri: rawUrl,
      status: lastProxyStatus,
    };
  }
  return null;
}

export function ensureShakaEdgeSchemeRegistered(): void {
  if (shakaEdgeSchemeRegistered) return;
  shakaEdgeSchemeRegistered = true;

  const handleEdgeScheme: shaka.extern.SchemePlugin = (
    uri,
    request,
    requestType,
    progressUpdated,
    headersReceived,
    minimumBytes
  ) => {
    const isVirtual = isProtectedVirtualUrl(uri);
    const isDirectEdgeUrl = /\/api\/edge-fetch\/(1|2|3)\//.test(uri);
    const parsedPathname = (() => {
      try {
        return new URL(uri, window.location.origin).pathname;
      } catch {
        return '';
      }
    })();
    const serverDashMatch = parsedPathname.match(/^\/api\/s\/dash\/[^/]+\/([^/?#]+)$/);
    const serverHlsMatch = parsedPathname.match(/^\/api\/s\/hls\/([^/]+)\/(.+\.m3u8)$/);
    const matchedVariantTracker = (() => {
      if (serverHlsMatch || !parsedPathname.toLowerCase().endsWith('.m3u8')) return null;
      for (const tracker of dynamicHlsTrackersBySid.values()) {
        if (tracker.ownsPlaylistUrl(uri)) {
          return tracker;
        }
      }
      return null;
    })();

    if (!isVirtual && !isDirectEdgeUrl && !serverDashMatch && !serverHlsMatch && !matchedVariantTracker) {
      return shaka.net.HttpFetchPlugin.parse(
        uri,
        request,
        requestType,
        progressUpdated,
        headersReceived || (() => {}),
        minimumBytes
      );
    }

    const abortController = new AbortController();
    let aborted = false;
    const promise = (async (): Promise<shaka.extern.Response> => {
      if (serverHlsMatch || matchedVariantTracker) {
        const sid = serverHlsMatch?.[1] || '';
        const hlsPath = serverHlsMatch?.[2] || '';
        const tracker = sid ? dynamicHlsTrackersBySid.get(sid) || null : matchedVariantTracker;
        const isMaster = serverHlsMatch ? hlsPath === 'master.m3u8' : Boolean(tracker?.isMasterRequestUrl(uri));

        const inlineMaster = isMaster && tracker ? tracker.getInitialMasterManifest() : undefined;
        if (isMaster && tracker && inlineMaster) {
          tracker.onMasterLoaded(inlineMaster, window.location.origin);
          const encodedInline = new TextEncoder().encode(inlineMaster);
          return {
            uri,
            originalUri: uri,
            data: encodedInline.buffer.slice(
              encodedInline.byteOffset,
              encodedInline.byteOffset + encodedInline.byteLength
            ),
            status: 200,
            headers: {
              'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
            },
            fromCache: false,
            originalRequest: request,
          };
        }

        let fetchUrl = uri;
        if (!isMaster && tracker) {
          fetchUrl = await tracker.resolvePlaylistFetchUrl(uri);
        }

        let serverRes = await fetch(fetchUrl, {
          method: 'GET',
          cache: 'no-store',
          signal: abortController.signal,
        });

        if (
          !isMaster &&
          tracker &&
          !serverRes.ok &&
          (serverRes.status === 401 || serverRes.status === 403 || serverRes.status === 410)
        ) {
          const freshUrl = await tracker.refreshAfterAuthFailure(uri);
          if (aborted) {
            throw new shaka.util.Error(
              shaka.util.Error.Severity.RECOVERABLE,
              shaka.util.Error.Category.NETWORK,
              shaka.util.Error.Code.OPERATION_ABORTED,
              uri,
              requestType
            );
          }
          if (freshUrl && freshUrl !== fetchUrl) {
            fetchUrl = freshUrl;
            serverRes = await fetch(fetchUrl, {
              method: 'GET',
              cache: 'no-store',
              signal: abortController.signal,
            });
          }
        }

        if (aborted) {
          throw new shaka.util.Error(
            shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.OPERATION_ABORTED,
            uri,
            requestType
          );
        }

        if (!serverRes.ok) {
          const isReauth =
            serverRes.status === 403 && serverRes.headers.get('x-stream-reauth') === '1';
          const effectiveStatus = isReauth ? 503 : serverRes.status || 502;
          const isCriticalStatus =
            isReauth ||
            serverRes.status === 404 ||
            serverRes.status === 403 ||
            serverRes.status === 401 ||
            serverRes.status === 410;
          throw new shaka.util.Error(
            isCriticalStatus
              ? shaka.util.Error.Severity.CRITICAL
              : shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS,
            uri,
            effectiveStatus,
            null,
            {},
            requestType
          );
        }

        let rawText = await serverRes.text();
        if (isMaster && tracker) {
          const base = new URL(serverRes.url || fetchUrl, window.location.origin).toString();
          tracker.onMasterLoaded(rawText, base);
        } else if (!isMaster && tracker) {
          rawText = await tracker.processChildManifest(fetchUrl, rawText);
          if (aborted) {
            throw new shaka.util.Error(
              shaka.util.Error.Severity.RECOVERABLE,
              shaka.util.Error.Category.NETWORK,
              shaka.util.Error.Code.OPERATION_ABORTED,
              uri,
              requestType
            );
          }
        }
        const encoded = new TextEncoder().encode(rawText);
        return {
          uri,
          originalUri: uri,
          data: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
          status: 200,
          headers: {
            'content-type':
              serverRes.headers.get('content-type') || 'application/vnd.apple.mpegurl; charset=utf-8',
          },
          fromCache: false,
          originalRequest: request,
        };
      }

      const dvrSid = activeDashDvrState?.sessionId || null;

      if (serverDashMatch) {
        const serverFileName = serverDashMatch[1];
        const isManifest = serverFileName === 'manifest.mpd';
        const isInit = serverFileName.endsWith('_init.mp4');
        const chunkKey = `dash:${serverFileName}`;

        if (!isManifest && dvrSid) {
          const cached = await getDvrChunk(dvrSid, chunkKey);
          if (aborted) {
            throw new shaka.util.Error(
              shaka.util.Error.Severity.RECOVERABLE,
              shaka.util.Error.Category.NETWORK,
              shaka.util.Error.Code.OPERATION_ABORTED,
              uri,
              requestType
            );
          }
          if (cached) {
            return {
              uri,
              originalUri: uri,
              data: cached.data,
              status: 200,
              headers: { 'content-type': cached.contentType },
              fromCache: true,
              originalRequest: request,
            };
          }
        }

        let serverRes: Response | null = null;
        let lastFetchErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const candidate = await fetch(uri, {
              method: 'GET',
              signal: abortController.signal,
            });
            serverRes = candidate;
            if (candidate.ok || candidate.status < 500 || attempt === 1 || aborted) {
              break;
            }
          } catch (err) {
            lastFetchErr = err;
            if (aborted || attempt === 1) {
              break;
            }
          }
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 250);
            abortController.signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(timer);
                resolve();
              },
              { once: true }
            );
          });
          if (aborted) {
            break;
          }
        }
        if (aborted) {
          throw new shaka.util.Error(
            shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.OPERATION_ABORTED,
            uri,
            requestType
          );
        }
        if (!serverRes) {
          throw new shaka.util.Error(
            shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS,
            uri,
            502,
            lastFetchErr ? String(lastFetchErr) : null,
            {},
            requestType
          );
        }
        if (!serverRes.ok) {
          const isReauthSession =
            serverRes.status === 403 && serverRes.headers.get('x-stream-reauth') === '1';
          throw new shaka.util.Error(
            isReauthSession || serverRes.status === 403 || serverRes.status === 401
              ? shaka.util.Error.Severity.CRITICAL
              : shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS,
            uri,
            isReauthSession ? 503 : serverRes.status || 502,
            null,
            {},
            requestType
          );
        }

        if (isManifest) {
          const rawXml = await serverRes.text();
          const dvrXml = applyDashDvrTimeShiftToMpdXml(rawXml);
          const encoded = new TextEncoder().encode(dvrXml);
          return {
            uri,
            originalUri: uri,
            data: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
            status: 200,
            headers: {
              'content-type':
                serverRes.headers.get('content-type') || 'application/dash+xml; charset=utf-8',
            },
            fromCache: false,
            originalRequest: request,
          };
        }

        const buf = await serverRes.arrayBuffer();
        const ct =
          serverRes.headers.get('content-type') ||
          (serverFileName.includes('audio') ? 'audio/mp4' : 'video/mp4');
        if (dvrSid && buf.byteLength > 0) {
          void putDvrChunk(dvrSid, chunkKey, buf, ct, isInit);
        }
        return {
          uri,
          originalUri: uri,
          data: buf,
          status: 200,
          headers: { 'content-type': ct },
          fromCache: false,
          originalRequest: request,
        };
      }

      let effectiveUrl = uri;
      let edgeFileName = '';

      if (isVirtual) {
        const resolvedSession = resolveProtectedDashRequest(uri);
        if (!resolvedSession.ok) {
          throw new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS,
            uri,
            403,
            null,
            {},
            requestType
          );
        }

        edgeFileName = resolvedSession.fileName;
        const edgeMatch = resolvedSession.originalUrl.match(/\/api\/edge-fetch\/(1|2|3)\//);
        if (edgeMatch) {
          const camId = edgeMatch[1];
          const resyncFlag =
            resolvedSession.isManifest && resolvedSession.searchParams.get('resync') === '1'
              ? '?resync=1'
              : '';
          effectiveUrl = `/api/edge-fetch/${camId}/${resolvedSession.fileName}${resyncFlag}`;
        } else {
          // Generic external .mpd stream added to mediaCatalog
          const upstreamTarget = resolvedSession.isManifest
            ? resolvedSession.originalUrl
            : new URL(resolvedSession.fileName, resolvedSession.originalUrl).toString();
          const upstreamRes = await fetch(upstreamTarget, {
            method: 'GET',
            signal: abortController.signal,
          });
          if (aborted) {
            throw new shaka.util.Error(
              shaka.util.Error.Severity.RECOVERABLE,
              shaka.util.Error.Category.NETWORK,
              shaka.util.Error.Code.OPERATION_ABORTED,
              uri,
              requestType
            );
          }
          if (!upstreamRes.ok) {
            throw new shaka.util.Error(
              shaka.util.Error.Severity.RECOVERABLE,
              shaka.util.Error.Category.NETWORK,
              shaka.util.Error.Code.BAD_HTTP_STATUS,
              uri,
              upstreamRes.status || 502,
              null,
              {},
              requestType
            );
          }
          if (resolvedSession.isManifest) {
            const rawXml = await upstreamRes.text();
            const rewrittenXml = applyDashDvrTimeShiftToMpdXml(
              injectMpdBaseUrlIfNeeded(rawXml, upstreamRes.url || upstreamTarget)
            );
            const encoded = new TextEncoder().encode(rewrittenXml);
            return {
              uri,
              originalUri: uri,
              data: encoded.buffer.slice(
                encoded.byteOffset,
                encoded.byteOffset + encoded.byteLength
              ),
              status: 200,
              headers: {
                'content-type':
                  upstreamRes.headers.get('content-type') || 'application/dash+xml',
              },
              fromCache: false,
              originalRequest: request,
            };
          }
          const buf = await upstreamRes.arrayBuffer();
          return {
            uri,
            originalUri: uri,
            data: buf,
            status: 200,
            headers: {
              'content-type': upstreamRes.headers.get('content-type') || 'video/mp4',
            },
            fromCache: false,
            originalRequest: request,
          };
        }
      } else {
        edgeFileName = parsedPathname.split('/').pop() || '';
      }

      const isManifestReq = edgeFileName === 'manifest.mpd';
      const isInitReq = edgeFileName.endsWith('_init.mp4');
      const chunkKey = `dash:${edgeFileName}`;

      if (!isManifestReq && edgeFileName && dvrSid) {
        const cached = await getDvrChunk(dvrSid, chunkKey);
        if (aborted) {
          throw new shaka.util.Error(
            shaka.util.Error.Severity.RECOVERABLE,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.OPERATION_ABORTED,
            uri,
            requestType
          );
        }
        if (cached) {
          return {
            uri,
            originalUri: uri,
            data: cached.data,
            status: 200,
            headers: { 'content-type': cached.contentType },
            fromCache: true,
            originalRequest: request,
          };
        }
      }

      const resolved = await fetchEdgeOrClientFallback(effectiveUrl, abortController.signal);
      if (aborted) {
        throw new shaka.util.Error(
          shaka.util.Error.Severity.RECOVERABLE,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.OPERATION_ABORTED,
          uri,
          requestType
        );
      }
      if (resolved && resolved.status === 200) {
        if (isManifestReq) {
          const rawXml = new TextDecoder().decode(resolved.data);
          const dvrXml = applyDashDvrTimeShiftToMpdXml(rawXml);
          const encoded = new TextEncoder().encode(dvrXml);
          return {
            uri,
            originalUri: uri,
            data: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
            status: 200,
            headers: { 'content-type': resolved.contentType },
            fromCache: false,
            originalRequest: request,
          };
        }
        if (edgeFileName && dvrSid && resolved.data.byteLength > 0) {
          void putDvrChunk(dvrSid, chunkKey, resolved.data, resolved.contentType, isInitReq);
        }
        return {
          uri,
          originalUri: uri,
          data: resolved.data,
          status: 200,
          headers: { 'content-type': resolved.contentType },
          fromCache: false,
          originalRequest: request,
        };
      }
      const status = resolved?.status || 502;
      throw new shaka.util.Error(
        status === 403
          ? shaka.util.Error.Severity.CRITICAL
          : shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.BAD_HTTP_STATUS,
        uri,
        status,
        null,
        {},
        requestType
      );
    })();

    return new shaka.util.AbortableOperation(promise, async () => {
      aborted = true;
      abortController.abort();
    });
  };

  shaka.net.NetworkingEngine.registerScheme(
    'http',
    handleEdgeScheme,
    shaka.net.NetworkingEngine.PluginPriority.APPLICATION,
    true
  );
  shaka.net.NetworkingEngine.registerScheme(
    'https',
    handleEdgeScheme,
    shaka.net.NetworkingEngine.PluginPriority.APPLICATION,
    true
  );
}

export async function loadShakaStreamWithFallbacks(options: {
  player: shaka.Player;
  src: string;
  streamType?: string;
  isLive?: boolean;
  resync?: boolean;
  streamSession: ProtectedStreamSession;
  registeredHlsSids: Set<string>;
  isCancelled: () => boolean;
  onActiveProxyChange?: (origin: string | null) => void;
  onBackendStatus?: (status: number | null) => void;
}): Promise<void> {
  const {
    player,
    src,
    streamType,
    isLive = true,
    resync = false,
    streamSession,
    registeredHlsSids,
    isCancelled,
    onActiveProxyChange,
    onBackendStatus,
  } = options;

  ensureShakaEdgeSchemeRegistered();

  const isDash = isDashStreamUrl(src, streamType);
  const isHlsSource = !isDash || isHlsStreamUrl(src);

  if (isHlsSource) {
    const isDynamicHls = isDynamicHlsFeedUrl(src);
    const hasBackend = isDynamicHls || (await detectNodeBackendHost());
    const maxAttempts = isDynamicHls
      ? 1
      : hasBackend
        ? Math.max(1, getConfiguredEdgeProxyOrigins(null).length + 1)
        : 0;
    const attemptedProxies = new Set<string>();
    let lastStatus: number | null = null;

    onBackendStatus?.(null);

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (isCancelled()) return;
      const serverSession = await requestServerStreamSession({
        url: src,
        kind: 'hls',
        isLive,
        resync,
        onErrorStatus: (status) => {
          lastStatus = status;
          onBackendStatus?.(status);
        },
      });
      if (!serverSession || attemptedProxies.has(serverSession.proxyOrigin)) {
        break;
      }
      attemptedProxies.add(serverSession.proxyOrigin);
      onActiveProxyChange?.(serverSession.proxyOrigin);

      if (isDynamicHls) {
        const tracker = createDynamicHlsPlaylistTracker({
          sourceUrl: src,
          initialMasterUrl: serverSession.manifestUrl,
          initialExpiresAt: serverSession.expiresAt,
          initialMasterManifest: serverSession.directMasterManifest,
          isLive,
        });
        dynamicHlsTrackersBySid.set(serverSession.sid, tracker);
        registeredHlsSids.add(serverSession.sid);
      }

      try {
        await player.load(serverSession.manifestUrl, null, 'application/x-mpegurl');
        markEdgeProxyHealthy(serverSession.proxyOrigin);
        onBackendStatus?.(null);
        return;
      } catch (err) {
        dynamicHlsTrackersBySid.delete(serverSession.sid);
        registeredHlsSids.delete(serverSession.sid);
        if (isDynamicHls) {
          clearCachedDirectHlsSession(src);
        }
        const st = extractShakaHttpStatus(err);
        if (st !== null) {
          lastStatus = st;
          onBackendStatus?.(st);
        }
        onActiveProxyChange?.(null);
        if (isCancelled()) throw err;
        // 404 on a dynamic Kick stream means the streamer is genuinely offline
        if (st === 404 && isDynamicHls) {
          throw err;
        }
        if (serverSession.proxyOrigin && st !== 404) {
          markEdgeProxyFailed(serverSession.proxyOrigin);
        }
      }
    }

    if (src.startsWith('/api/edge-fetch/')) {
      const status = lastStatus ?? 503;
      throw new shaka.util.Error(
        status === 400 || status === 401 || status === 403 || status === 404 || status === 410
          ? shaka.util.Error.Severity.CRITICAL
          : shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.BAD_HTTP_STATUS,
        src,
        status,
        null,
        {},
        shaka.net.NetworkingEngine.RequestType.MANIFEST
      );
    }

    onActiveProxyChange?.(null);
    await player.load(src, null, 'application/x-mpegurl');
    return;
  }

  // DASH stream path (PBB 3.0 EXTRA, PRIME TIME, PBB HOUSE TALK, or external .mpd)
  const camId = extractEdgeCamIdFromUrl(src);
  const configuredProxies = getConfiguredEdgeProxyOrigins(camId);
  if (!isKnownBlockedDirectOrigin()) {
    markClientDirectOriginBlocked(false, camId);
  }
  const makeClientManifestUrl = () =>
    resync
      ? streamSession.refreshManifestUrl({ resync: '1', _t: String(Date.now()) })
      : streamSession.virtualManifestUrl;

  if (camId && activeIframeBridgeOriginByCam.has(camId)) {
    try {
      onBackendStatus?.(null);
      onActiveProxyChange?.(null);
      await player.load(makeClientManifestUrl(), null, 'application/dash+xml');
      return;
    } catch (err) {
      const st = extractShakaHttpStatus(err);
      if (st !== null) {
        onBackendStatus?.(st);
      }
      activeIframeBridgeOriginByCam.delete(camId);
      if (isCancelled()) throw err;
    }
  }

  const attemptedProxies = new Set<string>();
  const hasBackend = await detectNodeBackendHost(camId);
  const maxServerAttempts = hasBackend ? Math.max(1, configuredProxies.length + 1) : 0;
  let lastBackendStatus: number | null = null;
  onBackendStatus?.(null);

  for (let attempt = 0; attempt < maxServerAttempts; attempt += 1) {
    if (isCancelled()) return;
    const serverSession = await requestServerStreamSession({
      url: src,
      kind: 'dash',
      isLive,
      resync,
      onErrorStatus: (status) => {
        lastBackendStatus = status;
        onBackendStatus?.(status);
      },
    });
    if (!serverSession || attemptedProxies.has(serverSession.proxyOrigin)) {
      break;
    }
    attemptedProxies.add(serverSession.proxyOrigin);
    onActiveProxyChange?.(serverSession.proxyOrigin);
    try {
      await player.load(serverSession.manifestUrl, null, 'application/dash+xml');
      markEdgeProxyHealthy(serverSession.proxyOrigin);
      onBackendStatus?.(null);
      return;
    } catch (err) {
      const st = extractShakaHttpStatus(err);
      if (st !== null) {
        lastBackendStatus = st;
        onBackendStatus?.(st);
      }
      if (serverSession.proxyOrigin) {
        markEdgeProxyFailed(serverSession.proxyOrigin);
      }
      onActiveProxyChange?.(null);
      if (isCancelled()) throw err;
    }
  }

  const canFallbackToBrowserDirect =
    Boolean(camId) && !isKnownBlockedDirectOrigin() && !isClientDirectOriginBlocked(camId);

  if (camId && !canFallbackToBrowserDirect && configuredProxies.length > 0) {
    for (const proxyOrigin of configuredProxies) {
      if (isCancelled()) return;
      if (isBlockedBridgeProxyOrigin(proxyOrigin)) continue;
      const bridgeEntry = await ensureEdgeBridgeFrame(proxyOrigin);
      if (!bridgeEntry) continue;
      activeIframeBridgeOriginByCam.set(camId, proxyOrigin);
      onActiveProxyChange?.(null);
      onBackendStatus?.(null);
      try {
        await player.load(makeClientManifestUrl(), null, 'application/dash+xml');
        return;
      } catch (err) {
        const st = extractShakaHttpStatus(err);
        if (st !== null) {
          onBackendStatus?.(st);
        }
        activeIframeBridgeOriginByCam.delete(camId);
        if (isCancelled()) throw err;
      }
    }
  }

  if ((configuredProxies.length > 0 || hasBackend) && !canFallbackToBrowserDirect) {
    const status = lastBackendStatus ?? 502;
    throw new shaka.util.Error(
      status === 400 || status === 403 || status === 401
        ? shaka.util.Error.Severity.CRITICAL
        : shaka.util.Error.Severity.RECOVERABLE,
      shaka.util.Error.Category.NETWORK,
      shaka.util.Error.Code.BAD_HTTP_STATUS,
      src,
      status,
      null,
      {},
      shaka.net.NetworkingEngine.RequestType.MANIFEST
    );
  }

  if (camId) {
    clientEdgeModeDetected = true;
  }
  onBackendStatus?.(null);
  onActiveProxyChange?.(null);
  await player.load(makeClientManifestUrl(), null, 'application/dash+xml');
}

export function DashShakaPlayer({
  src,
  streamType,
  posterUrl,
  dvrSessionId,
  stageRef,
  isControlsVisible,
  onControlsVisibilityChange,
  onPlayingChange,
  onMobileExitFullscreen,
}: DashShakaPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<shaka.Player | null>(null);

  const hideTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const controlsHoveredRef = useRef(false);
  const userMutedRef = useRef(false);
  const isPlayingRef = useRef(false);
  const preferredHeightRef = useRef<number>(1080);

  const onControlsVisibilityChangeRef = useRef(onControlsVisibilityChange);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const onMobileExitFullscreenRef = useRef(onMobileExitFullscreen);
  onControlsVisibilityChangeRef.current = onControlsVisibilityChange;
  onPlayingChangeRef.current = onPlayingChange;
  onMobileExitFullscreenRef.current = onMobileExitFullscreen;

  const isControlsVisibleRef = useRef(isControlsVisible);
  isControlsVisibleRef.current = isControlsVisible;
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const revealedByMoveAtRef = useRef(0);

  const dvrAnchorTimeRef = useRef<number | null>(null);
  const isScrubbingDvrRef = useRef(false);
  const pendingScrubTargetSecRef = useRef<number | null>(null);
  const scrubSafetyTimerRef = useRef<number | null>(null);
  const dvrTrackRef = useRef<HTMLDivElement | null>(null);
  const dvrFillRef = useRef<HTMLDivElement | null>(null);
  const dvrThumbRef = useRef<HTMLDivElement | null>(null);
  const dvrDisplayPctRef = useRef<number | null>(null);
  const frameStoreRef = useRef<PlaybackFrameStore | null>(null);
  if (!frameStoreRef.current) {
    frameStoreRef.current = new PlaybackFrameStore();
  }

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [volume, setVolume] = useState(1);
  const [isBuffering, setIsBuffering] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string>('Loading stream…');
  const [streamError, setStreamError] = useState<{ code: number | null; message: string } | null>(
    null
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const reconnectAttemptsRef = useRef(0);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<number>(1080);
  const [resolutionLabel, setResolutionLabel] = useState<string>('LIVE');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [isPiPSupported, setIsPiPSupported] = useState(false);
  const [dvrState, setDvrState] = useState({
    currentSec: 0,
    durationSec: 0,
    isBehindLive: false,
  });
  const [dvrPreview, setDvrPreview] = useState<{
    offsetSec: number;
    centerX: number;
    trackWidth: number;
    isLiveEdge: boolean;
    frameUrl: string | null;
  } | null>(null);

  useEffect(() => {
    dvrAnchorTimeRef.current = null;
    dvrDisplayPctRef.current = null;
    frameStoreRef.current?.clear();
    setDvrPreview(null);
    setDvrState({ currentSec: 0, durationSec: 0, isBehindLive: false });
    if (!dvrSessionId) {
      activeDashDvrState = null;
      return;
    }

    const savedMeta = getActiveLiveDvrMeta();
    const isSameSession = savedMeta?.sessionId === dvrSessionId;
    activeDashDvrState = {
      sessionId: dvrSessionId,
      originPeriodSec: isSameSession ? (savedMeta.originPeriodSec ?? null) : null,
      anchorPeriodSec: isSameSession ? (savedMeta.anchorPeriodSec ?? null) : null,
      minAvailablePeriodSec: isSameSession ? (savedMeta.minAvailablePeriodSec ?? null) : null,
      startNumber: null,
      segDurationSec: 4.004,
    };

    const unsubscribeEvictions = subscribeDvrEvictions(dvrSessionId, (evictedKeys) => {
      const state = activeDashDvrState;
      if (!state || state.sessionId !== dvrSessionId || state.startNumber === null) return;

      let maxSegNum = -1;
      for (const key of evictedKeys) {
        const match = key.match(/^dash:.*_(\d+)\.mp4$/);
        if (match) {
          const segNum = Number.parseInt(match[1], 10);
          if (Number.isFinite(segNum) && segNum > maxSegNum) {
            maxSegNum = segNum;
          }
        }
      }

      if (maxSegNum >= state.startNumber) {
        const nextFloor = (maxSegNum + 1 - state.startNumber) * state.segDurationSec;
        if (
          state.minAvailablePeriodSec === null ||
          nextFloor > state.minAvailablePeriodSec
        ) {
          state.minAvailablePeriodSec = nextFloor;
          updateLiveDvrSessionMeta(dvrSessionId, {
            minAvailablePeriodSec: nextFloor,
          });
        }
      }
    });

    return () => {
      unsubscribeEvictions();
      if (activeDashDvrState?.sessionId === dvrSessionId) {
        activeDashDvrState = null;
      }
    };
  }, [dvrSessionId]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (!isPlayingRef.current || controlsHoveredRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      if (isPlayingRef.current && !controlsHoveredRef.current) {
        onControlsVisibilityChangeRef.current(false);
      }
    }, 3200);
  }, [clearHideTimer]);

  const revealControls = useCallback(() => {
    onControlsVisibilityChangeRef.current(true);
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  const syncResolutionText = useCallback(() => {
    const videoEl = videoRef.current;
    if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      setResolutionLabel(`${videoEl.videoWidth}×${videoEl.videoHeight} Live`);
      return;
    }
    const player = playerRef.current;
    if (player) {
      const active = player.getVariantTracks().find((t) => t.active);
      if (active?.width && active?.height) {
        setResolutionLabel(`${active.width}×${active.height} Live`);
        return;
      }
    }
    setResolutionLabel('LIVE');
  }, []);

  useEffect(() => {
    preferredHeightRef.current = 1080;
    setSelectedQuality(1080);
  }, [src]);

  const syncTracksFromPlayer = useCallback((applyInitialDefault = false) => {
    const player = playerRef.current;
    if (!player) return;

    const tracks = player.getVariantTracks();
    const seenHeights = new Set<number>();
    const parsed: QualityOption[] = [];

    for (const track of tracks) {
      if (typeof track.height === 'number' && track.height > 0 && !seenHeights.has(track.height)) {
        seenHeights.add(track.height);
        parsed.push({ height: track.height, label: `${track.height}p` });
      }
    }
    parsed.sort((a, b) => b.height - a.height);
    setQualities(parsed);

    if (parsed.length > 0) {
      player.configure({ abr: { enabled: false } });

      const activeTrack = tracks.find((t) => t.active);
      const targetHeight = preferredHeightRef.current;
      const sortedByHeightDesc = [...tracks].sort(
        (a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0)
      );
      const matched =
        (activeTrack && activeTrack.height === targetHeight ? activeTrack : undefined) ||
        sortedByHeightDesc.find((t) => t.height === targetHeight) ||
        sortedByHeightDesc.find((t) => t.height === 1080) ||
        sortedByHeightDesc[0];

      if (matched) {
        if (
          (applyInitialDefault || !activeTrack || activeTrack.height !== matched.height) &&
          !matched.active
        ) {
          player.selectVariantTrack(matched, true);
        }
        setSelectedQuality(matched.height ?? parsed[0].height);
      }
    }
  }, []);

  // Main Shaka initialization & lifecycle
  useEffect(() => {
    let cancelled = false;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const win = window as WindowWithMediaSource;
    if (typeof window.MediaSource === 'undefined' && typeof win.ManagedMediaSource !== 'undefined') {
      try {
        (window as unknown as { MediaSource: typeof MediaSource }).MediaSource =
          win.ManagedMediaSource;
      } catch {
        // Ignore immutable MediaSource assignment
      }
    }

    shaka.polyfill.installAll();

    if (!shaka.Player.isBrowserSupported()) {
      setIsBuffering(false);
      setStatusMessage('Playback is not supported on this browser.');
      return;
    }

    const isHlsSource = !isDashStreamUrl(src, streamType) || isHlsStreamUrl(src);

    // Create an ephemeral, tab-bound expiring virtual manifest session (0 Cloudflare Workers)
    const streamSession = createProtectedStreamSession(src, {
      kind: isHlsSource ? 'hls' : 'dash',
      isLive: true,
    });
    const registeredHlsSids = new Set<string>();

    // Register a custom scheme / HTTP interceptor on the player's NetworkingEngine
    const player = new shaka.Player();
    playerRef.current = player;
    const directBlockedRef = { current: false };

    ensureShakaEdgeSchemeRegistered();

    const activeProxyOriginRef = { current: null as string | null };
    const lastBackendStatusRef = { current: null as number | null };
    const isFallbackLoadingRef = { current: false };

    setStreamError(null);
    reconnectAttemptsRef.current = 0;

    const handleStreamFailure = (err: unknown, scheduleRetryFn: (delayMs: number, status: number | null) => void) => {
      if (cancelled || directBlockedRef.current) return;
      const rawStatus = extractShakaHttpStatus(err);
      const camIdForErr = extractEdgeCamIdFromUrl(src);
      const effectiveStatus =
        isClientDirectOriginBlocked(camIdForErr) && lastBackendStatusRef.current !== null
          ? lastBackendStatusRef.current
          : rawStatus ?? lastBackendStatusRef.current;

      if (
        effectiveStatus === 400 ||
        effectiveStatus === 403 ||
        effectiveStatus === 401 ||
        effectiveStatus === 404 ||
        effectiveStatus === 410
      ) {
        directBlockedRef.current = true;
        setIsBuffering(false);
        setStatusMessage('');
        setStreamError({
          code: effectiveStatus,
          message: describeHttpStreamError(effectiveStatus),
        });
        onControlsVisibilityChangeRef.current(true);
        return;
      }

      reconnectAttemptsRef.current += 1;
      if (reconnectAttemptsRef.current <= 4) {
        const delayMs = Math.min(5000, 1200 + reconnectAttemptsRef.current * 700);
        scheduleRetryFn(delayMs, effectiveStatus);
        return;
      }

      directBlockedRef.current = true;
      setIsBuffering(false);
      setStatusMessage('');
      setStreamError({
        code: effectiveStatus,
        message: describeHttpStreamError(effectiveStatus),
      });
      onControlsVisibilityChangeRef.current(true);
    };

    const loadBestPlaybackManifest = async (resync = false): Promise<void> => {
      isFallbackLoadingRef.current = true;
      try {
        await loadShakaStreamWithFallbacks({
          player,
          src,
          streamType,
          isLive: true,
          resync,
          streamSession,
          registeredHlsSids,
          isCancelled: () => cancelled,
          onActiveProxyChange: (origin) => {
            activeProxyOriginRef.current = origin;
          },
          onBackendStatus: (status) => {
            lastBackendStatusRef.current = status;
          },
        });
        directBlockedRef.current = false;
      } finally {
        isFallbackLoadingRef.current = false;
      }
    };

    const scheduleReconnect = (delayMs = 2000, errorStatus: number | null = null) => {
      if (cancelled || directBlockedRef.current) return;
      setIsBuffering(true);
      setStatusMessage(
        errorStatus !== null
          ? `${describeHttpStreamError(errorStatus)} Retrying…`
          : 'Reconnecting…'
      );
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        if (cancelled || directBlockedRef.current || !playerRef.current) return;
        void loadBestPlaybackManifest(true)
          .then(() => {
            if (cancelled) return;
            reconnectAttemptsRef.current = 0;
            setStreamError(null);
            syncTracksFromPlayer(true);
            syncResolutionText();
            setIsBuffering(false);
            setStatusMessage('');
            void videoEl.play().catch(() => {
              videoEl.muted = true;
              setIsMuted(true);
              void videoEl.play().catch(() => {});
            });
          })
          .catch((err) => {
            handleStreamFailure(err, scheduleReconnect);
          });
      }, delayMs);
    };

    let attachAttempted = true;
    void player
      .attach(videoEl)
      .then(async () => {
        if (cancelled) return;

        player.configure({
          streaming: {
            bufferingGoal: isHlsSource ? 12 : 12,
            rebufferingGoal: 1.5,
            bufferBehind: isHlsSource ? 60 : 25,
            stallEnabled: true,
            stallThreshold: 1,
            stallSkip: 0.25,
            gapDetectionThreshold: 0.5,
            safeSeekOffset: isHlsSource ? 0 : 2,
            retryParameters: isHlsSource
              ? {
                  maxAttempts: 2,
                  baseDelay: 350,
                  backoffFactor: 1.5,
                  fuzzFactor: 0.25,
                  timeout: 10000,
                }
              : {
                  maxAttempts: 6,
                  baseDelay: 250,
                  backoffFactor: 1.4,
                  fuzzFactor: 0.3,
                  timeout: 14000,
                },
          },
          manifest: {
            defaultPresentationDelay: isHlsSource ? 0 : 18,
            dash: {
              ignoreMinBufferTime: true,
              autoCorrectDrift: true,
            },
            hls: {
              liveSegmentsDelay: 2,
              ignoreManifestProgramDateTime: false,
            },
          },
          abr: {
            enabled: false,
            defaultBandwidthEstimate: 20_000_000,
            restrictToElementSize: false,
          },
        });

        const handleBuffering = (event: Event) => {
          if (cancelled || directBlockedRef.current) return;
          const buffering = Boolean((event as Event & { buffering?: boolean }).buffering);
          setIsBuffering(buffering);
          if (buffering) {
            setStatusMessage('Buffering…');
          } else {
            setStatusMessage('');
          }
        };

        const handleAdaptation = () => {
          if (cancelled) return;
          syncTracksFromPlayer(false);
          syncResolutionText();
        };

        const handleTracksChanged = () => {
          if (cancelled) return;
          syncTracksFromPlayer(true);
          syncResolutionText();
        };

        const handleError = (event: Event) => {
          if (cancelled || isFallbackLoadingRef.current) return;
          const detail = (event as Event & { detail?: { severity?: number; code?: number; data?: unknown } })
            .detail;
          if (!detail || detail.severity !== shaka.util.Error.Severity.CRITICAL) {
            return;
          }
          if (activeProxyOriginRef.current !== null) {
            markEdgeProxyFailed(activeProxyOriginRef.current);
            activeProxyOriginRef.current = null;
          }
          handleStreamFailure(detail, scheduleReconnect);
        };

        player.addEventListener('buffering', handleBuffering);
        player.addEventListener('adaptation', handleAdaptation);
        player.addEventListener('variantchanged', handleAdaptation);
        player.addEventListener('trackschanged', handleTracksChanged);
        player.addEventListener('error', handleError);

        try {
          setIsBuffering(true);
          setStatusMessage('Connecting live feed…');
          await loadBestPlaybackManifest(false);
          if (cancelled) return;

          reconnectAttemptsRef.current = 0;
          setStreamError(null);
          syncTracksFromPlayer(true);
          syncResolutionText();
          setIsBuffering(false);
          setStatusMessage('');

          // Try autoplay muted first for guaranteed browser start
          videoEl.muted = true;
          setIsMuted(true);
          try {
            await videoEl.play();
          } catch {
            // If autoplay blocked completely, keep controls visible for user tap
            onControlsVisibilityChangeRef.current(true);
          }
        } catch (err) {
          handleStreamFailure(err, scheduleReconnect);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsBuffering(false);
          setStatusMessage('');
          setStreamError({
            code: null,
            message: 'Unable to initialize media player.',
          });
          onControlsVisibilityChangeRef.current(true);
        }
      });

    const handleVideoPlay = () => {
      if (cancelled) return;
      isPlayingRef.current = true;
      reconnectAttemptsRef.current = 0;
      setStreamError(null);
      setIsPlaying(true);
      setIsBuffering(false);
      setStatusMessage('');
      onPlayingChangeRef.current(true);
      scheduleAutoHide();
    };

    const handleVideoPause = () => {
      if (cancelled) return;
      isPlayingRef.current = false;
      setIsPlaying(false);
      onPlayingChangeRef.current(false);
      clearHideTimer();
      onControlsVisibilityChangeRef.current(true);
    };

    const handleVideoWaiting = () => {
      if (!cancelled && !directBlockedRef.current) {
        setIsBuffering(true);
        setStatusMessage('Buffering…');
      }
    };

    const handleVideoPlaying = () => {
      if (!cancelled) {
        isPlayingRef.current = true;
        reconnectAttemptsRef.current = 0;
        setStreamError(null);
        setIsPlaying(true);
        setIsBuffering(false);
        setStatusMessage('');
        syncResolutionText();
        onPlayingChangeRef.current(true);
        scheduleAutoHide();
      }
    };

    const handleLoadedMetadata = () => {
      if (!cancelled) {
        syncResolutionText();
      }
    };

    const handleVolumeEvent = () => {
      if (cancelled) return;
      setIsMuted(videoEl.muted || videoEl.volume === 0);
      setVolume(videoEl.volume);
    };

    const handleFirstGestureUnmute = (event: Event) => {
      if (cancelled || userMutedRef.current) return;
      const target = event.target as HTMLElement | null;
      // Let the dedicated Tap-to-unmute chip handle its own click/tap cleanly
      if (target?.closest('[data-unmute-chip="true"]')) {
        return;
      }
      if (
        target?.closest('[data-player-controls="true"]') ||
        target?.closest('[aria-label="Back to videos"]')
      ) {
        window.removeEventListener('pointerdown', handleFirstGestureUnmute, true);
        window.removeEventListener('click', handleFirstGestureUnmute, true);
        window.removeEventListener('keydown', handleFirstGestureUnmute, true);
        return;
      }
      if (videoEl.muted) {
        videoEl.muted = false;
        if (videoEl.volume === 0) {
          videoEl.volume = 1;
        }
        setIsMuted(false);
        setVolume(videoEl.volume);
      }
      if (!videoEl.muted) {
        window.removeEventListener('pointerdown', handleFirstGestureUnmute, true);
        window.removeEventListener('click', handleFirstGestureUnmute, true);
        window.removeEventListener('keydown', handleFirstGestureUnmute, true);
      }
    };

    videoEl.addEventListener('play', handleVideoPlay);
    videoEl.addEventListener('pause', handleVideoPause);
    videoEl.addEventListener('waiting', handleVideoWaiting);
    videoEl.addEventListener('playing', handleVideoPlaying);
    videoEl.addEventListener('loadedmetadata', handleLoadedMetadata);
    videoEl.addEventListener('resize', handleLoadedMetadata);
    videoEl.addEventListener('volumechange', handleVolumeEvent);

    window.addEventListener('pointerdown', handleFirstGestureUnmute, true);
    window.addEventListener('click', handleFirstGestureUnmute, true);
    window.addEventListener('keydown', handleFirstGestureUnmute, true);

    return () => {
      cancelled = true;
      streamSession.revoke();
      for (const sid of registeredHlsSids) {
        dynamicHlsTrackersBySid.delete(sid);
      }
      registeredHlsSids.clear();
      clearHideTimer();
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      videoEl.removeEventListener('play', handleVideoPlay);
      videoEl.removeEventListener('pause', handleVideoPause);
      videoEl.removeEventListener('waiting', handleVideoWaiting);
      videoEl.removeEventListener('playing', handleVideoPlaying);
      videoEl.removeEventListener('loadedmetadata', handleLoadedMetadata);
      videoEl.removeEventListener('resize', handleLoadedMetadata);
      videoEl.removeEventListener('volumechange', handleVolumeEvent);
      window.removeEventListener('pointerdown', handleFirstGestureUnmute, true);
      window.removeEventListener('click', handleFirstGestureUnmute, true);
      window.removeEventListener('keydown', handleFirstGestureUnmute, true);

      if (attachAttempted && playerRef.current) {
        void playerRef.current.destroy().catch(() => {});
        playerRef.current = null;
      }
    };
  }, [clearHideTimer, reloadNonce, scheduleAutoHide, src, streamType, syncResolutionText, syncTracksFromPlayer]);

  // Track fullscreen state
  useEffect(() => {
    const syncFs = () => {
      const webkitVideo = videoRef.current as WebkitVideoElement | null;
      const active = Boolean(getFullscreenElement() || webkitVideo?.webkitDisplayingFullscreen);
      setIsFullscreen(active);
    };
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    document.addEventListener('mozfullscreenchange', syncFs);
    document.addEventListener('MSFullscreenChange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      document.removeEventListener('mozfullscreenchange', syncFs);
      document.removeEventListener('MSFullscreenChange', syncFs);
    };
  }, []);

  // Track PiP support & enforce disablePictureInPicture on screen when not in PiP
  useEffect(() => {
    const videoEl = videoRef.current as WebkitVideoElement | null;
    if (!videoEl) return;

    const standardSupported =
      typeof document !== 'undefined' &&
      Boolean(document.pictureInPictureEnabled) &&
      typeof videoEl.requestPictureInPicture === 'function';
    const webkitSupported =
      typeof videoEl.webkitSetPresentationMode === 'function' &&
      Boolean(videoEl.webkitSupportsPresentationMode?.('picture-in-picture'));

    setIsPiPSupported(standardSupported || webkitSupported);
    if (document.pictureInPictureElement !== videoEl) {
      videoEl.disablePictureInPicture = true;
    }

    const handleEnterPiP = () => {
      setIsPiP(true);
    };

    const handleLeavePiP = () => {
      setIsPiP(false);
      videoEl.disablePictureInPicture = true;
    };

    const handleWebkitPresentationChange = () => {
      const active = videoEl.webkitPresentationMode === 'picture-in-picture';
      setIsPiP(active);
      if (!active && document.pictureInPictureElement !== videoEl) {
        videoEl.disablePictureInPicture = true;
      }
    };

    videoEl.addEventListener('enterpictureinpicture', handleEnterPiP);
    videoEl.addEventListener('leavepictureinpicture', handleLeavePiP);
    videoEl.addEventListener('webkitpresentationmodechanged', handleWebkitPresentationChange);

    return () => {
      videoEl.removeEventListener('enterpictureinpicture', handleEnterPiP);
      videoEl.removeEventListener('leavepictureinpicture', handleLeavePiP);
      videoEl.removeEventListener('webkitpresentationmodechanged', handleWebkitPresentationChange);
      if (document.pictureInPictureElement === videoEl) {
        void document.exitPictureInPicture().catch(() => {});
      }
      videoEl.disablePictureInPicture = true;
    };
  }, []);

  const getDvrBounds = useCallback(() => {
    const player = playerRef.current;
    const videoEl = videoRef.current;
    if (!player || !videoEl) return null;

    const sr = player.seekRange();
    if (!Number.isFinite(sr.end) || sr.end <= 0) return null;

    const cur = videoEl.currentTime;
    const isHlsPlayback = !isDashStreamUrl(src, streamType) || isHlsStreamUrl(src);

    if (isHlsPlayback) {
      const effectiveMin = sr.start;
      const effectiveMax = Math.max(effectiveMin, sr.end);
      const durationSec = Math.max(0, effectiveMax - effectiveMin);
      const currentSec = Math.max(0, Math.min(durationSec, cur - effectiveMin));
      const behindLiveSec = Math.max(0, effectiveMax - cur);
      const liveToleranceSec = durationSec > 60 ? 28 : 16;
      const isBehindLive = durationSec > 3 && behindLiveSec > liveToleranceSec;
      return { effectiveMin, effectiveMax, durationSec, currentSec, isBehindLive };
    }

    if (dvrAnchorTimeRef.current === null && Number.isFinite(cur) && cur > 0) {
      const savedAnchor = activeDashDvrState?.anchorPeriodSec;
      if (
        typeof savedAnchor === 'number' &&
        Number.isFinite(savedAnchor) &&
        savedAnchor >= sr.start &&
        savedAnchor < cur
      ) {
        dvrAnchorTimeRef.current = savedAnchor;
      } else {
        dvrAnchorTimeRef.current = Math.max(sr.start, cur);
        if (activeDashDvrState) {
          activeDashDvrState.anchorPeriodSec = dvrAnchorTimeRef.current;
          updateLiveDvrSessionMeta(activeDashDvrState.sessionId, {
            anchorPeriodSec: dvrAnchorTimeRef.current,
          });
        }
      }
    }

    const evictedFloor = activeDashDvrState?.minAvailablePeriodSec ?? 0;
    const effectiveMin = Math.max(
      sr.start,
      dvrAnchorTimeRef.current ?? sr.start,
      evictedFloor
    );
    const effectiveMax = Math.max(effectiveMin, sr.end);
    const durationSec = Math.max(0, effectiveMax - effectiveMin);
    const currentSec = Math.max(0, Math.min(durationSec, cur - effectiveMin));
    const behindLiveSec = Math.max(0, effectiveMax - cur);
    const isBehindLive = durationSec > 3 && behindLiveSec > 20;

    return { effectiveMin, effectiveMax, durationSec, currentSec, isBehindLive };
  }, [src, streamType]);

  const resolveFrameForOffset = useCallback(
    (offsetSec: number, currentSec?: number): string | null => {
      const store = frameStoreRef.current;
      const videoEl = videoRef.current;
      const nearby = store?.getNearestFrame(offsetSec, 180) ?? null;
      if (nearby) return nearby;
      if (
        videoEl &&
        typeof currentSec === 'number' &&
        Math.abs(offsetSec - currentSec) <= 2.5
      ) {
        const snap = captureVideoFrameDataUrl(videoEl, 160);
        if (snap) return snap;
      }
      return store?.getNearestFrame(offsetSec, Infinity) ?? posterUrl ?? null;
    },
    [posterUrl]
  );

  const updateDvrPreviewAtRatio = useCallback(
    (ratio: number) => {
      const trackEl = dvrTrackRef.current;
      const bounds = getDvrBounds();
      const durationSec = bounds?.durationSec ?? dvrState.durationSec;
      if (!trackEl || durationSec < 2) return;

      const clampedRatio = Math.min(1, Math.max(0, ratio));
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return;

      const offsetSec = clampedRatio * durationSec;
      const targetTime = (bounds?.effectiveMin ?? 0) + offsetSec;
      const isLiveEdge = bounds ? bounds.effectiveMax - targetTime <= 20 : clampedRatio > 0.94;
      const frameUrl = resolveFrameForOffset(offsetSec, bounds?.currentSec ?? dvrState.currentSec);

      setDvrPreview({
        offsetSec,
        centerX: clampedRatio * rect.width,
        trackWidth: rect.width,
        isLiveEdge,
        frameUrl,
      });
    },
    [dvrState.currentSec, dvrState.durationSec, getDvrBounds, resolveFrameForOffset]
  );

  const seekToDvrOffset = useCallback(
    (offsetSeconds: number, commitSeek = true) => {
      const videoEl = videoRef.current;
      const bounds = getDvrBounds();
      if (!videoEl || !bounds) return;
      const clampedOffset = Math.max(0, Math.min(bounds.durationSec, offsetSeconds));
      const targetTime = Math.min(
        bounds.effectiveMax,
        Math.max(bounds.effectiveMin, bounds.effectiveMin + clampedOffset)
      );
      if (commitSeek) {
        pendingScrubTargetSecRef.current = null;
        videoEl.currentTime = targetTime;
      } else {
        pendingScrubTargetSecRef.current = clampedOffset;
      }
      if (isScrubbingDvrRef.current && bounds.durationSec > 0) {
        const immediatePct = Math.min(
          100,
          Math.max(0, (clampedOffset / bounds.durationSec) * 100)
        );
        dvrDisplayPctRef.current = immediatePct;
        const pctCss = `${immediatePct.toFixed(3)}%`;
        if (dvrFillRef.current) dvrFillRef.current.style.width = pctCss;
        if (dvrThumbRef.current) dvrThumbRef.current.style.left = pctCss;
      }
      setDvrState({
        currentSec: clampedOffset,
        durationSec: bounds.durationSec,
        isBehindLive: bounds.durationSec > 3 && bounds.effectiveMax - targetTime > 20,
      });
      revealControls();
    },
    [getDvrBounds, revealControls]
  );

  const finishScrub = useCallback(() => {
    if (scrubSafetyTimerRef.current !== null) {
      window.clearTimeout(scrubSafetyTimerRef.current);
      scrubSafetyTimerRef.current = null;
    }
    const wasScrubbing = isScrubbingDvrRef.current;
    isScrubbingDvrRef.current = false;
    setDvrPreview(null);
    const pendingTarget = pendingScrubTargetSecRef.current;
    pendingScrubTargetSecRef.current = null;
    if (pendingTarget !== null) {
      seekToDvrOffset(pendingTarget, true);
    } else if (wasScrubbing) {
      const bounds = getDvrBounds();
      if (bounds) {
        setDvrState({
          currentSec: bounds.currentSec,
          durationSec: bounds.durationSec,
          isBehindLive: bounds.isBehindLive,
        });
      }
    }
  }, [getDvrBounds, seekToDvrOffset]);

  const scheduleScrubSafetyRelease = useCallback(() => {
    if (scrubSafetyTimerRef.current !== null) {
      window.clearTimeout(scrubSafetyTimerRef.current);
    }
    scrubSafetyTimerRef.current = window.setTimeout(() => {
      scrubSafetyTimerRef.current = null;
      if (isScrubbingDvrRef.current) {
        finishScrub();
      }
    }, 2000);
  }, [finishScrub]);

  useEffect(() => {
    if (!isControlsVisible) {
      if (isScrubbingDvrRef.current || pendingScrubTargetSecRef.current !== null) {
        finishScrub();
      } else {
        setDvrPreview(null);
      }
    }
  }, [finishScrub, isControlsVisible]);

  useEffect(() => {
    const captureCurrentDvrFrame = () => {
      const videoEl = videoRef.current;
      const bounds = getDvrBounds();
      if (!videoEl || !bounds || !frameStoreRef.current) return;
      const minGap = frameStoreRef.current.getCount() < 3 ? 0.5 : 1.8;
      frameStoreRef.current.recordFrame(bounds.currentSec, videoEl, minGap);
    };

    const syncDvrUi = () => {
      captureCurrentDvrFrame();
      if (isScrubbingDvrRef.current) return;
      const bounds = getDvrBounds();
      if (!bounds) return;
      setDvrState((prev) => {
        const nextCur = Math.floor(bounds.currentSec);
        const nextDur = Math.floor(bounds.durationSec);
        if (
          Math.floor(prev.currentSec) === nextCur &&
          Math.floor(prev.durationSec) === nextDur &&
          prev.isBehindLive === bounds.isBehindLive
        ) {
          return prev;
        }
        return {
          currentSec: bounds.currentSec,
          durationSec: bounds.durationSec,
          isBehindLive: bounds.isBehindLive,
        };
      });
    };

    let rafId = 0;
    let lastFrameAt = performance.now();

    const animateRedLine = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastFrameAt) / 1000));
      lastFrameAt = now;

      if (!isScrubbingDvrRef.current) {
        const bounds = getDvrBounds();
        if (bounds && bounds.durationSec >= 2) {
          const targetPct = Math.min(
            100,
            Math.max(0, (bounds.currentSec / bounds.durationSec) * 100)
          );
          const prevPct = dvrDisplayPctRef.current ?? targetPct;
          const diff = targetPct - prevPct;
          const nextPct =
            Math.abs(diff) < 0.01
              ? targetPct
              : prevPct + diff * Math.min(1, dtSec * 14);
          dvrDisplayPctRef.current = nextPct;

          const pctCss = `${nextPct.toFixed(3)}%`;
          if (dvrFillRef.current) {
            dvrFillRef.current.style.width = pctCss;
          }
          if (dvrThumbRef.current) {
            dvrThumbRef.current.style.left = pctCss;
          }
        }
      }

      rafId = window.requestAnimationFrame(animateRedLine);
    };

    const clearScrub = () => {
      finishScrub();
    };
    const handleWindowPointerMove = (ev: globalThis.PointerEvent) => {
      if (isScrubbingDvrRef.current && ev.pointerType === 'mouse' && ev.buttons === 0) {
        finishScrub();
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden && isScrubbingDvrRef.current) {
        finishScrub();
      }
    };
    const timer = window.setInterval(syncDvrUi, 250);
    if (isControlsVisible) {
      rafId = window.requestAnimationFrame(animateRedLine);
    }
    const videoEl = videoRef.current;
    videoEl?.addEventListener('loadeddata', captureCurrentDvrFrame);
    videoEl?.addEventListener('playing', captureCurrentDvrFrame);
    videoEl?.addEventListener('pause', captureCurrentDvrFrame);
    videoEl?.addEventListener('timeupdate', syncDvrUi);
    videoEl?.addEventListener('seeked', syncDvrUi);
    window.addEventListener('pointerup', clearScrub);
    window.addEventListener('pointercancel', clearScrub);
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('touchend', clearScrub);
    window.addEventListener('touchcancel', clearScrub);
    window.addEventListener('blur', clearScrub);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (scrubSafetyTimerRef.current !== null) {
        window.clearTimeout(scrubSafetyTimerRef.current);
        scrubSafetyTimerRef.current = null;
      }
      videoEl?.removeEventListener('loadeddata', captureCurrentDvrFrame);
      videoEl?.removeEventListener('playing', captureCurrentDvrFrame);
      videoEl?.removeEventListener('pause', captureCurrentDvrFrame);
      videoEl?.removeEventListener('timeupdate', syncDvrUi);
      videoEl?.removeEventListener('seeked', syncDvrUi);
      window.removeEventListener('pointerup', clearScrub);
      window.removeEventListener('pointercancel', clearScrub);
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('touchend', clearScrub);
      window.removeEventListener('touchcancel', clearScrub);
      window.removeEventListener('blur', clearScrub);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [finishScrub, getDvrBounds, isControlsVisible, reloadNonce]);

  const seekRelativeDvr = useCallback(
    (deltaSec: number) => {
      const bounds = getDvrBounds();
      if (!bounds) return;
      seekToDvrOffset(bounds.currentSec + deltaSec);
    },
    [getDvrBounds, seekToDvrOffset]
  );

  const jumpToLiveEdge = useCallback(() => {
    const player = playerRef.current as (shaka.Player & { goToLive?: () => void }) | null;
    const videoEl = videoRef.current;
    const bounds = getDvrBounds();
    if (!videoEl || !bounds) return;
    if (typeof player?.goToLive === 'function') {
      try {
        player.goToLive();
      } catch {
        videoEl.currentTime = Math.max(bounds.effectiveMin, bounds.effectiveMax - 2);
      }
    } else {
      videoEl.currentTime = Math.max(bounds.effectiveMin, bounds.effectiveMax - 2);
    }
    if (videoEl.paused) {
      void videoEl.play().catch(() => {});
    }
    setDvrState((prev) => ({
      ...prev,
      currentSec: bounds.durationSec,
      isBehindLive: false,
    }));
    revealControls();
  }, [getDvrBounds, revealControls]);

  const togglePlayPause = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.paused) {
      void videoEl.play().catch(() => {
        videoEl.muted = true;
        setIsMuted(true);
        void videoEl.play().catch(() => {});
      });
    } else {
      videoEl.pause();
    }
    revealControls();
  }, [revealControls]);

  const toggleMute = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const nextMuted = !(videoEl.muted || videoEl.volume === 0);
    userMutedRef.current = nextMuted;
    videoEl.muted = nextMuted;
    if (!nextMuted && videoEl.volume === 0) {
      videoEl.volume = 1;
    }
    setIsMuted(nextMuted);
    setVolume(videoEl.volume);
    revealControls();
  }, [revealControls]);

  const unmuteAudio = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    userMutedRef.current = false;
    videoEl.muted = false;
    if (videoEl.volume === 0) {
      videoEl.volume = 1;
    }
    setIsMuted(false);
    setVolume(videoEl.volume);
    if (videoEl.paused) {
      void videoEl.play().catch(() => {});
    }
    revealControls();
  }, [revealControls]);

  const handleVolumeChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const videoEl = videoRef.current;
      if (!videoEl) return;
      const nextVol = Number.parseFloat(e.target.value);
      videoEl.volume = nextVol;
      videoEl.muted = nextVol === 0;
      userMutedRef.current = nextVol === 0;
      setVolume(nextVol);
      setIsMuted(nextVol === 0);
      revealControls();
    },
    [revealControls]
  );

  const handleQualityChange = useCallback(
    (e: ChangeEvent<HTMLSelectElement>) => {
      const player = playerRef.current;
      if (!player) return;
      const targetHeight = Number.parseInt(e.target.value, 10);
      if (!Number.isFinite(targetHeight)) return;
      const tracks = player
        .getVariantTracks()
        .filter((t) => t.height === targetHeight)
        .sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
      const match = tracks[0];
      if (match) {
        preferredHeightRef.current = targetHeight;
        setSelectedQuality(targetHeight);
        player.configure({ abr: { enabled: false } });
        player.selectVariantTrack(match, true);
      }
      revealControls();
    },
    [revealControls]
  );

  const toggleFullscreen = useCallback(() => {
    const targetEl = stageRef.current || wrapRef.current;
    const webkitVideo = videoRef.current as WebkitVideoElement | null;

    if (getFullscreenElement()) {
      if (isMobileDevice()) {
        onMobileExitFullscreenRef.current();
      } else {
        void exitDocumentFullscreen();
      }
      revealControls();
      return;
    }

    if (webkitVideo?.webkitDisplayingFullscreen) {
      webkitVideo.webkitExitFullscreen?.();
      if (isMobileDevice()) {
        onMobileExitFullscreenRef.current();
      }
      revealControls();
      return;
    }

    void requestElementFullscreen(targetEl).then((entered) => {
      if (!entered && webkitVideo && typeof webkitVideo.webkitEnterFullscreen === 'function') {
        try {
          webkitVideo.webkitEnterFullscreen();
        } catch {
          // Ignore iOS fullscreen errors
        }
      }
    });
    revealControls();
  }, [revealControls, stageRef]);

  const togglePictureInPicture = useCallback(async () => {
    const videoEl = videoRef.current as WebkitVideoElement | null;
    if (!videoEl) return;

    try {
      if (document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture();
        videoEl.disablePictureInPicture = true;
        setIsPiP(false);
        revealControls();
        return;
      }

      if (videoEl.webkitPresentationMode === 'picture-in-picture') {
        videoEl.webkitSetPresentationMode?.('inline');
        videoEl.disablePictureInPicture = true;
        setIsPiP(false);
        revealControls();
        return;
      }

      if (
        typeof document !== 'undefined' &&
        document.pictureInPictureEnabled &&
        typeof videoEl.requestPictureInPicture === 'function'
      ) {
        videoEl.disablePictureInPicture = false;
        await videoEl.requestPictureInPicture();
        setIsPiP(true);
      } else if (
        typeof videoEl.webkitSetPresentationMode === 'function' &&
        videoEl.webkitSupportsPresentationMode?.('picture-in-picture')
      ) {
        videoEl.webkitSetPresentationMode('picture-in-picture');
        setIsPiP(true);
      }
    } catch {
      videoEl.disablePictureInPicture = true;
      setIsPiP(false);
    }

    revealControls();
  }, [revealControls]);

  const handlePointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse') {
        const prev = lastMousePosRef.current;
        const moved =
          prev === null || Math.abs(e.clientX - prev.x) > 1 || Math.abs(e.clientY - prev.y) > 1;
        lastMousePosRef.current = { x: e.clientX, y: e.clientY };
        if (moved) {
          if (!isControlsVisibleRef.current) {
            revealedByMoveAtRef.current = Date.now();
          }
          revealControls();
        }
      }
    },
    [revealControls]
  );

  const handleStageClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('[data-player-controls="true"]')) {
        return;
      }
      if (!isControlsVisibleRef.current) {
        revealControls();
        return;
      }
      // If mouse movement just revealed the controls right before this click, keep them open
      if (Date.now() - revealedByMoveAtRef.current < 450) {
        revealControls();
        return;
      }
      if (isPlayingRef.current) {
        clearHideTimer();
        onControlsVisibilityChangeRef.current(false);
      } else {
        revealControls();
      }
    },
    [clearHideTimer, revealControls]
  );

  return (
    <div
      ref={wrapRef}
      onPointerMove={handlePointerMove}
      onClick={handleStageClick}
      className={`relative w-full h-full bg-black select-none overflow-hidden ${
        isControlsVisible ? 'cursor-default' : 'cursor-none'
      }`}
    >
      {/* Video Surface */}
      <div className="w-full h-full flex items-center justify-center">
        <video
          ref={videoRef}
          playsInline
          autoPlay
          muted
          disablePictureInPicture={!isPiP}
          className="w-full h-full object-contain bg-black pointer-events-none"
        />
      </div>

      {/* Top gradient scrim so WatchView back arrow/title remain legible */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-16 @lg:h-24 bg-gradient-to-b from-black/75 via-black/35 to-transparent transition-opacity duration-200 ${
          isControlsVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Stream Error Overlay (403 / 404 / Network errors) */}
      {streamError && (
        <div
          data-player-controls="true"
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 px-3 @lg:px-4"
        >
          <div className="max-w-xs @lg:max-w-sm w-full rounded-xl @lg:rounded-2xl bg-[#161614]/95 border border-white/15 p-3.5 @lg:p-5 text-center space-y-2.5 @lg:space-y-3.5 shadow-2xl backdrop-blur-md">
            <div className="inline-flex items-center justify-center w-8 h-8 @lg:w-10 @lg:h-10 rounded-full bg-red-500/15 text-red-400 mx-auto">
              <AlertCircle className="w-4 h-4 @lg:w-5 @lg:h-5" />
            </div>
            <div className="space-y-1">
              {streamError.code !== null && (
                <p className="text-[11px] @lg:text-xs font-bold uppercase tracking-wider text-red-400">
                  HTTP {streamError.code}
                </p>
              )}
              <p className="text-xs @lg:text-base font-medium text-white text-balance">
                {streamError.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setStreamError(null);
                setIsBuffering(true);
                setStatusMessage('Connecting live feed…');
                reconnectAttemptsRef.current = 0;
                setReloadNonce((prev) => prev + 1);
              }}
              className="inline-flex items-center justify-center gap-1.5 @lg:gap-2 px-3 py-1.5 @lg:px-4 @lg:py-2 rounded-lg bg-white text-[#161614] text-xs @lg:text-sm font-semibold hover:bg-white/90 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* Buffering / Reconnecting Pill */}
      {!streamError && (isBuffering || statusMessage) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20 px-3 @lg:px-4">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 @lg:px-4 @lg:py-2 rounded-full bg-black/80 border border-white/15 text-white text-[11px] @lg:text-sm font-medium backdrop-blur-md shadow-lg text-center">
            {isBuffering && <Loader2 className="w-3.5 h-3.5 @lg:w-4 @lg:h-4 animate-spin text-white/90 shrink-0" />}
            <span>{statusMessage || 'Buffering…'}</span>
          </div>
        </div>
      )}

      {/* Center Big Play Overlay when Paused */}
      {!streamError && !isBuffering && !isPlaying && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
          <button
            type="button"
            data-player-controls="true"
            onClick={(e) => {
              e.stopPropagation();
              togglePlayPause();
            }}
            aria-label="Play stream"
            className="pointer-events-auto inline-flex items-center justify-center w-10 h-10 @md:w-12 @md:h-12 @xl:w-14 @xl:h-14 rounded-full bg-black/65 hover:bg-black/80 border border-white/25 text-white shadow-2xl backdrop-blur-md transition transform hover:scale-105 active:scale-95 cursor-pointer"
          >
            <Play className="w-4.5 h-4.5 @md:w-5 @md:h-5 @xl:w-6 @xl:h-6 fill-current ml-0.5" />
          </button>
        </div>
      )}

      {/* Bottom Controls Bar */}
      <div
        data-player-controls="true"
        onMouseEnter={() => {
          controlsHoveredRef.current = true;
          clearHideTimer();
        }}
        onMouseLeave={() => {
          controlsHoveredRef.current = false;
          scheduleAutoHide();
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/60 to-transparent pt-5 @lg:pt-7 pb-2 @lg:pb-3 px-2 @md:px-3 @lg:px-5 transition-opacity duration-200 ${
          isControlsVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {dvrState.durationSec >= 2 && (
          <div className="mb-1 @lg:mb-2 flex items-center gap-1.5 @lg:gap-2.5 text-[10px] @lg:text-xs font-medium text-white/85 tabular-nums select-none">
            <span className="shrink-0 min-w-[30px] @lg:min-w-[40px]">
              {formatDvrTimeLabel(dvrState.currentSec)}
            </span>
            <div
              ref={dvrTrackRef}
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                if (rect.width > 0) {
                  updateDvrPreviewAtRatio((e.clientX - rect.left) / rect.width);
                }
              }}
              onPointerLeave={() => {
                if (!isScrubbingDvrRef.current) {
                  setDvrPreview(null);
                }
              }}
              onTouchMove={(e) => {
                const touch = e.touches[0];
                const rect = e.currentTarget.getBoundingClientRect();
                if (touch && rect.width > 0) {
                  updateDvrPreviewAtRatio((touch.clientX - rect.left) / rect.width);
                }
              }}
              className="relative flex-1 h-4 @lg:h-5 flex items-center group/scrubber"
            >
              <TimelinePreviewTooltip
                visible={Boolean(dvrPreview)}
                timeSeconds={dvrPreview?.offsetSec ?? 0}
                centerX={dvrPreview?.centerX ?? 0}
                containerWidth={dvrPreview?.trackWidth ?? 0}
                imageUrl={dvrPreview?.frameUrl}
                fallbackImageUrl={posterUrl}
                isLiveEdge={dvrPreview?.isLiveEdge}
                bottomOffsetPx={24}
                zIndex={40}
              />
              <div className="w-full h-1 group-hover/scrubber:h-1.5 bg-white/25 rounded-full overflow-hidden transition-[height] duration-150">
                <div
                  ref={dvrFillRef}
                  className="h-full bg-red-500 rounded-full will-change-[width]"
                  style={{
                    width: `${
                      dvrDisplayPctRef.current ??
                      (dvrState.durationSec > 0
                        ? Math.min(100, Math.max(0, (dvrState.currentSec / dvrState.durationSec) * 100))
                        : 100)
                    }%`,
                  }}
                />
              </div>
              <div
                ref={dvrThumbRef}
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 @lg:w-3 @lg:h-3 rounded-full bg-red-500 shadow ring-2 ring-white/80 transition-transform group-hover/scrubber:scale-110 will-change-[left]"
                style={{
                  left: `${
                    dvrDisplayPctRef.current ??
                    (dvrState.durationSec > 0
                      ? Math.min(100, Math.max(0, (dvrState.currentSec / dvrState.durationSec) * 100))
                      : 100)
                  }%`,
                }}
              />
              <input
                type="range"
                min={0}
                max={Math.max(0.1, dvrState.durationSec)}
                step="any"
                value={Math.min(
                  Math.max(0.1, dvrState.durationSec),
                  Math.max(0, dvrState.currentSec)
                )}
                onPointerDown={(e) => {
                  isScrubbingDvrRef.current = true;
                  scheduleScrubSafetyRelease();
                  const rect = dvrTrackRef.current?.getBoundingClientRect();
                  if (rect && rect.width > 0) {
                    updateDvrPreviewAtRatio((e.clientX - rect.left) / rect.width);
                  }
                }}
                onPointerUp={finishScrub}
                onPointerCancel={finishScrub}
                onBlur={finishScrub}
                onTouchStart={(e) => {
                  isScrubbingDvrRef.current = true;
                  scheduleScrubSafetyRelease();
                  const touch = e.touches[0];
                  const rect = dvrTrackRef.current?.getBoundingClientRect();
                  if (touch && rect && rect.width > 0) {
                    updateDvrPreviewAtRatio((touch.clientX - rect.left) / rect.width);
                  }
                }}
                onTouchEnd={finishScrub}
                onTouchCancel={finishScrub}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (isScrubbingDvrRef.current) {
                    scheduleScrubSafetyRelease();
                    seekToDvrOffset(val, false);
                  } else {
                    seekToDvrOffset(val, true);
                  }
                  if (isScrubbingDvrRef.current && dvrState.durationSec > 0) {
                    updateDvrPreviewAtRatio(val / dvrState.durationSec);
                  }
                }}
                aria-label="Playback position from stream start"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
            <span className="shrink-0 min-w-[30px] @lg:min-w-[40px] text-right text-white/70">
              {formatDvrTimeLabel(dvrState.durationSec)}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-1 @lg:gap-3 text-white">
          {/* Left: Play/Pause, Rewind/Forward, Mute, Volume, Live Badge */}
          <div className="flex items-center gap-0.5 @md:gap-1 @lg:gap-2">
            <button
              type="button"
              onClick={togglePlayPause}
              aria-label={isPlaying ? 'Pause stream' : 'Play stream'}
              className="inline-flex items-center justify-center w-7 h-7 @md:w-8 @md:h-8 @lg:w-9 @lg:h-9 rounded-lg hover:bg-white/15 active:scale-95 transition cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5 fill-current" />
              ) : (
                <Play className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5 fill-current" />
              )}
            </button>

            {dvrState.durationSec >= 2 && (
              <>
                <button
                  type="button"
                  onClick={() => seekRelativeDvr(-10)}
                  aria-label="Rewind 10 seconds"
                  title="Rewind 10s"
                  className="inline-flex items-center justify-center gap-0.5 px-1 @md:px-1.5 @lg:px-2 h-7 @md:h-8 @lg:h-9 rounded-lg hover:bg-white/15 active:scale-95 transition text-[10px] @lg:text-[11px] font-semibold tabular-nums cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 @lg:w-4 @lg:h-4" />
                  <span className="hidden @md:inline">10s</span>
                </button>
                <button
                  type="button"
                  onClick={() => seekRelativeDvr(10)}
                  aria-label="Forward 10 seconds"
                  title="Forward 10s"
                  className="inline-flex items-center justify-center gap-0.5 px-1 @md:px-1.5 @lg:px-2 h-7 @md:h-8 @lg:h-9 rounded-lg hover:bg-white/15 active:scale-95 transition text-[10px] @lg:text-[11px] font-semibold tabular-nums cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5 @lg:w-4 @lg:h-4" />
                  <span className="hidden @md:inline">10s</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="inline-flex items-center justify-center w-7 h-7 @md:w-8 @md:h-8 @lg:w-9 @lg:h-9 rounded-lg hover:bg-white/15 active:scale-95 transition cursor-pointer"
            >
              {isMuted ? (
                <VolumeX className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5" />
              ) : (
                <Volume2 className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              aria-label="Volume"
              className="hidden @xl:block w-20 accent-white cursor-pointer"
            />

            {dvrState.isBehindLive ? (
              <button
                type="button"
                onClick={jumpToLiveEdge}
                title="Jump back to live"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 @lg:px-2 rounded bg-white/15 hover:bg-red-600/90 border border-white/20 text-[9.5px] @lg:text-xs font-bold tracking-wider uppercase transition cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                <span>GO LIVE</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 @lg:px-2 rounded bg-red-600/90 text-[9.5px] @lg:text-xs font-bold tracking-wider uppercase select-none">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                LIVE
              </span>
            )}

            <span className="hidden @2xl:inline-block text-xs text-white/75 font-medium tabular-nums select-none">
              {resolutionLabel}
            </span>
          </div>

          {/* Right: Quality Selector, Picture-in-Picture, Fullscreen */}
          <div className="flex items-center gap-0.5 @md:gap-1 @lg:gap-2">

            {qualities.length > 0 && (
              <select
                value={
                  qualities.some((q) => q.height === selectedQuality)
                    ? String(selectedQuality)
                    : String(qualities[0].height)
                }
                onChange={handleQualityChange}
                aria-label="Video quality"
                className="h-7 @md:h-7.5 @lg:h-8 px-1.5 @lg:px-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-white text-[10px] @lg:text-xs font-semibold outline-none cursor-pointer"
              >
                {qualities.map((q) => (
                  <option key={q.height} value={String(q.height)} className="bg-[#161614] text-white">
                    {q.label}
                  </option>
                ))}
              </select>
            )}

            {isPiPSupported && (
              <button
                type="button"
                onClick={() => void togglePictureInPicture()}
                aria-label={isPiP ? 'Exit picture-in-picture' : 'Enter picture-in-picture'}
                aria-pressed={isPiP}
                title={isPiP ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                className={`inline-flex items-center justify-center w-7 h-7 @md:w-8 @md:h-8 @lg:w-9 @lg:h-9 rounded-lg hover:bg-white/15 active:scale-95 transition cursor-pointer ${
                  isPiP ? 'text-[#60A5FA]' : 'text-white'
                }`}
              >
                <PictureInPicture2 className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="inline-flex items-center justify-center w-7 h-7 @md:w-8 @md:h-8 @lg:w-9 @lg:h-9 rounded-lg hover:bg-white/15 active:scale-95 transition cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5" />
              ) : (
                <Maximize className="w-4 h-4 @md:w-4.5 @md:h-4.5 @lg:w-5 @lg:h-5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Tap to Unmute Quick Chip — rendered above bottom controls bar so it is always tappable */}
      {isMuted && isPlaying && (
        <button
          type="button"
          data-player-controls="true"
          data-unmute-chip="true"
          aria-label="Unmute audio"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            unmuteAudio();
          }}
          className={`pointer-events-auto touch-manipulation select-none absolute left-1/2 -translate-x-1/2 z-40 inline-flex items-center gap-1.5 px-2.5 py-1 @lg:px-3.5 @lg:py-1.5 rounded-full bg-black/85 hover:bg-black active:scale-95 border border-white/25 text-white text-[11px] @lg:text-xs font-semibold backdrop-blur-md shadow-xl cursor-pointer transition-all duration-200 ${
            isControlsVisible
              ? dvrState.durationSec >= 2
                ? 'bottom-18 @lg:bottom-24'
                : 'bottom-11 @lg:bottom-16'
              : 'bottom-4 @lg:bottom-10'
          }`}
        >
          <VolumeX className="w-3.5 h-3.5 shrink-0" />
          <span>Tap to unmute</span>
        </button>
      )}
    </div>
  );
}
