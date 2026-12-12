import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { INITIAL_LIVE_STREAMS, INITIAL_VIDEOS } from './src/data/mediaCatalog';
import { AppView } from './src/types/media';
import { buildPageMetadata, renderMetaTagsHtml } from './src/utils/seoMetadata';
import { attachLiveHub } from './server/liveHub';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DEFAULT_EDGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface LivePeriodSpec {
  camId: '1' | '2' | '3';
  label: string;
  baseDir: string;
  manifestUrl: string;
  authQuery: string;
  cookieHeader: string;
  upstreamUa: string;
  keyBuf: Buffer;
  videoPrefix: 'manifest_' | 'manifest';
  audioMediaPattern: string;
  audioInitFile: string;
  timescale: number;
  segmentDuration: number;
  audioTimescale: number;
  audioDuration: number;
  availStart: string;
  p2StartNum: number;
  periodStartSec: number;
  clockOffsetMs: number;
  verifiedAtMs: number;
  lastRolloverScanAtMs: number;
  last404ResyncAtMs: number;
  lastUpstreamStatus: number;
  needsResync: boolean;
  syncPromise: Promise<LivePeriodSpec> | null;
}

function parseMpdUrlConfig(
  envUrl: string | undefined,
  fallbackUrl: string
): { baseDir: string; manifestUrl: string; authQuery: string; upstreamUa: string } {
  const trimmedEnv = envUrl?.trim();
  const [fallbackWithoutQuery = ''] = fallbackUrl.split('?');
  const fallbackBaseDir = fallbackWithoutQuery.replace(/[^/]+$/, '');

  // Allow passing just a bare "hdntl=..." or "?hdntl=..." token in STREAM_CAM*_MPD_URL
  let raw = trimmedEnv || fallbackUrl;
  if (trimmedEnv && !/^https?:\/\//i.test(trimmedEnv)) {
    const cleanToken = trimmedEnv.replace(/^\?/, '');
    raw = `${fallbackBaseDir}manifest.mpd?${cleanToken}`;
  }

  const [withoutQuery = '', query = ''] = raw.split('?');
  const baseDir = withoutQuery.replace(/[^/]+$/, '') || fallbackBaseDir;
  const hdntlMatch = query.match(/(?:^|&)(hdntl=[^&]+)/i);
  const hdntsMatch = query.match(/(?:^|&)(hdnts=[^&]+)/i);
  const authQuery = hdntlMatch
    ? `?${hdntlMatch[1]}`
    : hdntsMatch
      ? `?${hdntsMatch[1]}`
      : query
        ? `?${query}`
        : '';

  let upstreamUa = DEFAULT_EDGE_UA;
  try {
    const parsed = new URL(raw);
    const qUa = parsed.searchParams.get('ua')?.trim();
    if (qUa) {
      upstreamUa = qUa;
    }
  } catch {
    // Keep default UA
  }

  return { baseDir, manifestUrl: raw, authQuery, upstreamUa };
}

function parseKeyBuffer(envKey: string | undefined, fallbackHex: string): Buffer {
  const raw = (envKey && envKey.trim()) || fallbackHex;
  const keyPart = raw.includes(':') ? raw.split(':').pop() || fallbackHex : raw;
  const clean = keyPart.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 32) {
    return Buffer.from(fallbackHex.replace(/[^0-9a-fA-F]/g, ''), 'hex');
  }
  return Buffer.from(clean, 'hex');
}

const cam1Source = parseMpdUrlConfig(
  process.env.STREAM_CAM1_MPD_URL,
  'https://absp-live.akamaized.net/dash/live/2099522/pbbcollaballaccesslivestream/manifest.mpd?hdntl=exp=1796828814~acl=%2f*~id=7eb558eb-431c-4f7d-80dc-6ab7275f4d37~data=hdntl~hmac=9a9dc7fbd89b0d4b8cf2724be2caf7662df5deb141691b5654b48338925530ae&app_bundle=&app_name=iwant&app_store_url=&channel_name=PBBCollab30Extra&conparid=09f9149f-acaa-42ca-a18f-5e2735f5de6a&contentType=Live&content_id=09f9149f-acaa-42ca-a18f-5e2735f5de6a&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=26933c94-3800-59c8-895d-0c0c0be9101a&dnt=0&dur=50400&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=7eb558eb-431c-4f7d-80dc-6ab7275f4d37&title=PBBCollab30Extra&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%3B%20rv%3A161.0%29%20Gecko%2F20100101%20Firefox%2F161.0&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F09f9149f-acaa-42ca-a18f-5e2735f5de6a&us_privacy=1---&sentinel=awake'
);

const cam2Source = parseMpdUrlConfig(
  process.env.STREAM_CAM2_MPD_URL,
  'https://absp-live.akamaized.net/dash/live/2099522/pinoybigbrothercollabedition30live/manifest.mpd?hdntl=exp=1796219123~acl=%2f*~id=33b3e72b-1d93-4a3d-a781-f0524796fcbf~data=hdntl~hmac=6ef999e3bb6d3369045dae8f218d737baf9906bfd7a94825ec423797919e0704&app_bundle=&app_name=iwant&app_store_url=&channel_name=PinoyBigBrotherCollabEdition30LIVE&conparid=54bbba0c-ada2-41ec-ba51-05e6de5e8305&contentType=Live&content_id=54bbba0c-ada2-41ec-ba51-05e6de5e8305&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=84aae97e-4a82-587a-aac0-442f2e8e557a&dnt=0&dur=0&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=33b3e72b-1d93-4a3d-a781-f0524796fcbf&title=PinoyBigBrotherCollabEdition30LIVE&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%3B%20rv%3A161.0%29%20Gecko%2F20100101%20Firefox%2F161.0&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F54bbba0c-ada2-41ec-ba51-05e6de5e8305&us_privacy=1---&sentinel=awake'
);

const cam3Source = parseMpdUrlConfig(
  process.env.STREAM_CAM3_MPD_URL,
  'https://abslive.akamaized.net/dash/live/2027618/pbbhousetalk/manifest.mpd'
);

const LIVE_SPECS: Record<'1' | '2' | '3', LivePeriodSpec> = {
  '1': {
    camId: '1',
    label: 'PBB EXTRA STREAM 1',
    baseDir: cam1Source.baseDir,
    manifestUrl: cam1Source.manifestUrl,
    authQuery: cam1Source.authQuery,
    cookieHeader: '',
    upstreamUa: cam1Source.upstreamUa,
    keyBuf: parseKeyBuffer(process.env.STREAM_CAM1_KEY, '39876c3c4f32a11dee56078febbb67dd'),
    videoPrefix: 'manifest_',
    audioMediaPattern: 'manifest_audio_$Number$.mp4',
    audioInitFile: 'manifest_audio_init.mp4',
    timescale: 90000,
    segmentDuration: 360360,
    audioTimescale: 48000,
    audioDuration: 192192,
    availStart: '2026-12-07T01:24:46.000Z',
    p2StartNum: 1796606680,
    periodStartSec: 1796606686,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    lastRolloverScanAtMs: 0,
    last404ResyncAtMs: 0,
    lastUpstreamStatus: 0,
    needsResync: false,
    syncPromise: null,
  },
  '2': (() => {
    const cam2Cookie = (process.env.STREAM_CAM2_COOKIE || '').trim();
    const cam2CookieHdntl = cam2Cookie.match(/(?:^|;\s*)(hdntl=[^;\s]+)/i)?.[1] || '';
    return {
      camId: '2' as const,
      label: 'PRIME TIME',
      baseDir: cam2Source.baseDir,
      manifestUrl: cam2Source.manifestUrl,
      authQuery: cam2CookieHdntl ? `?${cam2CookieHdntl}` : cam2Source.authQuery,
      cookieHeader: cam2Cookie,
      upstreamUa: cam2Source.upstreamUa,
      keyBuf: parseKeyBuffer(process.env.STREAM_CAM2_KEY, 'f5e17f169ff05ea40c5d3f065f523942'),
      videoPrefix: 'manifest' as const,
      audioMediaPattern: 'manifest_audio_$Number$.mp4',
      audioInitFile: 'manifest_audio_init.mp4',
      timescale: 90000,
      segmentDuration: 360360,
      audioTimescale: 48000,
      audioDuration: 192192,
      availStart: '2026-12-02T10:16:24.000Z',
      p2StartNum: 1796206579,
      periodStartSec: 1796206584,
      clockOffsetMs: 0,
      verifiedAtMs: 0,
      lastRolloverScanAtMs: 0,
      last404ResyncAtMs: 0,
      lastUpstreamStatus: 0,
      needsResync: false,
      syncPromise: null,
    };
  })(),
  '3': {
    camId: '3',
    label: 'PBB HOUSE TALK',
    baseDir: cam3Source.baseDir,
    manifestUrl: cam3Source.manifestUrl,
    authQuery: cam3Source.authQuery,
    cookieHeader: '',
    upstreamUa: cam3Source.upstreamUa,
    keyBuf: parseKeyBuffer(
      process.env.STREAM_CAM3_KEY || process.env.STREAM_CAM1_KEY,
      '39876c3c4f32a11dee56078febbb67dd'
    ),
    videoPrefix: 'manifest_',
    audioMediaPattern: 'manifest_audio_$Number$.mp4',
    audioInitFile: 'manifest_audio_init.mp4',
    timescale: 90000,
    segmentDuration: 360360,
    audioTimescale: 48000,
    audioDuration: 192192,
    availStart: '2026-12-07T01:36:28.000Z',
    p2StartNum: 1796607382,
    periodStartSec: 1796607388,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    lastRolloverScanAtMs: 0,
    last404ResyncAtMs: 0,
    lastUpstreamStatus: 0,
    needsResync: false,
    syncPromise: null,
  },
};

const ALLOWED_DASH_FILE_RE =
  /^(manifest\.mpd|manifest_?(?:1080p|720p|480p|360p|180p|audio)_(?:init|\d+)\.mp4)$/;

function appendStreamQuery(baseUrl: string, authQuery: string, extraParams = ''): string {
  const base = baseUrl.split('?')[0];
  const q = authQuery.replace(/^\?/, '');
  const extra = extraParams.replace(/^[?&]/, '');
  const parts = [q, extra].filter(Boolean);
  return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
}

function buildUpstreamHeaders(
  spec: LivePeriodSpec,
  extraHeaders?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': spec.upstreamUa || DEFAULT_EDGE_UA,
  };
  if (spec.camId === '1' || spec.camId === '2' || spec.manifestUrl.includes('iwanttfc')) {
    headers.Origin = 'https://www.iwanttfc.com';
    headers.Referer = 'https://www.iwanttfc.com/';
  }
  if (spec.cookieHeader) {
    headers.Cookie = spec.cookieHeader;
  }
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  return headers;
}

function captureAkamaiCookies(spec: LivePeriodSpec, res: globalThis.Response): void {
  const hdrs = res.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies =
    typeof hdrs.getSetCookie === 'function'
      ? hdrs.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];

  for (const rawCookie of setCookies) {
    const hdntlPair = rawCookie.split(';')[0]?.trim();
    if (!hdntlPair) continue;
    if (/^hdntl=/i.test(hdntlPair)) {
      spec.cookieHeader = hdntlPair;
      spec.authQuery = `?${hdntlPair}`;
    }
  }
}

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
          if (trackId !== null) {
            removedTrackIds.add(trackId);
          }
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

function decryptMp4SegmentInPlace(u8: Uint8Array, keyBuf: Buffer): Uint8Array {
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
        const trunEnd = trunBox.offset + trunBox.size;
        for (let i = 0; i < sampleCount; i += 1) {
          if (trunFlags & 0x100) tPos += 4;
          if (trunFlags & 0x200) {
            if (tPos + 4 > trunEnd) break;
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
        const sencEnd = sencBox.offset + sencBox.size;
        let sPos = sencBox.offset + 16;
        let mediaCursor = moofOff + dataOffset;
        const count = Math.min(sampleCount, sencSampleCount);

        for (let i = 0; i < count; i += 1) {
          if (sPos + 8 > sencEnd) break;
          const iv = Buffer.alloc(16);
          for (let b = 0; b < 8; b += 1) {
            iv[b] = u8[sPos + b];
          }
          sPos += 8;

          const sampleSize = sampleSizes[i];
          if (sencFlags & 0x02) {
            if (sPos + 2 > sencEnd) break;
            const subCount = view.getUint16(sPos, false);
            sPos += 2;
            let subCursor = mediaCursor;
            const ranges: Array<{ start: number; len: number }> = [];

            for (let j = 0; j < subCount; j += 1) {
              if (sPos + 6 > sencEnd) break;
              const clearBytes = view.getUint16(sPos, false);
              const encBytes = view.getUint32(sPos + 2, false);
              sPos += 6;
              subCursor += clearBytes;
              if (encBytes > 0 && subCursor + encBytes <= u8.byteLength) {
                ranges.push({ start: subCursor, len: encBytes });
              }
              subCursor += encBytes;
            }

            if (ranges.length > 0) {
              const decipher = crypto.createDecipheriv('aes-128-ctr', keyBuf, iv);
              for (const range of ranges) {
                const dec = decipher.update(u8.subarray(range.start, range.start + range.len));
                u8.set(dec, range.start);
              }
              decipher.final();
            }
          } else if (sampleSize > 0 && mediaCursor + sampleSize <= u8.byteLength) {
            const decipher = crypto.createDecipheriv('aes-128-ctr', keyBuf, iv);
            const dec = decipher.update(u8.subarray(mediaCursor, mediaCursor + sampleSize));
            u8.set(dec, mediaCursor);
            decipher.final();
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

function parseIsoDurationToSec(isoDur: string): number {
  const match = isoDur.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!match) return 0;
  const h = Number.parseFloat(match[1] || '0');
  const m = Number.parseFloat(match[2] || '0');
  const s = Number.parseFloat(match[3] || '0');
  return h * 3600 + m * 60 + s;
}

async function probeEdgeManifest(spec: LivePeriodSpec): Promise<{
  ok: boolean;
  status: number;
}> {
  try {
    const targetUrl = spec.cookieHeader
      ? appendStreamQuery(`${spec.baseDir}manifest.mpd`, spec.authQuery)
      : spec.manifestUrl || appendStreamQuery(`${spec.baseDir}manifest.mpd`, spec.authQuery);
    const cleanMpdUrl = appendStreamQuery(`${spec.baseDir}manifest.mpd`, spec.authQuery);

    let res = await fetch(targetUrl, {
      method: 'GET',
      headers: buildUpstreamHeaders(spec),
      signal: AbortSignal.timeout(5000),
    });
    captureAkamaiCookies(spec, res);
    if ((res.status === 401 || res.status === 403) && cleanMpdUrl !== targetUrl) {
      res = await fetch(cleanMpdUrl, {
        method: 'GET',
        headers: buildUpstreamHeaders(spec),
        signal: AbortSignal.timeout(5000),
      });
      captureAkamaiCookies(spec, res);
    }
    if (res.status === 401 || res.status === 403) {
      res = await fetch(cleanMpdUrl, {
        method: 'GET',
        headers: { 'User-Agent': spec.upstreamUa || DEFAULT_EDGE_UA },
        signal: AbortSignal.timeout(5000),
      });
      captureAkamaiCookies(spec, res);
    }
    if (!res.ok) {
      return { ok: false, status: res.status };
    }

    const xml = await res.text();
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
      const periodOffsetSec = periodStartMatch ? parseIsoDurationToSec(periodStartMatch[1]) : 0;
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
        const vTimeMatch = vBody.match(/\btimescale="(\d+)"/i);
        const vDurMatch = vBody.match(/\bduration="(\d+)"/i);
        if (vStartMatch) spec.p2StartNum = Number.parseInt(vStartMatch[1], 10);
        if (vTimeMatch) spec.timescale = Number.parseInt(vTimeMatch[1], 10);
        if (vDurMatch) spec.segmentDuration = Number.parseInt(vDurMatch[1], 10);
        if (vBody.includes('manifest_360p') || vBody.includes('manifest_720p') || vBody.includes('manifest_1080p')) {
          spec.videoPrefix = 'manifest_';
        } else if (vBody.includes('manifest360p') || vBody.includes('manifest720p') || vBody.includes('manifest1080p')) {
          spec.videoPrefix = 'manifest';
        }
      }

      const audioAdaptMatch = periodBody.match(
        /<AdaptationSet\b[^>]*mimeType="audio\/mp4"[^>]*>([\s\S]*?)<\/AdaptationSet>/i
      );
      if (audioAdaptMatch) {
        const aBody = audioAdaptMatch[1];
        const aMediaMatch = aBody.match(/\bmedia="([^"]+)"/i);
        const aInitMatch = aBody.match(/\binitialization="([^"]+)"/i);
        const aTimeMatch = aBody.match(/\btimescale="(\d+)"/i);
        const aDurMatch = aBody.match(/\bduration="(\d+)"/i);
        if (aMediaMatch) spec.audioMediaPattern = aMediaMatch[1].split('?')[0];
        if (aInitMatch) spec.audioInitFile = aInitMatch[1].split('?')[0];
        if (aTimeMatch) spec.audioTimescale = Number.parseInt(aTimeMatch[1], 10);
        if (aDurMatch) spec.audioDuration = Number.parseInt(aDurMatch[1], 10);
      }

      spec.verifiedAtMs = Date.now();
      spec.needsResync = false;
      spec.lastUpstreamStatus = 200;
      return { ok: true, status: 200 };
    }

    return { ok: false, status: 200 };
  } catch {
    return { ok: false, status: 502 };
  }
}

async function probeEdgeInitTiming(spec: LivePeriodSpec): Promise<{
  initSec: number;
  srvNowSec: number;
  clockOffsetMs: number;
  status: number;
}> {
  try {
    const url = appendStreamQuery(
      `${spec.baseDir}${spec.videoPrefix}360p_init.mp4`,
      spec.authQuery,
      `_cb=${Date.now()}`
    );
    let res = await fetch(url, {
      method: 'GET',
      headers: buildUpstreamHeaders(spec),
      signal: AbortSignal.timeout(4500),
    });
    captureAkamaiCookies(spec, res);
    if ((res.status === 401 || res.status === 403) && spec.cookieHeader) {
      spec.cookieHeader = '';
      res = await fetch(url, {
        method: 'GET',
        headers: buildUpstreamHeaders(spec),
        signal: AbortSignal.timeout(4500),
      });
      captureAkamaiCookies(spec, res);
    }
    if (res.status === 401 || res.status === 403) {
      res = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': spec.upstreamUa || DEFAULT_EDGE_UA },
        signal: AbortSignal.timeout(4500),
      });
      captureAkamaiCookies(spec, res);
    }
    if (!res.ok) {
      return {
        initSec: 0,
        srvNowSec: Math.floor((Date.now() + spec.clockOffsetMs) / 1000),
        clockOffsetMs: spec.clockOffsetMs,
        status: res.status,
      };
    }
    await res.arrayBuffer();
    const lmStr = res.headers.get('last-modified') || '';
    const dtStr = res.headers.get('date') || '';
    const lmMs = lmStr ? Date.parse(lmStr) : 0;
    const dtMs = dtStr ? Date.parse(dtStr) : Date.now();
    const validSrvMs = dtMs > 0 ? dtMs : Date.now();
    const initSec = lmMs > 0 ? Math.floor(lmMs / 1000) : Math.floor(Date.parse(spec.availStart) / 1000);
    return {
      initSec,
      srvNowSec: Math.floor(validSrvMs / 1000),
      clockOffsetMs: validSrvMs - Date.now(),
      status: 200,
    };
  } catch {
    return {
      initSec: 0,
      srvNowSec: Math.floor((Date.now() + spec.clockOffsetMs) / 1000),
      clockOffsetMs: spec.clockOffsetMs,
      status: 502,
    };
  }
}

async function probeEdgeSegmentSidx(
  spec: LivePeriodSpec,
  segNum: number
): Promise<{
  startNum: number;
  periodStartSec: number;
  clockOffsetMs: number;
} | null> {
  if (!Number.isFinite(segNum) || segNum <= 0) return null;
  try {
    const url = appendStreamQuery(
      `${spec.baseDir}${spec.videoPrefix}360p_${segNum}.mp4`,
      spec.authQuery
    );
    const res = await fetch(url, {
      method: 'GET',
      headers: buildUpstreamHeaders(spec, { Range: 'bytes=0-255' }),
      signal: AbortSignal.timeout(3000),
    });
    captureAkamaiCookies(spec, res);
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
          lmMs > 0 ? Math.round(lmMs / 1000 - segIdx * 4.004) : startNum + 5;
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

function applyDiscoveredPeriod(
  spec: LivePeriodSpec,
  hit: { startNum: number; periodStartSec: number; clockOffsetMs: number }
): void {
  const keepStable =
    spec.p2StartNum === hit.startNum &&
    spec.periodStartSec > 0 &&
    hit.periodStartSec > 0 &&
    Math.abs(hit.periodStartSec - spec.periodStartSec) <= 2;

  spec.p2StartNum = hit.startNum;
  spec.periodStartSec = keepStable
    ? spec.periodStartSec
    : hit.periodStartSec || spec.periodStartSec || hit.startNum + 6;
  if (Number.isFinite(hit.clockOffsetMs) && hit.clockOffsetMs !== 0) {
    spec.clockOffsetMs = hit.clockOffsetMs;
  }
  spec.verifiedAtMs = Date.now();
  spec.needsResync = false;
  spec.lastUpstreamStatus = 200;
}

async function ensureEdgePeriodSynced(
  camId: '1' | '2' | '3',
  forceRescan = false
): Promise<LivePeriodSpec> {
  const spec = LIVE_SPECS[camId];
  if (
    !forceRescan &&
    !spec.needsResync &&
    spec.verifiedAtMs > 0 &&
    spec.lastUpstreamStatus !== 401 &&
    spec.lastUpstreamStatus !== 403
  ) {
    return spec;
  }
  if (spec.syncPromise) {
    return spec.syncPromise;
  }

  spec.syncPromise = (async () => {
    try {
      spec.lastUpstreamStatus = 0;

      // 0. Probe real manifest.mpd first to exchange short-lived hdnts -> hdntl cookie & read exact live period
      const manifestProbe = await probeEdgeManifest(spec);
      if (manifestProbe.ok) {
        return spec;
      }

      const init = await probeEdgeInitTiming(spec);
      if (init.status === 401 || init.status === 403) {
        spec.cookieHeader = '';
        spec.verifiedAtMs = 0;
        spec.needsResync = true;
        spec.lastUpstreamStatus = init.status;
        return spec;
      }

      const srvNowSec = init.status === 200
        ? init.srvNowSec
        : Math.floor((Date.now() + spec.clockOffsetMs) / 1000);
      if (init.status === 200) {
        spec.clockOffsetMs = init.clockOffsetMs;
      }

      // 1. First probe based on current known period start & number
      if (spec.p2StartNum && spec.periodStartSec) {
        const curEst =
          spec.p2StartNum + Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / 4.004) - 3);
        const curHit =
          (await probeEdgeSegmentSidx(spec, curEst)) ||
          (await Promise.all([curEst - 3, curEst + 2].map((s) => probeEdgeSegmentSidx(spec, s)))).find(
            Boolean
          );
        if (curHit) {
          applyDiscoveredPeriod(spec, curHit);
          return spec;
        }
      }

      // 2. Fallback probe anchored to init Last-Modified if period rolled over
      if (init.status === 200 && init.initSec > 0) {
        const elapsed = Math.max(0, srvNowSec - init.initSec);
        const estFromInit = init.initSec - 1 + Math.max(0, Math.floor(elapsed / 4.004) - 3);
        const initHit =
          (await probeEdgeSegmentSidx(spec, estFromInit)) ||
          (
            await Promise.all(
              [estFromInit - 3, estFromInit - 8, estFromInit + 2].map((s) =>
                probeEdgeSegmentSidx(spec, s)
              )
            )
          ).find(Boolean);
        if (initHit) {
          applyDiscoveredPeriod(spec, initHit);
          return spec;
        }
      }

      // 3. Fast coarse scan first (72h at 480s step = ~360 segs, well within Akamai DVR depth), then fine 12h fallback
      if (Date.now() - spec.lastRolloverScanAtMs >= 15_000) {
        spec.lastRolloverScanAtMs = Date.now();
        const coarseCandidates: number[] = [];
        const seen = new Set<number>();
        const anchorOffset = spec.camId === '1' ? 6 : 5;
        for (let T = srvNowSec - 12; T >= srvNowSec - 259200; T -= 480) {
          const est = T - anchorOffset + Math.max(0, Math.floor((srvNowSec - T) / 4.004));
          if (!seen.has(est)) {
            seen.add(est);
            coarseCandidates.push(est);
          }
        }

        for (let i = 0; i < coarseCandidates.length; i += 16) {
          const batch = coarseCandidates.slice(i, i + 16);
          const hits = await Promise.all(batch.map((seg) => probeEdgeSegmentSidx(spec, seg)));
          const found = hits.find(Boolean);
          if (found) {
            applyDiscoveredPeriod(spec, found);
            return spec;
          }
        }

        const fineCandidates: number[] = [];
        for (let T = srvNowSec - 24; T >= srvNowSec - 43200; T -= 36) {
          const est = T - anchorOffset + Math.max(0, Math.floor((srvNowSec - T) / 4.004));
          if (!seen.has(est)) {
            seen.add(est);
            fineCandidates.push(est);
          }
        }

        for (let i = 0; i < fineCandidates.length; i += 16) {
          const batch = fineCandidates.slice(i, i + 16);
          const hits = await Promise.all(batch.map((seg) => probeEdgeSegmentSidx(spec, seg)));
          const found = hits.find(Boolean);
          if (found) {
            applyDiscoveredPeriod(spec, found);
            return spec;
          }
        }
      }
    } finally {
      spec.syncPromise = null;
    }
    return spec;
  })();

  return spec.syncPromise;
}

function buildDecryptedLiveMpdXml(spec: LivePeriodSpec): string {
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
      <SegmentTemplate timescale="${spec.timescale}" duration="${spec.segmentDuration}" startNumber="${spec.p2StartNum}"/>
${videoReps}
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="true" startWithSAP="1">
      <SegmentTemplate timescale="${spec.audioTimescale}" media="${spec.audioMediaPattern}" initialization="${spec.audioInitFile}" duration="${spec.audioDuration}" startNumber="${spec.p2StartNum}"/>
      <Representation id="5" bandwidth="96000" audioSamplingRate="48000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
  <UTCTiming schemeIdUri="urn:mpeg:dash:utc:direct:2014" value="${pubIso}"/>
</MPD>`;
}

interface CachedSegment {
  data: Buffer;
  contentType: string;
  cachedAt: number;
}

const segmentCaches: Record<'1' | '2' | '3', Map<string, CachedSegment>> = {
  '1': new Map<string, CachedSegment>(),
  '2': new Map<string, CachedSegment>(),
  '3': new Map<string, CachedSegment>(),
};
const inflightSegments = new Map<string, Promise<{ status: number; data?: Buffer; contentType?: string }>>();
const MAX_CACHED_SEGMENTS_PER_CAM = 128;

function getCachedSegment(camId: '1' | '2' | '3', cacheKey: string): CachedSegment | null {
  const cache = segmentCaches[camId];
  const entry = cache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > 60_000) {
    cache.delete(cacheKey);
    return null;
  }
  cache.delete(cacheKey);
  cache.set(cacheKey, entry);
  return entry;
}

function setCachedSegment(camId: '1' | '2' | '3', cacheKey: string, value: CachedSegment): void {
  const cache = segmentCaches[camId];
  if (cache.size >= MAX_CACHED_SEGMENTS_PER_CAM) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(cacheKey, value);
}

async function fetchAndDecryptSegment(
  spec: LivePeriodSpec,
  fileName: string,
  allowPrefetchNext = true
): Promise<{ status: number; data?: Buffer; contentType?: string }> {
  const isInit = fileName.endsWith('_init.mp4');
  const cacheKey = `${spec.camId}:${fileName}`;

  const scheduleNextSegmentWarmup = () => {
    if (!allowPrefetchNext || isInit) return;
    const m = fileName.match(/^(.+_)(\d+)\.mp4$/);
    if (!m) return;
    const requestedNum = Number.parseInt(m[2], 10);
    if (!Number.isFinite(requestedNum) || requestedNum <= 0) return;

    const segDurSec = spec.timescale > 0 ? spec.segmentDuration / spec.timescale : 4.004;
    const srvNowSec = Math.floor((Date.now() + spec.clockOffsetMs) / 1000);
    const expectedLiveNum =
      spec.p2StartNum +
      Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / segDurSec));

    const nextNum = requestedNum + 1;
    // Only pre-warm N+1 when it is safely behind live edge (already encoded on CDN)
    if (nextNum > expectedLiveNum - 1) return;

    const nextFileName = `${m[1]}${nextNum}.mp4`;
    const nextCacheKey = `${spec.camId}:${nextFileName}`;
    if (getCachedSegment(spec.camId, nextCacheKey) || inflightSegments.has(nextCacheKey)) {
      return;
    }
    void fetchAndDecryptSegment(spec, nextFileName, false).catch(() => {});
  };

  if (!isInit) {
    const cached = getCachedSegment(spec.camId, cacheKey);
    if (cached) {
      scheduleNextSegmentWarmup();
      return { status: 200, data: cached.data, contentType: cached.contentType };
    }
  }

  const existing = inflightSegments.get(cacheKey);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<{ status: number; data?: Buffer; contentType?: string }> => {
    const upstreamUrl = appendStreamQuery(
      `${spec.baseDir}${fileName}`,
      spec.authQuery,
      isInit ? `_cb=${Date.now()}` : ''
    );

    const maxAttempts = 3;
    let lastStatus = 502;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await fetch(upstreamUrl, {
          method: 'GET',
          headers: buildUpstreamHeaders(spec),
          signal: AbortSignal.timeout(10000),
        });
        captureAkamaiCookies(spec, res);

        if (!res.ok) {
          lastStatus = res.status;
          const isTransientUpstream = res.status >= 500 || res.status === 429;
          if (isTransientUpstream && attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, attempt === 1 ? 150 : 350));
            continue;
          }

          if (res.status === 404 && !isInit) {
            const numMatch = fileName.match(/_(\d+)\.mp4$/);
            const requestedNum = numMatch ? Number.parseInt(numMatch[1], 10) : 0;
            const segDurSec = spec.timescale > 0 ? spec.segmentDuration / spec.timescale : 4.004;
            const srvNowSec = Math.floor((Date.now() + spec.clockOffsetMs) / 1000);
            const expectedLiveNum =
              spec.p2StartNum +
              Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / segDurSec));
            const now = Date.now();
            // Only mark period stale if an established segment behind the live edge 404s (avoid resync storms on +0/+1 live-edge probes)
            if (
              requestedNum > 0 &&
              requestedNum <= expectedLiveNum - 3 &&
              now - spec.last404ResyncAtMs >= 10_000
            ) {
              spec.last404ResyncAtMs = now;
              spec.needsResync = true;
              spec.verifiedAtMs = 0;
            }
          }
          if (res.status === 401 || res.status === 403) {
            spec.cookieHeader = '';
            spec.lastUpstreamStatus = res.status;
            spec.needsResync = true;
            spec.verifiedAtMs = 0;
          }
          return { status: res.status };
        }

        const raw = Buffer.from(await res.arrayBuffer());
        if (raw.byteLength === 0 && attempt < maxAttempts) {
          lastStatus = 502;
          await new Promise((r) => setTimeout(r, attempt === 1 ? 150 : 350));
          continue;
        }

        const u8 = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
        if (isInit) {
          cleanMp4InitInPlace(u8);
        } else {
          decryptMp4SegmentInPlace(u8, spec.keyBuf);
        }

        const contentType = fileName.includes('audio') ? 'audio/mp4' : 'video/mp4';
        if (!isInit) {
          setCachedSegment(spec.camId, cacheKey, {
            data: raw,
            contentType,
            cachedAt: Date.now(),
          });
          scheduleNextSegmentWarmup();
        }

        return { status: 200, data: raw, contentType };
      } catch {
        lastStatus = 502;
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, attempt === 1 ? 150 : 350));
          continue;
        }
      }
    }

    return { status: lastStatus };
  })();

  inflightSegments.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflightSegments.delete(cacheKey);
  }
}

const VIDEO_VIEWS_FILE = '/tmp/collabextra-video-views.json';

function loadServerVideoViews(): Record<string, number> {
  try {
    if (!fs.existsSync(VIDEO_VIEWS_FILE)) return {};
    const raw = fs.readFileSync(VIDEO_VIEWS_FILE, 'utf-8');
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

function saveServerVideoViews(counts: Record<string, number>): void {
  try {
    fs.writeFileSync(VIDEO_VIEWS_FILE, JSON.stringify(counts), 'utf-8');
  } catch {
    // Ignore disk write errors
  }
}

const serverVideoViews: Record<string, number> = loadServerVideoViews();

const DEFAULT_SHARE_KEY_SEED = 'collabextra:share:default-key:v1';
const SHARE_SECRET_FILE = '/tmp/collabextra-share-secret.key';
const SHARE_LINKS_FILE = '/tmp/collabextra-share-links.json';
const MAX_STORED_SHARE_LINKS = 5000;

function loadOrCreateShareSecret(): Buffer {
  const envSecret = process.env.SHARE_LINK_SECRET?.trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return crypto.createHash('sha256').update(DEFAULT_SHARE_KEY_SEED).digest();
}

function loadLegacyTmpShareSecret(): Buffer | null {
  try {
    if (fs.existsSync(SHARE_SECRET_FILE)) {
      const hex = fs.readFileSync(SHARE_SECRET_FILE, 'utf-8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // Ignore legacy secret read errors
  }
  return null;
}

const SHARE_LINK_SECRET_BUF = loadOrCreateShareSecret();
const LEGACY_TMP_SHARE_SECRET_BUF = loadLegacyTmpShareSecret();

interface ServerShareRecord {
  s: string;
  auth: string;
  videoId: string;
  pageType: 'video' | 'live';
  timestampSeconds?: number;
  thumbnailId?: string;
  createdAt: number;
}

interface ServerLiveThumbnailEntry {
  streamId: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Buffer;
  updatedAt: number;
}

interface ServerShareSnapshotEntry {
  snapId: string;
  streamId: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Buffer;
  createdAt: number;
}

const LIVE_THUMBNAILS_DIR = '/tmp/collabextra-live-thumbnails';
const MAX_LIVE_THUMBNAIL_BYTES = 750 * 1024;
const MAX_STORED_SHARE_SNAPSHOTS = 500;
const serverLiveThumbnails = new Map<string, ServerLiveThumbnailEntry>();
const serverShareSnapshots = new Map<string, ServerShareSnapshotEntry>();

function isValidLiveCatalogStreamId(streamId: string): boolean {
  return INITIAL_LIVE_STREAMS.some((s) => s.id === streamId && Boolean(s.isLive));
}

function decodeAndValidateLiveThumbnailDataUrl(raw: unknown): {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Buffer;
} | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;

  const rawMime = match[1].toLowerCase();
  const mimeType: 'image/jpeg' | 'image/png' | 'image/webp' =
    rawMime === 'image/png'
      ? 'image/png'
      : rawMime === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

  const data = Buffer.from(match[2], 'base64');
  if (data.length < 64 || data.length > MAX_LIVE_THUMBNAIL_BYTES) {
    return null;
  }

  const isJpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const isPng =
    data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
  const isWebp =
    data.length >= 12 &&
    data.subarray(0, 4).toString('ascii') === 'RIFF' &&
    data.subarray(8, 12).toString('ascii') === 'WEBP';

  if (mimeType === 'image/jpeg' && !isJpeg) return null;
  if (mimeType === 'image/png' && !isPng) return null;
  if (mimeType === 'image/webp' && !isWebp) return null;

  return { mimeType, data };
}

function ensureLiveThumbnailsDir(): void {
  try {
    if (!fs.existsSync(LIVE_THUMBNAILS_DIR)) {
      fs.mkdirSync(LIVE_THUMBNAILS_DIR, { recursive: true });
    }
  } catch {
    // Ignore directory creation errors
  }
}

function loadServerLiveThumbnailsFromDisk(): void {
  try {
    const indexPath = path.join(LIVE_THUMBNAILS_DIR, 'index.json');
    if (!fs.existsSync(indexPath)) return;
    const raw = fs.readFileSync(indexPath, 'utf-8');
    const parsed = JSON.parse(raw) as {
      channels?: Array<{
        streamId?: string;
        mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
        updatedAt?: number;
        file?: string;
      }>;
      shares?: Array<{
        snapId?: string;
        streamId?: string;
        mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
        createdAt?: number;
        file?: string;
      }>;
    };

    if (Array.isArray(parsed.channels)) {
      for (const ch of parsed.channels) {
        if (
          typeof ch.streamId === 'string' &&
          isValidLiveCatalogStreamId(ch.streamId) &&
          typeof ch.file === 'string' &&
          (ch.mimeType === 'image/jpeg' || ch.mimeType === 'image/png' || ch.mimeType === 'image/webp')
        ) {
          const fullPath = path.join(LIVE_THUMBNAILS_DIR, path.basename(ch.file));
          if (fs.existsSync(fullPath)) {
            const data = fs.readFileSync(fullPath);
            if (data.length >= 64 && data.length <= MAX_LIVE_THUMBNAIL_BYTES) {
              serverLiveThumbnails.set(ch.streamId, {
                streamId: ch.streamId,
                mimeType: ch.mimeType,
                data,
                updatedAt: typeof ch.updatedAt === 'number' ? ch.updatedAt : Date.now(),
              });
            }
          }
        }
      }
    }

    if (Array.isArray(parsed.shares)) {
      for (const sh of parsed.shares.slice(-MAX_STORED_SHARE_SNAPSHOTS)) {
        if (
          typeof sh.snapId === 'string' &&
          /^[a-f0-9]{12,32}$/.test(sh.snapId) &&
          typeof sh.streamId === 'string' &&
          isValidLiveCatalogStreamId(sh.streamId) &&
          typeof sh.file === 'string' &&
          (sh.mimeType === 'image/jpeg' || sh.mimeType === 'image/png' || sh.mimeType === 'image/webp')
        ) {
          const fullPath = path.join(LIVE_THUMBNAILS_DIR, path.basename(sh.file));
          if (fs.existsSync(fullPath)) {
            const data = fs.readFileSync(fullPath);
            if (data.length >= 64 && data.length <= MAX_LIVE_THUMBNAIL_BYTES) {
              serverShareSnapshots.set(sh.snapId, {
                snapId: sh.snapId,
                streamId: sh.streamId,
                mimeType: sh.mimeType,
                data,
                createdAt: typeof sh.createdAt === 'number' ? sh.createdAt : Date.now(),
              });
            }
          }
        }
      }
    }
  } catch {
    // Ignore disk load errors
  }
}

function persistLiveThumbnailsIndexToDisk(): void {
  try {
    ensureLiveThumbnailsDir();
    const channels = Array.from(serverLiveThumbnails.values()).map((entry) => {
      const file = `channel-${entry.streamId.replace(/[^a-zA-Z0-9_-]/g, '_')}.img`;
      fs.writeFileSync(path.join(LIVE_THUMBNAILS_DIR, file), entry.data);
      return {
        streamId: entry.streamId,
        mimeType: entry.mimeType,
        updatedAt: entry.updatedAt,
        file,
      };
    });
    const shares = Array.from(serverShareSnapshots.values())
      .slice(-MAX_STORED_SHARE_SNAPSHOTS)
      .map((entry) => {
        const file = `share-${entry.snapId}.img`;
        const filePath = path.join(LIVE_THUMBNAILS_DIR, file);
        if (!fs.existsSync(filePath)) {
          fs.writeFileSync(filePath, entry.data);
        }
        return {
          snapId: entry.snapId,
          streamId: entry.streamId,
          mimeType: entry.mimeType,
          createdAt: entry.createdAt,
          file,
        };
      });
    fs.writeFileSync(
      path.join(LIVE_THUMBNAILS_DIR, 'index.json'),
      JSON.stringify({ channels, shares }),
      'utf-8'
    );
  } catch {
    // Ignore disk persistence errors
  }
}

loadServerLiveThumbnailsFromDisk();

function saveChannelLiveThumbnail(
  streamId: string,
  image: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: Buffer }
): { entry: ServerLiveThumbnailEntry; channelUrl: string } {
  const updatedAt = Date.now();
  const entry: ServerLiveThumbnailEntry = {
    streamId,
    mimeType: image.mimeType,
    data: image.data,
    updatedAt,
  };
  serverLiveThumbnails.set(streamId, entry);
  persistLiveThumbnailsIndexToDisk();
  return {
    entry,
    channelUrl: `/api/live-thumbnails/${encodeURIComponent(streamId)}.jpg?v=${updatedAt}`,
  };
}

function saveShareLiveSnapshot(
  streamId: string,
  image: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: Buffer }
): { snapId: string; shareThumbnailUrl: string; channelThumbnailUrl: string } {
  const { channelUrl } = saveChannelLiveThumbnail(streamId, image);
  const snapId = crypto.randomBytes(10).toString('hex');
  if (serverShareSnapshots.size >= MAX_STORED_SHARE_SNAPSHOTS) {
    const oldestKey = serverShareSnapshots.keys().next().value;
    if (oldestKey) {
      serverShareSnapshots.delete(oldestKey);
      try {
        const oldPath = path.join(LIVE_THUMBNAILS_DIR, `share-${oldestKey}.img`);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  serverShareSnapshots.set(snapId, {
    snapId,
    streamId,
    mimeType: image.mimeType,
    data: image.data,
    createdAt: Date.now(),
  });
  persistLiveThumbnailsIndexToDisk();
  return {
    snapId,
    shareThumbnailUrl: `/api/live-thumbnails/s/${snapId}.jpg`,
    channelThumbnailUrl: channelUrl,
  };
}

function getServerLiveThumbnailsUrlMap(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [streamId, entry] of serverLiveThumbnails.entries()) {
    if (isValidLiveCatalogStreamId(streamId)) {
      out[streamId] = `/api/live-thumbnails/${encodeURIComponent(streamId)}.jpg?v=${entry.updatedAt}`;
    }
  }
  return out;
}

function loadServerShareLinks(): Map<string, ServerShareRecord> {
  const map = new Map<string, ServerShareRecord>();
  try {
    if (!fs.existsSync(SHARE_LINKS_FILE)) return map;
    const raw = fs.readFileSync(SHARE_LINKS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as ServerShareRecord).s === 'string' &&
          typeof (item as ServerShareRecord).auth === 'string' &&
          typeof (item as ServerShareRecord).videoId === 'string'
        ) {
          const rec = item as ServerShareRecord;
          map.set(rec.s, rec);
        }
      }
    }
  } catch {
    // Ignore disk read errors
  }
  return map;
}

function saveServerShareLinks(map: Map<string, ServerShareRecord>): void {
  try {
    const entries = Array.from(map.values()).slice(-MAX_STORED_SHARE_LINKS);
    fs.writeFileSync(SHARE_LINKS_FILE, JSON.stringify(entries), 'utf-8');
  } catch {
    // Ignore disk write errors
  }
}

const serverShareLinks = loadServerShareLinks();

function findServerCatalogVideo(videoId: string) {
  return (
    INITIAL_VIDEOS.find((v) => v.id === videoId) ??
    INITIAL_LIVE_STREAMS.find((s) => s.id === videoId) ??
    null
  );
}

function xorSharePayloadWithKeystream(data: Buffer, secret: Buffer, nonce: Buffer): Buffer {
  const out = Buffer.alloc(data.length);
  let offset = 0;
  let counter = 0;
  while (offset < data.length) {
    const block = crypto
      .createHmac('sha256', secret)
      .update(Buffer.concat([nonce, Buffer.from([counter & 0xff])]))
      .digest();
    const chunkLen = Math.min(block.length, data.length - offset);
    for (let i = 0; i < chunkLen; i += 1) {
      out[offset + i] = data[offset + i] ^ block[i];
    }
    offset += chunkLen;
    counter += 1;
  }
  return out;
}

function signShareTokenAuth(s: string, secretBuf: Buffer = SHARE_LINK_SECRET_BUF): string {
  return crypto
    .createHmac('sha256', secretBuf)
    .update(`collabextra:share:v1|${s}`)
    .digest('base64url')
    .slice(0, 24);
}

async function captureLiveStreamFrameViaFfmpeg(
  video: ReturnType<typeof findServerCatalogVideo>
): Promise<{ mimeType: 'image/jpeg'; data: Buffer } | null> {
  if (!video || !video.isLive || video.isOffline || !video.videoUrl) {
    return null;
  }

  const rawUrl = video.videoUrl.trim();
  const dashMatch = rawUrl.match(/^\/api\/edge-fetch\/(1|2|3)\/manifest\.mpd(?:\?.*)?$/);

  let inputUrl: string;
  let loopbackHeaders: string | undefined;

  if (dashMatch) {
    inputUrl = `http://127.0.0.1:${PORT}/api/edge-fetch/${dashMatch[1]}/manifest.mpd`;
    loopbackHeaders = `Origin: http://127.0.0.1:${PORT}\r\nReferer: http://127.0.0.1:${PORT}/\r\n`;
  } else {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || isDisallowedHostname(parsed.hostname)) {
        return null;
      }
      inputUrl = parsed.toString();
    } catch {
      return null;
    }
  }

  const args = [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    ...(loopbackHeaders ? ['-headers', loopbackHeaders] : ['-user_agent', DEFAULT_EDGE_UA]),
    '-i',
    inputUrl,
    '-frames:v',
    '1',
    '-vf',
    "scale='min(960,iw)':-2",
    '-q:v',
    '4',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    'pipe:1',
  ];

  return new Promise((resolve) => {
    execFile(
      'ffmpeg',
      args,
      {
        encoding: 'buffer',
        timeout: 3500,
        maxBuffer: MAX_LIVE_THUMBNAIL_BYTES,
      },
      (err, stdout) => {
        if (err || !stdout || !Buffer.isBuffer(stdout)) {
          resolve(null);
          return;
        }
        if (
          stdout.length < 64 ||
          stdout.length > MAX_LIVE_THUMBNAIL_BYTES ||
          stdout[0] !== 0xff ||
          stdout[1] !== 0xd8 ||
          stdout[2] !== 0xff
        ) {
          resolve(null);
          return;
        }
        resolve({ mimeType: 'image/jpeg', data: stdout });
      }
    );
  });
}

async function mintAuthenticatedShareToken(
  videoId: string,
  timestampSeconds?: number,
  thumbnailDataUrl?: unknown
): Promise<{ record: ServerShareRecord; thumbnailUrl?: string; channelThumbnailUrl?: string } | null> {
  const video = findServerCatalogVideo(videoId);
  if (!video) return null;

  const pageType: 'video' | 'live' = video.isLive ? 'live' : 'video';
  const pageCode = video.isLive ? 'l' : 'v';

  let safeTs = 0;
  if (!video.isLive && typeof timestampSeconds === 'number' && Number.isFinite(timestampSeconds)) {
    const floored = Math.floor(timestampSeconds);
    const maxAllowed =
      video.durationSeconds > 0 ? video.durationSeconds - 1 : Number.MAX_SAFE_INTEGER;
    if (floored >= 1 && floored <= maxAllowed) {
      safeTs = floored;
    }
  }

  let thumbnailId: string | undefined;
  let thumbnailUrl: string | undefined;
  let channelThumbnailUrl: string | undefined;

  if (video.isLive) {
    let decoded: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: Buffer } | null =
      decodeAndValidateLiveThumbnailDataUrl(thumbnailDataUrl);
    if (!decoded && !video.isOffline) {
      decoded = await captureLiveStreamFrameViaFfmpeg(video);
    }
    if (decoded) {
      const saved = saveShareLiveSnapshot(video.id, decoded);
      thumbnailId = saved.snapId;
      thumbnailUrl = saved.shareThumbnailUrl;
      channelThumbnailUrl = saved.channelThumbnailUrl;
    } else {
      const existingChannelThumb = serverLiveThumbnails.get(video.id);
      if (existingChannelThumb) {
        channelThumbnailUrl = `/api/live-thumbnails/${encodeURIComponent(video.id)}.jpg?v=${existingChannelThumb.updatedAt}`;
        thumbnailUrl = channelThumbnailUrl;
      }
    }
  }

  const nonce = crypto.randomBytes(10);
  const issuedSec = Math.floor(Date.now() / 1000);
  const payloadStr = thumbnailId
    ? `${video.id}|${pageCode}|${safeTs}|${issuedSec}|${thumbnailId}`
    : `${video.id}|${pageCode}|${safeTs}|${issuedSec}`;
  const payloadBuf = Buffer.from(payloadStr, 'utf-8');
  const masked = xorSharePayloadWithKeystream(payloadBuf, SHARE_LINK_SECRET_BUF, nonce);
  const s = Buffer.concat([Buffer.from([0x01]), nonce, masked]).toString('base64url');
  const auth = signShareTokenAuth(s, SHARE_LINK_SECRET_BUF);

  const record: ServerShareRecord = {
    s,
    auth,
    videoId: video.id,
    pageType,
    timestampSeconds: safeTs > 0 ? safeTs : undefined,
    ...(thumbnailId ? { thumbnailId } : {}),
    createdAt: Date.now(),
  };

  if (serverShareLinks.size >= MAX_STORED_SHARE_LINKS) {
    const oldestKey = serverShareLinks.keys().next().value;
    if (oldestKey) serverShareLinks.delete(oldestKey);
  }
  serverShareLinks.set(s, record);
  saveServerShareLinks(serverShareLinks);

  return { record, thumbnailUrl, channelThumbnailUrl };
}

function verifyAndResolveShareToken(
  s: string,
  auth: string
): {
  videoId: string;
  pageType: 'video' | 'live';
  timestampSeconds?: number;
  thumbnailId?: string;
  stored: boolean;
} | null {
  if (
    !/^[A-Za-z0-9_-]{16,180}$/.test(s) ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(auth)
  ) {
    return null;
  }

  const secretCandidates: Buffer[] = [SHARE_LINK_SECRET_BUF];
  if (
    LEGACY_TMP_SHARE_SECRET_BUF &&
    !LEGACY_TMP_SHARE_SECRET_BUF.equals(SHARE_LINK_SECRET_BUF)
  ) {
    secretCandidates.push(LEGACY_TMP_SHARE_SECRET_BUF);
  }

  const matchedSecretBuf = secretCandidates.find((candidate) =>
    constantTimeTokenEqual(auth, signShareTokenAuth(s, candidate))
  );

  if (!matchedSecretBuf) {
    return null;
  }

  const existing = serverShareLinks.get(s);
  if (existing && constantTimeTokenEqual(existing.auth, auth)) {
    const verified = findServerCatalogVideo(existing.videoId);
    if (!verified) return null;
    return {
      videoId: verified.id,
      pageType: verified.isLive ? 'live' : 'video',
      timestampSeconds:
        !verified.isLive &&
        typeof existing.timestampSeconds === 'number' &&
        existing.timestampSeconds > 0
          ? existing.timestampSeconds
          : undefined,
      thumbnailId: verified.isLive ? existing.thumbnailId : undefined,
      stored: true,
    };
  }

  try {
    const raw = Buffer.from(s, 'base64url');
    if (raw.length < 15 || raw[0] !== 0x01) {
      return null;
    }
    const nonce = raw.subarray(1, 11);
    const masked = raw.subarray(11);
    const plain = xorSharePayloadWithKeystream(masked, matchedSecretBuf, nonce).toString(
      'utf-8'
    );
    const parts = plain.split('|');
    if (parts.length !== 4 && parts.length !== 5) return null;

    const [videoId, pageCode, tsStr, issuedStr, rawThumbId] = parts;
    const video = findServerCatalogVideo(videoId);
    if (!video) return null;

    const expectedPageCode = video.isLive ? 'l' : 'v';
    if (pageCode !== expectedPageCode) return null;

    const issuedSec = Number.parseInt(issuedStr, 10);
    if (!Number.isSafeInteger(issuedSec) || issuedSec <= 0) return null;

    let timestampSeconds: number | undefined;
    if (!video.isLive && tsStr !== '0') {
      const parsedTs = Number.parseInt(tsStr, 10);
      if (
        !Number.isSafeInteger(parsedTs) ||
        parsedTs < 0 ||
        (video.durationSeconds > 0 && parsedTs >= video.durationSeconds)
      ) {
        return null;
      }
      if (parsedTs > 0) {
        timestampSeconds = parsedTs;
      }
    }

    const thumbnailId =
      video.isLive && typeof rawThumbId === 'string' && /^[a-f0-9]{12,32}$/.test(rawThumbId)
        ? rawThumbId
        : undefined;

    return {
      videoId: video.id,
      pageType: video.isLive ? 'live' : 'video',
      timestampSeconds,
      thumbnailId,
      stored: false,
    };
  } catch {
    return null;
  }
}

const FALLBACK_SHARE_PEPPER = 'cx-share-fallback-v1-9c4f2b8a';

function verifyFallbackShareTokenOnServer(
  s: string,
  auth: string
): { videoId: string; pageType: 'video' | 'live'; timestampSeconds?: number } | null {
  if (
    !s.startsWith('c1.') ||
    !/^c1\.[A-Za-z0-9_-]{16,180}$/.test(s) ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(auth)
  ) {
    return null;
  }
  try {
    const expectedAuth = crypto
      .createHash('sha256')
      .update(`${FALLBACK_SHARE_PEPPER}|${s}`)
      .digest('base64url')
      .slice(0, 24);
    if (!constantTimeTokenEqual(auth, expectedAuth)) {
      return null;
    }

    const raw = Buffer.from(s.slice(3), 'base64url');
    if (raw.length < 12) return null;
    const nonce = raw.subarray(0, 8);
    const masked = raw.subarray(8);
    const keystream = crypto
      .createHash('sha256')
      .update(Buffer.concat([Buffer.from(FALLBACK_SHARE_PEPPER, 'utf-8'), nonce]))
      .digest();

    const plainBuf = Buffer.alloc(masked.length);
    for (let i = 0; i < masked.length; i += 1) {
      plainBuf[i] = masked[i] ^ keystream[i % keystream.length];
    }
    const parts = plainBuf.toString('utf-8').split('|');
    if (parts.length !== 4) return null;

    const [videoId, pageCode, tsStr] = parts;
    const video = findServerCatalogVideo(videoId);
    if (!video) return null;
    if (pageCode !== (video.isLive ? 'l' : 'v')) return null;

    const parsedTs = tsStr === '0' ? 0 : Number.parseInt(tsStr, 10);
    return {
      videoId: video.id,
      pageType: video.isLive ? 'live' : 'video',
      timestampSeconds: !video.isLive && Number.isSafeInteger(parsedTs) && parsedTs > 0 ? parsedTs : undefined,
    };
  } catch {
    return null;
  }
}

function getRequestOrigin(req: Request): string {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || String(req.headers.host || '').trim();
  if (host) {
    const isLocal =
      host.startsWith('localhost') ||
      host.startsWith('127.0.0.1') ||
      host.startsWith('0.0.0.0');
    const proto = forwardedProto || (isLocal ? 'http' : req.protocol || 'https');
    return `${proto}://${host}`;
  }
  const envAppUrl = process.env.APP_URL?.trim();
  if (envAppUrl) {
    try {
      return new URL(envAppUrl).origin;
    } catch {
      // Ignore invalid APP_URL
    }
  }
  return 'https://collabextra.dpdns.org';
}

function injectSocialMetaTags(html: string, req: Request): string {
  const origin = getRequestOrigin(req);
  const s = typeof req.query.s === 'string' ? req.query.s.trim() : '';
  const auth = typeof req.query.auth === 'string' ? req.query.auth.trim() : '';
  const rawId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const rawPage = typeof req.query.page === 'string' ? req.query.page.trim() : '';

  let matchedVideo = null;
  let startSeconds: number | undefined;
  let shareThumbnailUrl: string | undefined;
  let page: AppView = 'welcome';

  if (s && auth) {
    const resolved =
      verifyAndResolveShareToken(s, auth) ?? verifyFallbackShareTokenOnServer(s, auth);
    if (resolved) {
      matchedVideo = findServerCatalogVideo(resolved.videoId);
      startSeconds = resolved.timestampSeconds;
      if (matchedVideo) {
        page = 'watch';
        if (matchedVideo.isLive) {
          const thumbId =
            'thumbnailId' in resolved && typeof resolved.thumbnailId === 'string'
              ? resolved.thumbnailId
              : undefined;
          const snap = thumbId ? serverShareSnapshots.get(thumbId) : undefined;
          if (snap && snap.streamId === matchedVideo.id) {
            shareThumbnailUrl = `/api/live-thumbnails/s/${thumbId}.jpg`;
          } else {
            const channelEntry = serverLiveThumbnails.get(matchedVideo.id);
            if (channelEntry) {
              shareThumbnailUrl = `/api/live-thumbnails/${encodeURIComponent(matchedVideo.id)}.jpg?v=${channelEntry.updatedAt}`;
            }
          }
        }
      }
    }
  } else if (rawId) {
    matchedVideo = findServerCatalogVideo(rawId);
    if (matchedVideo) {
      page = 'watch';
      const rawT = typeof req.query.t === 'string' ? Number.parseInt(req.query.t, 10) : 0;
      if (Number.isSafeInteger(rawT) && rawT > 0) {
        startSeconds = rawT;
      }
    }
  } else if (rawPage === 'home' || rawPage === 'video' || rawPage === 'live' || rawPage === 'welcome') {
    page = rawPage;
  }

  const meta = buildPageMetadata({
    page,
    video: matchedVideo,
    origin,
    requestUrl: req.originalUrl,
    startSeconds,
    liveThumbnails: getServerLiveThumbnailsUrlMap(),
    shareThumbnailUrl,
  });
  const tagsHtml = `<!-- SEO_META_START -->\n    ${renderMetaTagsHtml(meta)}\n    <!-- SEO_META_END -->`;

  if (/<!--\s*SEO_META_START\s*-->[\s\S]*?<!--\s*SEO_META_END\s*-->/.test(html)) {
    return html.replace(
      /<!--\s*SEO_META_START\s*-->[\s\S]*?<!--\s*SEO_META_END\s*-->/,
      tagsHtml
    );
  }

  const stripped = html
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta[^>]+name=["']description["'][^>]*>/gi, '')
    .replace(/<meta[^>]+property=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta[^>]+name=["']twitter:[^"']+["'][^>]*>/gi, '')
    .replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '');

  return stripped.replace(/<\/head>/i, `  ${tagsHtml}\n  </head>`);
}

const STREAM_SESSION_TTL_MS = 45_000;
const SERVER_STREAM_SECRET = crypto
  .createHash('sha256')
  .update(
    process.env.STREAM_SESSION_SECRET?.trim() ||
      process.env.SHARE_LINK_SECRET?.trim() ||
      process.env.LIVE_CHAT_ADMIN_CODE?.trim() ||
      'collabextra:stream-session:v1'
  )
  .digest('hex');

const STREAM_HLS_CHANNELS: Record<string, string> = {
  hls2: (process.env.STREAM_HLS_2_CHANNEL || 'see-nothing').trim().replace(/^@/, ''),
};

interface DynamicHlsCacheEntry {
  sourceKey: string;
  masterText: string;
  masterUrl: string;
  variantsByKey: Map<string, string>;
  fetchedAtMs: number;
  refreshAtMs: number;
  isOffline: boolean;
  isEventPlayback: boolean;
  livestreamId: number | null;
  isStillLive: boolean;
  liveCheckAtMs: number;
  liveCheckPromise: Promise<boolean> | null;
  lastErrorStatus: number;
  refreshPromise: Promise<DynamicHlsResolveResult> | null;
}

type DynamicHlsResolveResult =
  | {
      ok: true;
      masterText: string;
      masterUrl: string;
      variantsByKey: Map<string, string>;
      isEventPlayback: boolean;
      isStillLive: boolean;
    }
  | {
      ok: false;
      status: number;
    };

const dynamicHlsCache = new Map<string, DynamicHlsCacheEntry>();

function runCurlText(url: string, extraHeaders: string[] = []): Promise<string | null> {
  return new Promise((resolve) => {
    const args = [
      '-sS',
      '-L',
      '--fail-with-body',
      '--max-time',
      '9',
      '-A',
      DEFAULT_EDGE_UA,
      ...extraHeaders.flatMap((h) => ['-H', h]),
      url,
    ];
    execFile('curl', args, { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      resolve(stdout);
    });
  });
}

function parseJwtTokenExpMs(urlStr: string): number {
  try {
    const parsed = new URL(urlStr);
    const tok = parsed.searchParams.get('token') || '';
    const parts = tok.split('.');
    if (parts.length >= 2) {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { exp?: unknown };
      if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 1_000_000_000) {
        return payload.exp * 1000;
      }
    }
  } catch {
    // Ignore invalid JWT format
  }
  return Date.now() + 5 * 60_000;
}

async function fetchKickTextWithCurlFallback(url: string, acceptHeader = 'text/html'): Promise<string> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_EDGE_UA,
        Accept: acceptHeader,
      },
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const txt = await res.text();
      if (txt) return txt;
    }
  } catch {
    // Fall back to curl below
  }
  return (await runCurlText(url, [`Accept: ${acceptHeader}`])) || '';
}

function extractKickChannelIdFromThumbnailUrl(rawUrl: unknown): number | null {
  if (typeof rawUrl !== 'string') return null;
  const m = rawUrl.match(/\/channels\/(\d+)\//i);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractKickLiveVodIdFromHtml(html: string, livestreamId: number | null): string {
  if (!html) return '';
  if (livestreamId !== null) {
    const idTokens = [
      `\\"id\\":${livestreamId}`,
      `"id":${livestreamId}`,
    ];
    for (const token of idTokens) {
      const idx = html.indexOf(token);
      if (idx >= 0) {
        const windowSlice = html.slice(idx, idx + 6000);
        const vodMatch = windowSlice.match(/\\?"vod_id\\?":\s*\\?"([0-9a-f-]{20,64})\\?"/i);
        if (vodMatch?.[1]) {
          return vodMatch[1];
        }
      }
    }
    const webQueryIdx = html.indexOf(`getChannelLivestream`);
    if (webQueryIdx >= 0) {
      const querySlice = html.slice(webQueryIdx, webQueryIdx + 2000);
      const webIdMatch = querySlice.match(/\\?"livestream\\?"\s*:\s*\{[\s\S]{0,600}?\\?"id\\?"\s*:\s*\\?"([0-9a-f-]{20,64})\\?"/i);
      if (webIdMatch?.[1]) {
        return webIdMatch[1];
      }
    }
  }
  const genericMatch = html.match(/\\?"vod_id\\?":\s*\\?"([0-9a-f-]{20,64})\\?"/i);
  return genericMatch?.[1] || '';
}

function extractStreamKickMasterFromHtml(html: string): string {
  if (!html) return '';
  let searchPos = 0;
  for (let i = 0; i < 12; i += 1) {
    const idx = html.indexOf('stream.kick.com', searchPos);
    if (idx < 0) break;
    const slice = html.slice(Math.max(0, idx - 16), idx + 512);
    const rawMatch = slice.match(
      /https?:\\?\/\\?\/stream\.kick\.com\/[^"'\s<>\\]+?\/media\/hls\/master\.m3u8(?:\?[^"'\s<>\\]*)?/i
    );
    if (rawMatch?.[0]) {
      return rawMatch[0].replace(/\\\//g, '/');
    }
    searchPos = idx + 15;
  }
  return '';
}

async function fetchKickMasterAndVerifyFirstChild(
  masterUrl: string,
  originHeader: string,
  requireChildSegments = false
): Promise<{ masterText: string; finalMasterUrl: string; status: number } | null> {
  const headers = {
    Origin: originHeader,
    Referer: `${originHeader}/`,
    'User-Agent': DEFAULT_EDGE_UA,
  };
  let masterText = '';
  let finalMasterUrl = masterUrl;
  let status = 502;

  try {
    const mRes = await fetch(masterUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(8000),
    });
    status = mRes.status || 502;
    if (mRes.ok) {
      masterText = await mRes.text();
      finalMasterUrl = mRes.url || masterUrl;
    }
  } catch {
    status = 502;
  }

  if (!masterText || !masterText.includes('#EXTM3U')) {
    const curlMaster = await runCurlText(masterUrl, [
      `Origin: ${originHeader}`,
      `Referer: ${originHeader}/`,
    ]);
    if (curlMaster && curlMaster.includes('#EXTM3U')) {
      masterText = curlMaster;
      status = 200;
    }
  }

  if (!masterText || !masterText.includes('#EXTM3U') || !masterText.includes('#EXT-X-STREAM-INF')) {
    return null;
  }

  if (requireChildSegments) {
    const firstVariantRel = masterText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    if (!firstVariantRel) return null;
    const firstVariantUrl = resolveUpstreamUri(firstVariantRel, finalMasterUrl);
    let cText = '';
    try {
      const cRes = await fetch(firstVariantUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(6000),
      });
      if (cRes.ok) {
        cText = await cRes.text();
      }
    } catch {
      cText = '';
    }
    if (!cText || !cText.includes('#EXTM3U')) {
      const curlChild = await runCurlText(firstVariantUrl, [
        `Origin: ${originHeader}`,
        `Referer: ${originHeader}/`,
      ]);
      if (curlChild) {
        cText = curlChild;
      }
    }
    if (!cText.includes('#EXTM3U') || !cText.includes('#EXTINF')) {
      return null;
    }
  }

  return { masterText, finalMasterUrl, status };
}

async function fetchKickLiveMetadataFromWebApi(
  slug: string
): Promise<{ vodId: string; channelId: number | null }> {
  const rawJson = await fetchKickTextWithCurlFallback(
    `https://web.kick.com/api/v1/channels/${encodeURIComponent(slug)}/livestream`,
    'application/json'
  );
  if (!rawJson) return { vodId: '', channelId: null };
  try {
    const parsed = JSON.parse(rawJson) as {
      data?: {
        livestream?: {
          id?: unknown;
          thumbnail?: { src?: unknown } | null;
        } | null;
      } | null;
    };
    const ls = parsed?.data?.livestream;
    const vodId =
      ls && typeof ls.id === 'string' && /^[0-9a-f-]{20,64}$/i.test(ls.id) ? ls.id : '';
    const channelId = extractKickChannelIdFromThumbnailUrl(ls?.thumbnail?.src);
    return { vodId, channelId };
  } catch {
    return { vodId: '', channelId: null };
  }
}

async function fetchKickRecordingUrlFromWebApi(
  channelId: number,
  vodId: string
): Promise<string> {
  const rawJson = await fetchKickTextWithCurlFallback(
    `https://web.kick.com/api/v1/channels/${channelId}/videos/${encodeURIComponent(vodId)}`,
    'application/json'
  );
  if (!rawJson) return '';
  try {
    const parsed = JSON.parse(rawJson) as {
      data?: { recording_url?: unknown } | null;
    };
    const recUrl =
      parsed?.data && typeof parsed.data.recording_url === 'string'
        ? parsed.data.recording_url.trim()
        : '';
    return /^https:\/\/stream\.kick\.com\/[^"'\s<>]+\/media\/hls\/master\.m3u8/i.test(recUrl)
      ? recUrl
      : '';
  } catch {
    return '';
  }
}

async function fetchKickLiveVodIdFromVideosApi(
  slug: string,
  livestreamId: number | null
): Promise<string> {
  const rawJson = await fetchKickTextWithCurlFallback(
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/videos`,
    'application/json'
  );
  if (!rawJson) return '';
  try {
    const parsed = JSON.parse(rawJson) as
      | Array<{
          id?: unknown;
          is_live?: unknown;
          video?: { uuid?: unknown; live_stream_id?: unknown } | null;
        }>
      | { data?: Array<{ id?: unknown; is_live?: unknown; video?: { uuid?: unknown; live_stream_id?: unknown } | null }> };
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
    if (list.length === 0) return '';
    if (livestreamId !== null) {
      const exact = list.find(
        (item) =>
          item &&
          (item.id === livestreamId || item.video?.live_stream_id === livestreamId) &&
          typeof item.video?.uuid === 'string' &&
          /^[0-9a-f-]{20,64}$/i.test(item.video.uuid)
      );
      if (exact?.video?.uuid && typeof exact.video.uuid === 'string') {
        return exact.video.uuid;
      }
    }
    const liveEntry = list.find(
      (item) =>
        item &&
        item.is_live === true &&
        typeof item.video?.uuid === 'string' &&
        /^[0-9a-f-]{20,64}$/i.test(item.video.uuid)
    );
    if (liveEntry?.video?.uuid && typeof liveEntry.video.uuid === 'string') {
      return liveEntry.video.uuid;
    }
  } catch {
    // Fall back to HTML lookup below
  }
  return '';
}

async function resolveKickEventMasterUrl(
  slug: string,
  livestreamId: number | null,
  channelId: number | null
): Promise<{ masterUrl: string; masterText: string } | null> {
  const webMeta = await fetchKickLiveMetadataFromWebApi(slug);
  const resolvedChannelId = channelId ?? webMeta.channelId;

  const tryCandidateVodId = async (
    vodId: string
  ): Promise<{ masterUrl: string; masterText: string } | null> => {
    let candidateMasterUrl = '';
    if (resolvedChannelId !== null) {
      candidateMasterUrl = await fetchKickRecordingUrlFromWebApi(resolvedChannelId, vodId);
    }
    if (!candidateMasterUrl) {
      const vodHtml = await fetchKickTextWithCurlFallback(
        `https://kick.com/${encodeURIComponent(slug)}/videos/${encodeURIComponent(vodId)}`,
        'text/html'
      );
      candidateMasterUrl = extractStreamKickMasterFromHtml(vodHtml);
    }
    if (!candidateMasterUrl) return null;

    const verified = await fetchKickMasterAndVerifyFirstChild(
      candidateMasterUrl,
      'https://kick.com',
      true
    );
    if (!verified) return null;
    return {
      masterUrl: verified.finalMasterUrl,
      masterText: verified.masterText,
    };
  };

  const triedVodIds = new Set<string>();
  if (webMeta.vodId) {
    triedVodIds.add(webMeta.vodId);
    const hit = await tryCandidateVodId(webMeta.vodId);
    if (hit) return hit;
  }

  const channelHtml = await fetchKickTextWithCurlFallback(
    `https://kick.com/${encodeURIComponent(slug)}`,
    'text/html'
  );
  const htmlVodId = extractKickLiveVodIdFromHtml(channelHtml, livestreamId);
  if (htmlVodId && !triedVodIds.has(htmlVodId)) {
    triedVodIds.add(htmlVodId);
    const hit = await tryCandidateVodId(htmlVodId);
    if (hit) return hit;
  }

  const videosApiVodId = await fetchKickLiveVodIdFromVideosApi(slug, livestreamId);
  if (videosApiVodId && !triedVodIds.has(videosApiVodId)) {
    triedVodIds.add(videosApiVodId);
    const hit = await tryCandidateVodId(videosApiVodId);
    if (hit) return hit;
  }

  return null;
}

async function fetchKickChannelPlayback(slug: string): Promise<{
  ok: boolean;
  offline: boolean;
  status: number;
  playbackUrl: string;
  livestreamId: number | null;
  channelId: number | null;
}> {
  const endpoints = [
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/livestream`,
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`,
    `https://kick.com/api/v1/channels/${encodeURIComponent(slug)}`,
  ];
  let lastStatus = 502;

  for (const endpoint of endpoints) {
    let rawJsonText = '';
    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        rawJsonText = await res.text();
      } else {
        lastStatus = res.status || 502;
      }
    } catch {
      lastStatus = 502;
    }

    if (!rawJsonText) {
      const curlOut = await runCurlText(endpoint, ['Accept: application/json']);
      if (curlOut && curlOut.trim().startsWith('{')) {
        rawJsonText = curlOut;
      }
    }

    if (!rawJsonText) continue;

    try {
      const parsed = JSON.parse(rawJsonText) as {
        id?: unknown;
        data?: { id?: unknown; channel_id?: unknown; playback_url?: unknown; thumbnail?: { src?: unknown } | null } | null;
        playback_url?: unknown;
        livestream?: { id?: unknown; channel_id?: unknown; is_live?: unknown; thumbnail?: { src?: unknown } | null } | null;
        slug?: unknown;
        error?: unknown;
      };
      if (parsed && typeof parsed === 'object') {
        if ('error' in parsed && !('slug' in parsed) && !('data' in parsed)) {
          lastStatus = 403;
          continue;
        }
        if ('data' in parsed) {
          const playbackUrl =
            parsed.data && typeof parsed.data.playback_url === 'string'
              ? parsed.data.playback_url.trim()
              : '';
          const livestreamId =
            parsed.data && typeof parsed.data.id === 'number' && Number.isFinite(parsed.data.id)
              ? parsed.data.id
              : null;
          const channelId =
            parsed.data && typeof parsed.data.channel_id === 'number' && Number.isFinite(parsed.data.channel_id)
              ? parsed.data.channel_id
              : extractKickChannelIdFromThumbnailUrl(parsed.data?.thumbnail?.src);
          if (!parsed.data || !/^https?:\/\//i.test(playbackUrl)) {
            return { ok: false, offline: true, status: 404, playbackUrl: '', livestreamId: null, channelId: null };
          }
          return { ok: true, offline: false, status: 200, playbackUrl, livestreamId, channelId };
        }
        const playbackUrl =
          typeof parsed.playback_url === 'string' ? parsed.playback_url.trim() : '';
        const hasLiveStream =
          parsed.livestream !== null &&
          parsed.livestream !== undefined &&
          parsed.livestream.is_live !== false;
        const livestreamId =
          parsed.livestream &&
          typeof parsed.livestream.id === 'number' &&
          Number.isFinite(parsed.livestream.id)
            ? parsed.livestream.id
            : null;
        const channelId =
          typeof parsed.id === 'number' && Number.isFinite(parsed.id)
            ? parsed.id
            : parsed.livestream && typeof parsed.livestream.channel_id === 'number' && Number.isFinite(parsed.livestream.channel_id)
              ? parsed.livestream.channel_id
              : extractKickChannelIdFromThumbnailUrl(parsed.livestream?.thumbnail?.src);

        if (!hasLiveStream || !/^https?:\/\//i.test(playbackUrl)) {
          return { ok: false, offline: true, status: 404, playbackUrl: '', livestreamId: null, channelId: null };
        }
        return { ok: true, offline: false, status: 200, playbackUrl, livestreamId, channelId };
      }
    } catch {
      // Try next endpoint
    }
  }

  return { ok: false, offline: false, status: lastStatus, playbackUrl: '', livestreamId: null, channelId: null };
}

async function isKickChannelStillLive(sourceKey: string): Promise<boolean> {
  const slug = STREAM_HLS_CHANNELS[sourceKey];
  const entry = dynamicHlsCache.get(sourceKey);
  if (!slug || !entry) return false;

  const now = Date.now();
  if (now - entry.liveCheckAtMs < 30_000) {
    return entry.isStillLive;
  }
  if (entry.liveCheckPromise) {
    return entry.liveCheckPromise;
  }

  entry.liveCheckPromise = (async () => {
    try {
      const chRes = await fetchKickChannelPlayback(slug);
      const tNow = Date.now();
      entry.liveCheckAtMs = tNow;
      if (chRes.ok) {
        entry.isStillLive = true;
        entry.isOffline = false;
      } else if (chRes.offline) {
        entry.isStillLive = false;
        entry.isOffline = true;
        entry.masterText = '';
        entry.variantsByKey = new Map();
        entry.refreshAtMs = tNow + 10_000;
      }
      return entry.isStillLive;
    } finally {
      entry.liveCheckPromise = null;
    }
  })();

  return entry.liveCheckPromise;
}

function buildHlsMediaVariantKey(line: string, index: number): string {
  const typeMatch = line.match(/TYPE=([^,\s]+)/i)?.[1]?.toUpperCase() || 'MEDIA';
  const groupMatch = line.match(/GROUP-ID="([^"]+)"/i)?.[1] || '';
  const langMatch = line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '';
  const nameMatch = line.match(/NAME="([^"]+)"/i)?.[1] || '';
  return `m:${typeMatch}:${groupMatch}:${langMatch || nameMatch || index}`;
}

function buildHlsStreamVariantKey(streamInfLine: string, index: number): string {
  const videoMatch = streamInfLine.match(/VIDEO="([^"]+)"/i)?.[1] || '';
  const resMatch = streamInfLine.match(/RESOLUTION=(\d+x\d+)/i)?.[1] || '';
  const bwMatch = streamInfLine.match(/BANDWIDTH=(\d+)/i)?.[1] || '';
  return `v:${videoMatch || resMatch || bwMatch || index}`;
}

function extractHlsMasterVariants(
  manifestText: string,
  basePlaylistUrl: string
): Map<string, string> {
  const variants = new Map<string, string>();
  const usedKeys = new Set<string>();
  const uniqueKey = (rawKey: string) => {
    let key = rawKey;
    let n = 1;
    while (usedKeys.has(key)) {
      n += 1;
      key = `${rawKey}#${n}`;
    }
    usedKeys.add(key);
    return key;
  };

  const lines = manifestText.split(/\r?\n/);
  let pendingStreamKey: string | null = null;
  let streamIdx = 0;
  let mediaIdx = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
        pendingStreamKey = uniqueKey(buildHlsStreamVariantKey(trimmed, streamIdx));
        streamIdx += 1;
      } else {
        pendingStreamKey = null;
        if (trimmed.includes('URI="') && trimmed.startsWith('#EXT-X-MEDIA')) {
          const uriMatch = trimmed.match(/URI="([^"]+)"/);
          if (uriMatch) {
            const abs = resolveUpstreamUri(uriMatch[1], basePlaylistUrl);
            const mKey = uniqueKey(buildHlsMediaVariantKey(trimmed, mediaIdx));
            mediaIdx += 1;
            variants.set(mKey, abs);
          }
        }
      }
      continue;
    }

    const absUrl = resolveUpstreamUri(trimmed, basePlaylistUrl);
    if (pendingStreamKey) {
      variants.set(pendingStreamKey, absUrl);
      pendingStreamKey = null;
    } else if (isHlsPlaylistUri(absUrl)) {
      variants.set(uniqueKey(`v:${streamIdx}`), absUrl);
      streamIdx += 1;
    }
  }

  return variants;
}

async function resolveDynamicHlsSource(
  sourceKey: string,
  forceRefresh = false
): Promise<DynamicHlsResolveResult> {
  const slug = STREAM_HLS_CHANNELS[sourceKey];
  if (!slug) {
    return { ok: false, status: 404 };
  }

  let entry = dynamicHlsCache.get(sourceKey);
  if (!entry) {
    entry = {
      sourceKey,
      masterText: '',
      masterUrl: '',
      variantsByKey: new Map(),
      fetchedAtMs: 0,
      refreshAtMs: 0,
      isOffline: false,
      isEventPlayback: false,
      livestreamId: null,
      isStillLive: false,
      liveCheckAtMs: 0,
      liveCheckPromise: null,
      lastErrorStatus: 0,
      refreshPromise: null,
    };
    dynamicHlsCache.set(sourceKey, entry);
  }

  const now = Date.now();
  if (!forceRefresh && entry.masterText && now < entry.refreshAtMs) {
    return {
      ok: true,
      masterText: entry.masterText,
      masterUrl: entry.masterUrl,
      variantsByKey: entry.variantsByKey,
      isEventPlayback: entry.isEventPlayback,
      isStillLive: entry.isStillLive,
    };
  }
  if (!forceRefresh && entry.isOffline && now - entry.fetchedAtMs < 10_000) {
    return { ok: false, status: 404 };
  }
  if (entry.refreshPromise) {
    return entry.refreshPromise;
  }

  entry.refreshPromise = (async (): Promise<DynamicHlsResolveResult> => {
    try {
      const channelRes = await fetchKickChannelPlayback(slug);
      const tNow = Date.now();
      if (!channelRes.ok) {
        entry!.fetchedAtMs = tNow;
        entry!.isOffline = channelRes.offline;
        entry!.isStillLive = false;
        entry!.isEventPlayback = false;
        entry!.livestreamId = null;
        entry!.lastErrorStatus = channelRes.status;
        if (channelRes.offline) {
          entry!.masterText = '';
          entry!.masterUrl = '';
          entry!.variantsByKey = new Map();
          entry!.refreshAtMs = tNow + 10_000;
        }
        return { ok: false, status: channelRes.status || 404 };
      }

      // If we already resolved the persistent stream.kick.com EVENT master for this same livestream, keep reusing it
      if (
        !forceRefresh &&
        entry!.isEventPlayback &&
        entry!.masterText &&
        entry!.livestreamId !== null &&
        entry!.livestreamId === channelRes.livestreamId
      ) {
        entry!.fetchedAtMs = tNow;
        entry!.liveCheckAtMs = tNow;
        entry!.isOffline = false;
        entry!.isStillLive = true;
        entry!.refreshAtMs = tNow + 60_000;
        return {
          ok: true,
          masterText: entry!.masterText,
          masterUrl: entry!.masterUrl,
          variantsByKey: entry!.variantsByKey,
          isEventPlayback: true,
          isStillLive: true,
        };
      }

      // Prefer Kick full-DVR EVENT playlist (stream.kick.com/.../master.m3u8) so viewers can scrub from stream start
      const eventResolved = await resolveKickEventMasterUrl(
        slug,
        channelRes.livestreamId,
        channelRes.channelId
      );
      let masterText = eventResolved?.masterText || '';
      let masterUrl = eventResolved?.masterUrl || channelRes.playbackUrl;
      let isEventPlayback = Boolean(eventResolved);
      let masterStatus = eventResolved ? 200 : 502;

      if (!isEventPlayback) {
        const verifiedLive = await fetchKickMasterAndVerifyFirstChild(
          channelRes.playbackUrl,
          'https://player.kick.com',
          false
        );
        if (verifiedLive) {
          masterText = verifiedLive.masterText;
          masterUrl = verifiedLive.finalMasterUrl;
          masterStatus = verifiedLive.status;
        }
      }

      if (!masterText || !masterText.includes('#EXTM3U')) {
        entry!.fetchedAtMs = Date.now();
        entry!.lastErrorStatus = masterStatus;
        return { ok: false, status: masterStatus || 502 };
      }

      const variantsByKey = extractHlsMasterVariants(masterText, masterUrl);
      const tokenExpMs = parseJwtTokenExpMs(channelRes.playbackUrl);
      const completedAt = Date.now();

      entry!.masterText = masterText;
      entry!.masterUrl = masterUrl;
      entry!.variantsByKey = variantsByKey;
      entry!.fetchedAtMs = completedAt;
      entry!.liveCheckAtMs = completedAt;
      entry!.isOffline = false;
      entry!.isStillLive = true;
      entry!.isEventPlayback = isEventPlayback;
      entry!.livestreamId = channelRes.livestreamId;
      entry!.lastErrorStatus = 200;
      entry!.refreshAtMs = isEventPlayback
        ? completedAt + 60_000
        : Math.min(
            completedAt + 25_000,
            Math.max(completedAt + 15_000, tokenExpMs - 90_000)
          );

      return {
        ok: true,
        masterText,
        masterUrl,
        variantsByKey,
        isEventPlayback,
        isStillLive: true,
      };
    } finally {
      entry!.refreshPromise = null;
    }
  })();

  return entry.refreshPromise;
}

interface ServerChildPlaylist {
  realUrl: string;
  exp: number;
  variantKey?: string;
}

interface ServerStreamSession {
  sid: string;
  kind: 'dash' | 'hls';
  originalUrl: string;
  camId?: '1' | '2' | '3';
  hlsSourceKey?: string;
  isLive: boolean;
  exp: number;
  manifestReadCount: number;
  lastActivityAt: number;
  childUrls: Map<string, ServerChildPlaylist>;
}

const serverStreamSessions = new Map<string, ServerStreamSession>();

function signServerStreamToken(
  sid: string,
  kind: 'dash' | 'hls',
  resourceKey: string,
  exp: number
): string {
  return crypto
    .createHmac('sha256', SERVER_STREAM_SECRET)
    .update(`${sid}|${kind}|${resourceKey}|${exp}`)
    .digest('base64url')
    .slice(0, 22);
}

function constantTimeTokenEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return true;
  }
  const ipv4Match = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const [, aStr, bStr] = ipv4Match;
    const a = Number(aStr);
    const b = Number(bStr);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function isAllowedUpstreamStreamUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/^\/api\/edge-fetch\/(1|2|3)\/manifest\.mpd(?:\?.*)?$/.test(trimmed)) {
    return true;
  }
  if (/^\/api\/edge-fetch\/hls2\/master\.m3u8(?:\?.*)?$/.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (isDisallowedHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function isAllowedProxyOrigin(rawOrigin: string): boolean {
  if (!rawOrigin) return false;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    const extraOrigins = (process.env.ALLOWED_PROXY_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (
      extraOrigins.includes(parsed.origin.toLowerCase()) ||
      extraOrigins.includes(host)
    ) {
      return true;
    }

    return (
      host === 'collabextra.dpdns.org' ||
      host.endsWith('.collabextra.dpdns.org') ||
      host === 'aistudio.google.com' ||
      host.endsWith('.scf.usercontent.goog') ||
      host.endsWith('.usercontent.goog') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.pages.dev') ||
      host.endsWith('.workers.dev') ||
      host.endsWith('.vercel.app') ||
      host.endsWith('.netlify.app') ||
      host.endsWith('.github.io') ||
      host.endsWith('.ai.studio') ||
      host.endsWith('.run.app') ||
      host.endsWith('.hf.space') ||
      host.endsWith('.onrender.com') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function assertInternalPlayerRequest(
  req: Request,
  allowNativeMediaPlayer = false,
  allowSignedOpaqueClient = false
): boolean {
  const secMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
  const secDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const secSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const accept = String(req.headers.accept || '').toLowerCase();
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  const originHeader = String(req.headers.origin || '');
  const referer = String(req.headers.referer || '');
  const rawHost = String(req.headers.host || '').toLowerCase();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (secMode === 'navigate' || secDest === 'document') {
    return false;
  }
  if (secSite === 'none') {
    return false;
  }
  if (accept.includes('text/html') || accept.includes('application/xhtml+xml')) {
    return false;
  }

  let hasMatchingOrigin = false;
  if (originHeader && (rawHost || forwardedHost)) {
    try {
      const origHost = new URL(originHeader).host.toLowerCase();
      hasMatchingOrigin =
        (Boolean(rawHost) && origHost === rawHost) ||
        (Boolean(forwardedHost) && origHost === forwardedHost);
    } catch {
      hasMatchingOrigin = false;
    }
  }

  let hasMatchingReferer = false;
  if (referer && (rawHost || forwardedHost)) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      hasMatchingReferer =
        (Boolean(rawHost) && refHost === rawHost) ||
        (Boolean(forwardedHost) && refHost === forwardedHost);
    } catch {
      hasMatchingReferer = false;
    }
  }

  if (secSite === 'same-origin' || hasMatchingOrigin || hasMatchingReferer) {
    return true;
  }

  // Allow cross-origin fetch/XHR from approved frontend origins (e.g. collabextra.dpdns.org -> VITE_EDGE_PROXY_URL)
  if (isAllowedProxyOrigin(originHeader) || (referer && isAllowedProxyOrigin(referer))) {
    return true;
  }

  if (secSite === 'same-site') {
    return true;
  }

  if (secSite === 'cross-site') {
    return false;
  }

  // Signed stream endpoints already enforce HMAC + exp; allow same-origin privacy browsers/WebViews that strip Referer/Sec-Fetch-*
  if (allowSignedOpaqueClient && !secSite && !originHeader && !referer) {
    return true;
  }

  // iOS/macOS native <video> (AppleCoreMedia/AVPlayer) omits Sec-Fetch-* and Referer
  if (
    allowNativeMediaPlayer &&
    !secSite &&
    !referer &&
    (ua.includes('applecoremedia/') || secDest === 'video' || secDest === 'audio')
  ) {
    return true;
  }

  return false;
}

function cleanupExpiredServerSessions(): void {
  const now = Date.now();
  const activeMaxIdleMs = 24 * 60 * 60_000;
  for (const [sid, session] of serverStreamSessions.entries()) {
    const maxIdle = session.manifestReadCount > 0 ? activeMaxIdleMs : 10 * 60_000;
    if (now > session.exp && now - session.lastActivityAt > maxIdle) {
      session.childUrls.clear();
      serverStreamSessions.delete(sid);
    }
  }
}

function resolveUpstreamUri(rawUri: string, baseUrl: string): string {
  if (rawUri.startsWith('https://') || rawUri.startsWith('http://')) {
    return rawUri;
  }
  try {
    return new URL(rawUri, baseUrl).toString();
  } catch {
    return rawUri;
  }
}

function isHlsPlaylistUri(url: string): boolean {
  const clean = url.split('#')[0].split('?')[0].trim().toLowerCase();
  return clean.endsWith('.m3u8');
}

function mintServerChildPlaylistUrl(
  session: ServerStreamSession,
  realUrl: string,
  variantKey?: string
): string {
  for (const [existingChildId, child] of session.childUrls.entries()) {
    if ((variantKey && child.variantKey === variantKey) || child.realUrl === realUrl) {
      const nextExp = Date.now() + STREAM_SESSION_TTL_MS;
      child.realUrl = realUrl;
      child.exp = nextExp;
      if (variantKey) {
        child.variantKey = variantKey;
      }
      const resourceKey = `p/${existingChildId}.m3u8`;
      const sig = signServerStreamToken(session.sid, 'hls', resourceKey, nextExp);
      return `/api/s/hls/${session.sid}/${resourceKey}?exp=${nextExp}&sig=${sig}`;
    }
  }

  const childId = crypto.randomBytes(6).toString('hex');
  const nextExp = Date.now() + STREAM_SESSION_TTL_MS;
  session.childUrls.set(childId, { realUrl, exp: nextExp, variantKey });
  const resourceKey = `p/${childId}.m3u8`;
  const sig = signServerStreamToken(session.sid, 'hls', resourceKey, nextExp);
  return `/api/s/hls/${session.sid}/${resourceKey}?exp=${nextExp}&sig=${sig}`;
}

function rewriteServerHlsManifest(
  manifestText: string,
  basePlaylistUrl: string,
  session: ServerStreamSession,
  options?: { stripEndList?: boolean }
): string {
  const stripEndList = Boolean(options?.stripEndList);
  const lines = manifestText.split(/\r?\n/);
  const output: string[] = [];
  const usedVariantKeys = new Set<string>();
  const allocVariantKey = (rawKey: string) => {
    let key = rawKey;
    let n = 1;
    while (usedVariantKeys.has(key)) {
      n += 1;
      key = `${rawKey}#${n}`;
    }
    usedVariantKeys.add(key);
    return key;
  };

  let nextLineIsStreamVariant = false;
  let pendingVariantKey: string | undefined;
  let streamIdx = 0;
  let mediaIdx = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      output.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      if (stripEndList && trimmed === '#EXT-X-ENDLIST') {
        continue;
      }

      if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
        nextLineIsStreamVariant = true;
        pendingVariantKey = allocVariantKey(buildHlsStreamVariantKey(trimmed, streamIdx));
        streamIdx += 1;
      } else {
        nextLineIsStreamVariant = false;
        pendingVariantKey = undefined;
      }

      if (trimmed.includes('URI="')) {
        const isPlaylistTag =
          trimmed.startsWith('#EXT-X-MEDIA') ||
          trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF') ||
          trimmed.startsWith('#EXT-X-CONTENT-STEERING');

        const rewrittenTag = line.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
          const abs = resolveUpstreamUri(rawUri, basePlaylistUrl);
          if ((isPlaylistTag || isHlsPlaylistUri(abs)) && isAllowedUpstreamStreamUrl(abs)) {
            const mediaKey = trimmed.startsWith('#EXT-X-MEDIA')
              ? allocVariantKey(buildHlsMediaVariantKey(trimmed, mediaIdx++))
              : undefined;
            return `URI="${mintServerChildPlaylistUrl(session, abs, mediaKey)}"`;
          }
          return `URI="${abs}"`;
        });
        output.push(rewrittenTag);
      } else {
        output.push(line);
      }
      continue;
    }

    const absUrl = resolveUpstreamUri(trimmed, basePlaylistUrl);
    const shouldVirtualizePlaylist = nextLineIsStreamVariant || isHlsPlaylistUri(absUrl);
    const variantKey =
      pendingVariantKey ??
      (shouldVirtualizePlaylist ? allocVariantKey(`v:${streamIdx++}`) : undefined);
    nextLineIsStreamVariant = false;
    pendingVariantKey = undefined;

    if (shouldVirtualizePlaylist && isAllowedUpstreamStreamUrl(absUrl)) {
      output.push(mintServerChildPlaylistUrl(session, absUrl, variantKey));
    } else {
      output.push(absUrl);
    }
  }

  return output.join('\n');
}

function injectServerMpdBaseUrlIfNeeded(xml: string, manifestUrl: string): string {
  if (/<BaseURL[\s>]/i.test(xml)) {
    return xml;
  }
  try {
    const parsed = new URL(manifestUrl);
    const baseDir = `${parsed.origin}${parsed.pathname.replace(/[^/]+$/, '')}`;
    return xml.replace(/(<MPD\b[^>]*>)/i, `$1\n  <BaseURL>${baseDir}</BaseURL>`);
  } catch {
    return xml;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.use('/api', (req: Request, res: Response, next) => {
    const reqOrigin = String(req.headers.origin || '');
    if (reqOrigin && isAllowedProxyOrigin(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Expose-Headers', 'X-Stream-Reauth');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use('/api/video-views', express.json({ limit: '16kb' }));
  app.use('/api/stream-session', express.json({ limit: '16kb' }));
  app.use('/api/share-links', express.json({ limit: '1mb' }));
  app.use('/api/live-thumbnails', express.json({ limit: '1mb' }));

  attachLiveHub(app, httpServer, PORT);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({ ok: true, liveWs: true });
  });

  app.get('/api/live-thumbnails', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    const thumbnails: Record<string, { url: string; updatedAt: number }> = {};
    for (const [streamId, entry] of serverLiveThumbnails.entries()) {
      if (isValidLiveCatalogStreamId(streamId)) {
        thumbnails[streamId] = {
          url: `/api/live-thumbnails/${encodeURIComponent(streamId)}.jpg?v=${entry.updatedAt}`,
          updatedAt: entry.updatedAt,
        };
      }
    }
    res.json({ thumbnails });
  });

  app.post('/api/live-thumbnails/:streamId', (req: Request, res: Response) => {
    const streamId = String(req.params.streamId || '').trim();
    if (!isValidLiveCatalogStreamId(streamId)) {
      res.status(404).json({ error: 'Unknown live stream' });
      return;
    }
    const decoded = decodeAndValidateLiveThumbnailDataUrl(req.body?.thumbnailDataUrl);
    if (!decoded) {
      res.status(400).json({ error: 'Invalid thumbnail image payload' });
      return;
    }
    const saved = saveChannelLiveThumbnail(streamId, decoded);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      streamId,
      url: saved.channelUrl,
      updatedAt: saved.entry.updatedAt,
    });
  });

  app.get('/api/live-thumbnails/s/:snapFile', (req: Request, res: Response) => {
    const rawParam = String(req.params.snapFile || '').trim();
    const snapId = rawParam.replace(/\.(?:jpg|jpeg|png|webp)$/i, '');
    if (!/^[a-f0-9]{12,32}$/.test(snapId)) {
      res.status(404).end();
      return;
    }
    const entry = serverShareSnapshots.get(snapId);
    if (!entry) {
      res.status(404).end();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(entry.data);
  });

  app.get('/api/live-thumbnails/:streamFile', (req: Request, res: Response) => {
    const rawParam = String(req.params.streamFile || '').trim();
    const streamId = rawParam.replace(/\.(?:jpg|jpeg|png|webp)$/i, '');
    if (!isValidLiveCatalogStreamId(streamId)) {
      res.status(404).end();
      return;
    }
    const entry = serverLiveThumbnails.get(streamId);
    if (!entry) {
      res.status(404).end();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.status(200).send(entry.data);
  });

  app.post('/api/share-links', async (req: Request, res: Response) => {
    const videoId = typeof req.body?.videoId === 'string' ? req.body.videoId.trim() : '';
    const timestampSeconds =
      typeof req.body?.timestampSeconds === 'number' ? req.body.timestampSeconds : undefined;
    const thumbnailDataUrl = req.body?.thumbnailDataUrl;

    const mintedResult = await mintAuthenticatedShareToken(
      videoId,
      timestampSeconds,
      thumbnailDataUrl
    );
    if (!mintedResult) {
      res.status(400).json({ error: 'Unknown videoId' });
      return;
    }

    const { record: minted, thumbnailUrl, channelThumbnailUrl } = mintedResult;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      s: minted.s,
      auth: minted.auth,
      videoId: minted.videoId,
      pageType: minted.pageType,
      timestampSeconds: minted.timestampSeconds,
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(channelThumbnailUrl ? { channelThumbnailUrl } : {}),
    });
  });

  app.get('/api/share-links/resolve', (req: Request, res: Response) => {
    const s = typeof req.query.s === 'string' ? req.query.s.trim() : '';
    const auth = typeof req.query.auth === 'string' ? req.query.auth.trim() : '';

    const resolved = verifyAndResolveShareToken(s, auth);
    res.setHeader('Cache-Control', 'no-store');
    if (!resolved) {
      res.status(403).json({ ok: false, error: 'Invalid or tampered share link' });
      return;
    }

    let thumbnailUrl: string | undefined;
    let hasSnapshot = false;
    if (resolved.pageType === 'live') {
      const snap = resolved.thumbnailId
        ? serverShareSnapshots.get(resolved.thumbnailId)
        : undefined;
      if (snap && snap.streamId === resolved.videoId && resolved.thumbnailId) {
        thumbnailUrl = `/api/live-thumbnails/s/${resolved.thumbnailId}.jpg`;
        hasSnapshot = true;
      } else if (!resolved.thumbnailId) {
        const channelThumb = serverLiveThumbnails.get(resolved.videoId);
        if (channelThumb) {
          thumbnailUrl = `/api/live-thumbnails/${encodeURIComponent(resolved.videoId)}.jpg?v=${channelThumb.updatedAt}`;
        }
      }
    }

    res.json({
      ok: true,
      videoId: resolved.videoId,
      pageType: resolved.pageType,
      timestampSeconds: resolved.timestampSeconds,
      stored: resolved.stored,
      hasSnapshot,
      ...(resolved.thumbnailId ? { thumbnailId: resolved.thumbnailId } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
    });
  });

  app.get('/api/video-views', (req: Request, res: Response) => {
    const rawIds = String(req.query.ids || '');
    const ids = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const counts: Record<string, number> = {};
    for (const id of ids) {
      counts[id] = serverVideoViews[id] ?? 0;
    }
    res.json({ counts });
  });

  app.post('/api/video-views', (req: Request, res: Response) => {
    const videoId = typeof req.body?.videoId === 'string' ? req.body.videoId.trim() : '';
    if (!videoId || videoId.length > 100) {
      res.status(400).json({ error: 'Invalid videoId' });
      return;
    }
    const next = (serverVideoViews[videoId] ?? 0) + 1;
    serverVideoViews[videoId] = next;
    saveServerVideoViews(serverVideoViews);
    res.json({ videoId, views: next });
  });

  app.post('/api/stream-session', async (req: Request, res: Response) => {
    if (!assertInternalPlayerRequest(req)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    cleanupExpiredServerSessions();

    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const requestedKind = req.body?.kind === 'dash' ? 'dash' : 'hls';
    const isLive = Boolean(req.body?.isLive);
    const resync = Boolean(req.body?.resync);

    if (!isAllowedUpstreamStreamUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid stream URL' });
      return;
    }

    const edgeMatch = rawUrl.match(/^\/api\/edge-fetch\/(1|2|3)\/manifest\.mpd(?:\?.*)?$/);
    const hlsSourceMatch = rawUrl.match(/^\/api\/edge-fetch\/(hls2)\/master\.m3u8(?:\?.*)?$/);
    const camId = edgeMatch ? (edgeMatch[1] as '1' | '2' | '3') : undefined;
    const hlsSourceKey = hlsSourceMatch ? hlsSourceMatch[1] : undefined;
    if (camId && resync) {
      LIVE_SPECS[camId].needsResync = true;
      LIVE_SPECS[camId].verifiedAtMs = 0;
    }

    const sid = camId
      ? `c${camId}_${crypto.randomBytes(7).toString('hex')}`
      : hlsSourceKey
        ? `${hlsSourceKey}_${crypto.randomBytes(7).toString('hex')}`
        : crypto.randomBytes(8).toString('hex');
    const now = Date.now();
    const exp = now + STREAM_SESSION_TTL_MS;
    const rootFile = requestedKind === 'dash' ? 'manifest.mpd' : 'master.m3u8';
    const sig = signServerStreamToken(sid, requestedKind, rootFile, exp);

    serverStreamSessions.set(sid, {
      sid,
      kind: requestedKind,
      originalUrl: rawUrl,
      camId,
      hlsSourceKey,
      isLive: isLive || requestedKind === 'dash',
      exp,
      manifestReadCount: 0,
      lastActivityAt: now,
      childUrls: new Map(),
    });

    let directMasterManifest: string | undefined;
    let isEventPlayback = false;
    if (hlsSourceKey) {
      const hlsResolved = await resolveDynamicHlsSource(hlsSourceKey, resync);
      if (!hlsResolved.ok && hlsResolved.status === 404) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(404).json({ error: 'Stream is currently offline' });
        return;
      }
      if (hlsResolved.ok && hlsResolved.isEventPlayback && hlsResolved.masterText) {
        isEventPlayback = true;
        directMasterManifest = hlsResolved.masterText
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return trimmed.includes('URI="')
                ? line.replace(/URI="([^"]+)"/g, (_m, u: string) => `URI="${resolveUpstreamUri(u, hlsResolved.masterUrl)}"`)
                : line;
            }
            return resolveUpstreamUri(trimmed, hlsResolved.masterUrl);
          })
          .join('\n');
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      sid,
      expiresAt: exp,
      manifestUrl: `/api/s/${requestedKind}/${sid}/${rootFile}?exp=${exp}&sig=${sig}`,
      ...(directMasterManifest ? { directMasterManifest, isEventPlayback } : {}),
    });
  });

  app.get('/api/s/dash/:sid/:file', async (req: Request, res: Response) => {
    if (!assertInternalPlayerRequest(req, true, true)) {
      res.status(403).json({ error: 'Direct link access is disabled' });
      return;
    }

    const sid = String(req.params.sid || '');
    const rawFile = String(req.params.file || '');
    let session = serverStreamSessions.get(sid);
    const now = Date.now();

    if ((!session || session.kind !== 'dash') && ALLOWED_DASH_FILE_RE.test(rawFile)) {
      const camMatch = sid.match(/^c([123])_[0-9a-f]{10,20}$/);
      if (camMatch) {
        const recoveredCamId = camMatch[1] as '1' | '2' | '3';
        let canRehydrate = rawFile !== 'manifest.mpd';
        if (rawFile === 'manifest.mpd') {
          const exp = Number(req.query.exp || '0');
          const sig = String(req.query.sig || '');
          const expectedSig = signServerStreamToken(sid, 'dash', 'manifest.mpd', exp);
          canRehydrate = constantTimeTokenEqual(sig, expectedSig) && now <= exp;
        }
        if (canRehydrate) {
          session = {
            sid,
            kind: 'dash',
            originalUrl: `/api/edge-fetch/${recoveredCamId}/manifest.mpd`,
            camId: recoveredCamId,
            isLive: true,
            exp: now + STREAM_SESSION_TTL_MS,
            manifestReadCount: rawFile === 'manifest.mpd' ? 0 : 1,
            lastActivityAt: now,
            childUrls: new Map(),
          };
          serverStreamSessions.set(sid, session);
          if (rawFile !== 'manifest.mpd' && !LIVE_SPECS[recoveredCamId].verifiedAtMs) {
            await ensureEdgePeriodSynced(recoveredCamId);
          }
        }
      }
    }

    if (!session || session.kind !== 'dash') {
      res.setHeader('X-Stream-Reauth', '1');
      res.status(403).json({ error: 'Stream session expired or invalid' });
      return;
    }

    if (rawFile === 'manifest.mpd') {
      const exp = Number(req.query.exp || '0');
      const sig = String(req.query.sig || '');
      const expectedSig = signServerStreamToken(sid, 'dash', 'manifest.mpd', exp);
      if (!constantTimeTokenEqual(sig, expectedSig)) {
        res.status(403).json({ error: 'Invalid stream signature' });
        return;
      }

      const isActiveLiveRefresh = session.manifestReadCount > 0 && session.isLive;
      if (!isActiveLiveRefresh && now > exp) {
        res.setHeader('X-Stream-Reauth', '1');
        res.status(403).json({ error: 'Manifest link expired' });
        return;
      }

      session.manifestReadCount += 1;
      session.lastActivityAt = now;
      session.exp = now + STREAM_SESSION_TTL_MS;

      try {
        if (session.camId) {
          const forceResync = String(req.query.resync || '') === '1';
          const spec = await ensureEdgePeriodSynced(session.camId, forceResync);
          if (spec.lastUpstreamStatus === 401 || spec.lastUpstreamStatus === 403) {
            res.status(spec.lastUpstreamStatus).json({ error: 'Stream token expired or unauthorized' });
            return;
          }
          const xml = buildDecryptedLiveMpdXml(spec);
          res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.status(200).send(xml);
          return;
        }

        const upstreamRes = await fetch(session.originalUrl, {
          method: 'GET',
          headers: { 'User-Agent': DEFAULT_EDGE_UA },
          signal: AbortSignal.timeout(10000),
        });
        if (!upstreamRes.ok) {
          res.status(upstreamRes.status || 502).end();
          return;
        }
        const rawXml = await upstreamRes.text();
        const rewrittenXml = injectServerMpdBaseUrlIfNeeded(
          rawXml,
          upstreamRes.url || session.originalUrl
        );
        res.setHeader(
          'Content-Type',
          upstreamRes.headers.get('content-type') || 'application/dash+xml; charset=utf-8'
        );
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.status(200).send(rewrittenXml);
      } catch {
        res.status(502).json({ error: 'Stream upstream error' });
      }
      return;
    }

    const maxSegmentIdle =
      session.manifestReadCount > 0 ? 24 * 60 * 60_000 : Math.max(STREAM_SESSION_TTL_MS * 4, 180_000);
    if (now - session.lastActivityAt > maxSegmentIdle && now > session.exp) {
      res.status(403).json({ error: 'Stream session expired' });
      return;
    }
    session.lastActivityAt = now;
    session.exp = now + STREAM_SESSION_TTL_MS;

    if (session.camId) {
      if (!ALLOWED_DASH_FILE_RE.test(rawFile)) {
        res.status(400).json({ error: 'Invalid stream asset path' });
        return;
      }
      try {
        const spec = LIVE_SPECS[session.camId];
        const result = await fetchAndDecryptSegment(spec, rawFile);
        if (result.status !== 200 || !result.data) {
          res.status(result.status || 502).end();
          return;
        }
        const isInit = rawFile.endsWith('_init.mp4');
        res.setHeader('Content-Type', result.contentType || 'video/mp4');
        res.setHeader(
          'Cache-Control',
          isInit ? 'no-cache, must-revalidate' : 'public, max-age=300'
        );
        res.status(200).send(result.data);
      } catch {
        res.status(502).json({ error: 'Stream upstream error' });
      }
      return;
    }

    res.status(404).end();
  });

  app.get('/api/s/hls/:sid/master.m3u8', async (req: Request, res: Response) => {
    if (!assertInternalPlayerRequest(req, true, true)) {
      res.status(403).json({ error: 'Direct link access is disabled' });
      return;
    }

    const sid = String(req.params.sid || '');
    const exp = Number(req.query.exp || '0');
    const sig = String(req.query.sig || '');
    const expectedSig = signServerStreamToken(sid, 'hls', 'master.m3u8', exp);
    if (!constantTimeTokenEqual(sig, expectedSig)) {
      res.status(403).json({ error: 'Invalid stream signature' });
      return;
    }

    const now = Date.now();
    let session = serverStreamSessions.get(sid);
    if ((!session || session.kind !== 'hls') && now <= exp) {
      const hlsMatch = sid.match(/^(hls2)_[0-9a-f]{10,20}$/);
      if (hlsMatch) {
        const hlsSourceKey = hlsMatch[1];
        session = {
          sid,
          kind: 'hls',
          originalUrl: `/api/edge-fetch/${hlsSourceKey}/master.m3u8`,
          hlsSourceKey,
          isLive: true,
          exp: now + STREAM_SESSION_TTL_MS,
          manifestReadCount: 0,
          lastActivityAt: now,
          childUrls: new Map(),
        };
        serverStreamSessions.set(sid, session);
      }
    }

    if (!session || session.kind !== 'hls') {
      res.setHeader('X-Stream-Reauth', '1');
      res.status(403).json({ error: 'Stream session expired or invalid' });
      return;
    }

    const isActiveLiveRefresh = session.manifestReadCount > 0 && session.isLive;
    if (!isActiveLiveRefresh && now > exp) {
      res.setHeader('X-Stream-Reauth', '1');
      res.status(403).json({ error: 'Playlist link expired' });
      return;
    }

    session.manifestReadCount += 1;
    session.lastActivityAt = now;
    session.exp = now + STREAM_SESSION_TTL_MS;

    try {
      if (session.hlsSourceKey) {
        const forceRefresh = req.query.refresh === '1';
        const resolved = await resolveDynamicHlsSource(session.hlsSourceKey, forceRefresh);
        if (!resolved.ok) {
          res.setHeader('Cache-Control', 'no-store');
          res.status(resolved.status || 404).end();
          return;
        }
        const rewritten = rewriteServerHlsManifest(
          resolved.masterText,
          resolved.masterUrl,
          session
        );
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.status(200).send(rewritten);
        return;
      }

      const upstreamRes = await fetch(session.originalUrl, {
        method: 'GET',
        headers: { 'User-Agent': DEFAULT_EDGE_UA },
        signal: AbortSignal.timeout(10000),
      });
      if (!upstreamRes.ok) {
        res.status(upstreamRes.status || 502).end();
        return;
      }
      const rawText = await upstreamRes.text();
      const rewritten = rewriteServerHlsManifest(
        rawText,
        upstreamRes.url || session.originalUrl,
        session
      );
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.status(200).send(rewritten);
    } catch {
      res.status(502).json({ error: 'Upstream playlist error' });
    }
  });

  app.get('/api/s/hls/:sid/p/:childFile', async (req: Request, res: Response) => {
    if (!assertInternalPlayerRequest(req, true, true)) {
      res.status(403).json({ error: 'Direct link access is disabled' });
      return;
    }

    const sid = String(req.params.sid || '');
    const childFile = String(req.params.childFile || '');
    const match = childFile.match(/^([a-f0-9]+)\.m3u8$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid playlist path' });
      return;
    }

    const childId = match[1];
    const session = serverStreamSessions.get(sid);
    if (!session || session.kind !== 'hls') {
      res.setHeader('X-Stream-Reauth', '1');
      res.status(403).json({ error: 'Stream session expired or invalid' });
      return;
    }

    const exp = Number(req.query.exp || '0');
    const sig = String(req.query.sig || '');
    const resourceKey = `p/${childId}.m3u8`;
    const expectedSig = signServerStreamToken(sid, 'hls', resourceKey, exp);
    if (!constantTimeTokenEqual(sig, expectedSig)) {
      res.status(403).json({ error: 'Invalid playlist signature' });
      return;
    }

    const child = session.childUrls.get(childId);
    if (!child) {
      res.setHeader('X-Stream-Reauth', '1');
      res.status(403).json({ error: 'Playlist reference revoked' });
      return;
    }

    const now = Date.now();
    if (session.manifestReadCount === 0 && now > exp && now > session.exp) {
      res.setHeader('X-Stream-Reauth', '1');
      res.status(403).json({ error: 'Playlist link expired' });
      return;
    }

    session.lastActivityAt = now;
    session.exp = now + STREAM_SESSION_TTL_MS;

    try {
      let targetUrl = child.realUrl;
      const isDynamic = Boolean(session.hlsSourceKey);

      if (session.hlsSourceKey && child.variantKey) {
        const resolved = await resolveDynamicHlsSource(session.hlsSourceKey, false);
        if (resolved.ok) {
          const freshUrl = resolved.variantsByKey.get(child.variantKey);
          if (freshUrl && freshUrl.includes('stream.kick.com') === child.realUrl.includes('stream.kick.com')) {
            targetUrl = freshUrl;
            child.realUrl = freshUrl;
          }
        }
      }

      const isEventUrl = targetUrl.includes('stream.kick.com');
      const kickOrigin = isEventUrl ? 'https://kick.com' : 'https://player.kick.com';
      const fetchHeaders: Record<string, string> = isDynamic
        ? {
            'User-Agent': DEFAULT_EDGE_UA,
            Origin: kickOrigin,
            Referer: `${kickOrigin}/`,
          }
        : { 'User-Agent': DEFAULT_EDGE_UA };

      let upstreamRes = await fetch(targetUrl, {
        method: 'GET',
        headers: fetchHeaders,
        signal: AbortSignal.timeout(10000),
      });

      // If Kick / IVS child playlist rotated or expired, force-refresh from Kick API immediately and retry once
      if (
        isDynamic &&
        session.hlsSourceKey &&
        child.variantKey &&
        (upstreamRes.status === 401 || upstreamRes.status === 403 || upstreamRes.status === 410)
      ) {
        const refreshed = await resolveDynamicHlsSource(session.hlsSourceKey, true);
        if (refreshed.ok) {
          const refreshedUrl = refreshed.variantsByKey.get(child.variantKey);
          if (
            refreshedUrl &&
            refreshedUrl.includes('stream.kick.com') === child.realUrl.includes('stream.kick.com')
          ) {
            targetUrl = refreshedUrl;
            child.realUrl = refreshedUrl;
            upstreamRes = await fetch(targetUrl, {
              method: 'GET',
              headers: fetchHeaders,
              signal: AbortSignal.timeout(10000),
            });
          }
        }
      }

      if (!upstreamRes.ok) {
        res.setHeader('Cache-Control', 'no-store');
        if (upstreamRes.status === 401 || upstreamRes.status === 403 || upstreamRes.status === 410) {
          res.setHeader('X-Stream-Reauth', '1');
        }
        res.status(upstreamRes.status || 502).end();
        return;
      }
      const rawText = await upstreamRes.text();
      const stripEndList =
        isEventUrl &&
        session.isLive &&
        Boolean(session.hlsSourceKey) &&
        (await isKickChannelStillLive(session.hlsSourceKey!));
      const rewritten = rewriteServerHlsManifest(
        rawText,
        upstreamRes.url || targetUrl,
        session,
        { stripEndList }
      );
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.status(200).send(rewritten);
    } catch {
      res.status(502).json({ error: 'Upstream playlist error' });
    }
  });

  app.get('/api/edge-fetch/:camId/:file', async (req: Request, res: Response) => {
    if (!assertInternalPlayerRequest(req)) {
      res.status(403).json({ error: 'Direct link access is disabled' });
      return;
    }

    const rawCamId = String(req.params.camId || '');
    const rawFile = String(req.params.file || '');
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (rawCamId !== '1' && rawCamId !== '2' && rawCamId !== '3') {
      res.status(404).json({ error: 'Unknown camera feed' });
      return;
    }

    if (!ALLOWED_DASH_FILE_RE.test(rawFile)) {
      res.status(400).json({ error: 'Invalid stream asset path' });
      return;
    }

    try {
      if (rawFile === 'manifest.mpd') {
        const forceResync = String(req.query.resync || '') === '1';
        const spec = await ensureEdgePeriodSynced(rawCamId, forceResync);
        if (spec.lastUpstreamStatus === 401 || spec.lastUpstreamStatus === 403) {
          res.status(spec.lastUpstreamStatus).json({ error: 'Stream token expired or unauthorized' });
          return;
        }
        const xml = buildDecryptedLiveMpdXml(spec);
        res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.status(200).send(xml);
        return;
      }

      const spec = LIVE_SPECS[rawCamId];
      const result = await fetchAndDecryptSegment(spec, rawFile);
      if (result.status !== 200 || !result.data) {
        res.status(result.status || 502).end();
        return;
      }

      const isInit = rawFile.endsWith('_init.mp4');
      res.setHeader('Content-Type', result.contentType || 'video/mp4');
      res.setHeader(
        'Cache-Control',
        isInit ? 'no-cache, must-revalidate' : 'public, max-age=300'
      );
      res.status(200).send(result.data);
    } catch {
      res.status(502).json({ error: 'Stream upstream error' });
    }
  });

  // Never serve sensitive legacy attachment paths or Cloudflare Pages worker bundle
  app.use('/_worker.js', (_req: Request, res: Response) => {
    res.status(404).end();
  });

  app.use('/assets/aistudio', (req: Request, res: Response, next) => {
    if (req.path === '/playerjs_898f977b.js') {
      next();
      return;
    }
    res.status(404).end();
  });

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (fs.existsSync(distIndex) && process.env.npm_lifecycle_event !== 'dev');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.ENABLE_HMR === 'true' ? { server: httpServer } : false,
        ws: { server: httpServer },
      },
      appType: 'custom',
    });

    app.get(['/', '/index.html'], async (req: Request, res: Response, next) => {
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const template = fs.readFileSync(indexPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const html = injectSocialMetaTags(transformed, req);
        res
          .status(200)
          .set({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0',
          })
          .end(html);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);

    app.use(async (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const template = fs.readFileSync(indexPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const html = injectSocialMetaTags(transformed, req);
        res
          .status(200)
          .set({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0',
          })
          .end(html);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const cachedProdHtml = fs.existsSync(distIndex) ? fs.readFileSync(distIndex, 'utf-8') : null;

    app.get(['/', '/index.html'], (req: Request, res: Response) => {
      const template = cachedProdHtml ?? fs.readFileSync(distIndex, 'utf-8');
      const html = injectSocialMetaTags(template, req);
      res
        .status(200)
        .set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, max-age=0',
        })
        .end(html);
    });

    app.use(express.static(distDir, { index: false }));
    app.use((req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const template = cachedProdHtml ?? fs.readFileSync(distIndex, 'utf-8');
      const html = injectSocialMetaTags(template, req);
      res
        .status(200)
        .set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, max-age=0',
        })
        .end(html);
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`CollabEXTRA server listening on http://${HOST}:${PORT}`);
    setTimeout(() => {
      void ensureEdgePeriodSynced('1').catch(() => {});
      void ensureEdgePeriodSynced('2').catch(() => {});
    }, 400);
  });
}

void startServer();
