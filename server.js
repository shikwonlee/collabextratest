// server.ts
import "dotenv/config";
import { execFile } from "node:child_process";
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express2 from "express";

// src/data/mediaCatalog.ts
var INITIAL_VIDEOS = [
  {
    id: "ep1",
    title: "Episode 1 \xB7 23rd Nov 2026 \xB7 5h 20m 9s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "5h 20m 9s",
    durationSeconds: 19209,
    resolution: "1080p",
    publishedAt: "23rd Nov 2026",
    description: "PBB EXTRA Episode 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/PtOAzJ38rR1CqVSbDfq7q33fBGGWhRPzfpFx00T6ldJg/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/PtOAzJ38rR1CqVSbDfq7q33fBGGWhRPzfpFx00T6ldJg.m3u8",
    sequenceFrames: [
      "https://image.mux.com/PtOAzJ38rR1CqVSbDfq7q33fBGGWhRPzfpFx00T6ldJg/thumbnail.jpg"
    ]
  },
  {
    id: "ep2",
    title: "Episode 2 \xB7 24th Nov 2026 \xB7 5h 2m 39s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "5h 2m 39s",
    durationSeconds: 18159,
    resolution: "1080p",
    publishedAt: "24th Nov 2026",
    description: "PBB EXTRA Episode 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/400kASnAgh4zfcbbcfliXzhoYzSwGnOuKxFqbUOUkXJg/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/400kASnAgh4zfcbbcfliXzhoYzSwGnOuKxFqbUOUkXJg.m3u8",
    sequenceFrames: [
      "https://image.mux.com/400kASnAgh4zfcbbcfliXzhoYzSwGnOuKxFqbUOUkXJg/thumbnail.jpg"
    ]
  },
  {
    id: "ep3",
    title: "Episode 3 \xB7 25th Nov 2026 \xB7 5h 12m 8s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "5h 12m 8s",
    durationSeconds: 18728,
    resolution: "1080p",
    publishedAt: "25th Nov 2026",
    description: "PBB EXTRA Episode 3 VOD replay.",
    thumbnailSrc: "https://image.mux.com/00d0189hgVjxuH6t6yWW8Aonn4GSTABtrw1nyOC5602LAU/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/00d0189hgVjxuH6t6yWW8Aonn4GSTABtrw1nyOC5602LAU.m3u8",
    sequenceFrames: [
      "https://image.mux.com/00d0189hgVjxuH6t6yWW8Aonn4GSTABtrw1nyOC5602LAU/thumbnail.jpg"
    ]
  },
  {
    id: "ep4",
    title: "Episode 4 Part 1 \xB7 26th Nov 2026 \xB7 3h 10m 27s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "3h 10m 27s",
    durationSeconds: 11427,
    resolution: "1080p",
    publishedAt: "26th Nov 2026",
    description: "PBB EXTRA Episode 4 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/btnwG02hA31XFGW2DVwkKmfwpU01HfMmd02dMQJpiYaeZ00/thumbnail.jpg?time=6584",
    videoUrl: "https://stream.mux.com/btnwG02hA31XFGW2DVwkKmfwpU01HfMmd02dMQJpiYaeZ00.m3u8",
    skipSegment: {
      startSeconds: 0,
      endSeconds: 20 * 60 + 5,
      label: "Skip"
    },
    sequenceFrames: [
      "https://image.mux.com/btnwG02hA31XFGW2DVwkKmfwpU01HfMmd02dMQJpiYaeZ00/thumbnail.jpg?time=6584"
    ]
  },
  {
    id: "ep5",
    title: "Episode 4 Part 2 \xB7 26th Nov 2026 \xB7 3h 22m 24s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "3h 22m 24s",
    durationSeconds: 12144,
    resolution: "1080p",
    publishedAt: "26th Nov 2026",
    description: "PBB EXTRA Episode 4 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/MpYEv2ic01W9CrMnGTGnbsNCcvgOGxLDzv2TSmqljcmw/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/MpYEv2ic01W9CrMnGTGnbsNCcvgOGxLDzv2TSmqljcmw.m3u8",
    sequenceFrames: [
      "https://image.mux.com/MpYEv2ic01W9CrMnGTGnbsNCcvgOGxLDzv2TSmqljcmw/thumbnail.jpg"
    ]
  },
  {
    id: "ep6",
    title: "Episode 5 Part 1 \xB7 27th Nov 2026 \xB7 3h 56m 42s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "3h 56m 42s",
    durationSeconds: 14202,
    resolution: "1080p",
    publishedAt: "27th Nov 2026",
    description: "PBB EXTRA Episode 5 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/TF4gpmAIRFx9qjCkKG5AZAi5wuGCRIsobyFhGy1NAKE/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/TF4gpmAIRFx9qjCkKG5AZAi5wuGCRIsobyFhGy1NAKE.m3u8",
    sequenceFrames: [
      "https://image.mux.com/TF4gpmAIRFx9qjCkKG5AZAi5wuGCRIsobyFhGy1NAKE/thumbnail.jpg"
    ]
  },
  {
    id: "ep7",
    title: "Episode 5 Part 2 \xB7 27th Nov 2026 \xB7 2h 46m 23s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "2h 46m 23s",
    durationSeconds: 9983,
    resolution: "1080p",
    publishedAt: "27th Nov 2026",
    description: "PBB EXTRA Episode 5 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/pDgqDSsb66k6TezMcN01nq3fbSEXyXHG5so7yUkNrNMU/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/pDgqDSsb66k6TezMcN01nq3fbSEXyXHG5so7yUkNrNMU.m3u8",
    sequenceFrames: [
      "https://image.mux.com/pDgqDSsb66k6TezMcN01nq3fbSEXyXHG5so7yUkNrNMU/thumbnail.jpg"
    ]
  },
  {
    id: "ep8",
    title: "Episode 6 Part 1 \xB7 28th Nov 2026 \xB7 3h 56m 36s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "3h 56m 36s",
    durationSeconds: 14196,
    resolution: "1080p",
    publishedAt: "28th Nov 2026",
    description: "PBB EXTRA Episode 6 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/51s9v5WwaZQeVabiQbLJX7oiKJOoB4gljYG11p94sRw/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/51s9v5WwaZQeVabiQbLJX7oiKJOoB4gljYG11p94sRw.m3u8",
    sequenceFrames: [
      "https://image.mux.com/51s9v5WwaZQeVabiQbLJX7oiKJOoB4gljYG11p94sRw/thumbnail.jpg"
    ]
  },
  {
    id: "ep9",
    title: "Episode 6 Part 2 \xB7 28th Nov 2026 \xB7 2h 53m 11s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "2h 53m 11s",
    durationSeconds: 10391,
    resolution: "1080p",
    publishedAt: "28th Nov 2026",
    description: "PBB EXTRA Episode 6 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/reX6FQ26M9dGeG7uehb8VjC9nptEyFJ01DkEKRi1PN01c/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/reX6FQ26M9dGeG7uehb8VjC9nptEyFJ01DkEKRi1PN01c.m3u8",
    sequenceFrames: [
      "https://image.mux.com/reX6FQ26M9dGeG7uehb8VjC9nptEyFJ01DkEKRi1PN01c/thumbnail.jpg"
    ]
  },
  {
    id: "ep10",
    title: "Episode 7 Part 1 \xB7 29th Nov 2026 \xB7 2h 58m 39s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "2h 58m 39s",
    durationSeconds: 10719,
    resolution: "1080p",
    publishedAt: "29th Nov 2026",
    description: "PBB EXTRA Episode 7 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/rqH5iIUw4cGsL4j01RXSjsAKEJWIxdbc7euxcR01RIWyg/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/rqH5iIUw4cGsL4j01RXSjsAKEJWIxdbc7euxcR01RIWyg.m3u8",
    sequenceFrames: [
      "https://image.mux.com/rqH5iIUw4cGsL4j01RXSjsAKEJWIxdbc7euxcR01RIWyg/thumbnail.jpg"
    ]
  },
  {
    id: "ep11",
    title: "Episode 7 Part 2 \xB7 29th Nov 2026 \xB7 3h 49m 36s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "3h 49m 36s",
    durationSeconds: 13776,
    resolution: "1080p",
    publishedAt: "29th Nov 2026",
    description: "PBB EXTRA Episode 7 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/U9VqxQb5NdJb9qUurxxsQ5zvkhNQTVK5Fiy6mqDnWsg/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/U9VqxQb5NdJb9qUurxxsQ5zvkhNQTVK5Fiy6mqDnWsg.m3u8",
    sequenceFrames: [
      "https://image.mux.com/U9VqxQb5NdJb9qUurxxsQ5zvkhNQTVK5Fiy6mqDnWsg/thumbnail.jpg"
    ]
  },
  {
    id: "ep12",
    title: "Episode 8 Part 1 \xB7 30th Nov 2026 \xB7 4h 0m 34s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "4h 0m 34s",
    durationSeconds: 14434,
    resolution: "1080p",
    publishedAt: "30th Nov 2026",
    description: "PBB EXTRA Episode 8 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/yGz029EJaLeNg61EmBn01pouwy5n1EESDu701xFiup1Two/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/yGz029EJaLeNg61EmBn01pouwy5n1EESDu701xFiup1Two.m3u8",
    sequenceFrames: [
      "https://image.mux.com/yGz029EJaLeNg61EmBn01pouwy5n1EESDu701xFiup1Two/thumbnail.jpg"
    ]
  },
  {
    id: "ep13",
    title: "Episode 8 Part 2 \xB7 30th Nov 2026 \xB7 2h 57m 11s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "2h 57m 11s",
    durationSeconds: 10631,
    resolution: "1080p",
    publishedAt: "30th Nov 2026",
    description: "PBB EXTRA Episode 8 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/TAN2Qf8i00Nc5BbZ4mW5mZ1XEMNpC1AmVfSgrQCbhvfk/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/TAN2Qf8i00Nc5BbZ4mW5mZ1XEMNpC1AmVfSgrQCbhvfk.m3u8",
    sequenceFrames: [
      "https://image.mux.com/TAN2Qf8i00Nc5BbZ4mW5mZ1XEMNpC1AmVfSgrQCbhvfk/thumbnail.jpg"
    ]
  },
  {
    id: "ep14",
    title: "Episode 9 Part 1 \xB7 1st Dec 2026 \xB7 5h 21m 2s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "5h 21m 2s",
    durationSeconds: 19262,
    resolution: "1080p",
    publishedAt: "1st Dec 2026",
    description: "PBB EXTRA Episode 9 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/00jV34RHC2A23VR5ZsKaxc2GQcq02IffBCNqmgNcDKeP8/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/00jV34RHC2A23VR5ZsKaxc2GQcq02IffBCNqmgNcDKeP8.m3u8",
    sequenceFrames: [
      "https://image.mux.com/00jV34RHC2A23VR5ZsKaxc2GQcq02IffBCNqmgNcDKeP8/thumbnail.jpg"
    ]
  },
  {
    id: "ep15",
    title: "Episode 9 Part 2 \xB7 1st Dec 2026 \xB7 4h 44m 25s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "4h 44m 25s",
    durationSeconds: 17065,
    resolution: "1080p",
    publishedAt: "1st Dec 2026",
    description: "PBB EXTRA Episode 9 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/MSwmbjf2A401ZnYDWCiSi02UzaKnsKwBGeGYP87nBvuiA/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/MSwmbjf2A401ZnYDWCiSi02UzaKnsKwBGeGYP87nBvuiA.m3u8",
    sequenceFrames: [
      "https://image.mux.com/MSwmbjf2A401ZnYDWCiSi02UzaKnsKwBGeGYP87nBvuiA/thumbnail.jpg"
    ]
  },
  {
    id: "ep16",
    title: "Episode 10 Part 1 \xB7 2nd Dec 2026 \xB7 4h 55m 32s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "4h 55m 32s",
    durationSeconds: 17732,
    resolution: "1080p",
    publishedAt: "2nd Dec 2026",
    description: "PBB EXTRA Episode 10 Part 1 VOD replay.",
    thumbnailSrc: "https://image.mux.com/IKAKOiwe9eSzeTsPUz7R5UDYCb3rCvbx7UUh01Yj7Iz00/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/IKAKOiwe9eSzeTsPUz7R5UDYCb3rCvbx7UUh01Yj7Iz00.m3u8",
    sequenceFrames: [
      "https://image.mux.com/IKAKOiwe9eSzeTsPUz7R5UDYCb3rCvbx7UUh01Yj7Iz00/thumbnail.jpg"
    ]
  },
  {
    id: "ep17",
    title: "Episode 10 Part 2 \xB7 2nd Dec 2026 \xB7 4h 17m 49s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "4h 17m 49s",
    durationSeconds: 15469,
    resolution: "1080p",
    publishedAt: "2nd Dec 2026",
    description: "PBB EXTRA Episode 10 Part 2 VOD replay.",
    thumbnailSrc: "https://image.mux.com/cSaIGlzX29901QOqOrbPNSfjiIAy7ZwSYZpswEO001bWY/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/cSaIGlzX29901QOqOrbPNSfjiIAy7ZwSYZpswEO001bWY.m3u8",
    sequenceFrames: [
      "https://image.mux.com/cSaIGlzX29901QOqOrbPNSfjiIAy7ZwSYZpswEO001bWY/thumbnail.jpg"
    ]
  },
  {
    id: "ep18",
    title: "Episode 10 Part 3 \xB7 2nd Dec 2026 \xB7 4h 22m 15s",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "4h 22m 15s",
    durationSeconds: 15735,
    resolution: "1080p",
    publishedAt: "2nd Dec 2026",
    description: "PBB EXTRA Episode 10 Part 3 VOD replay.",
    thumbnailSrc: "https://image.mux.com/vNfUsK949M4u9nttUi8rAfebj1Hi6G9qbXqpQPwsXwE/thumbnail.jpg",
    videoUrl: "https://stream.mux.com/vNfUsK949M4u9nttUi8rAfebj1Hi6G9qbXqpQPwsXwE.m3u8",
    sequenceFrames: [
      "https://image.mux.com/vNfUsK949M4u9nttUi8rAfebj1Hi6G9qbXqpQPwsXwE/thumbnail.jpg"
    ]
  }
];
var INITIAL_LIVE_STREAMS = [
  {
    id: "live-prime-time",
    title: "PRIME TIME",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "Live",
    durationSeconds: 0,
    resolution: "1080p",
    publishedAt: "Live",
    description: "PRIME TIME live stream.",
    thumbnailSrc: "",
    videoUrl: "/api/edge-fetch/2/manifest.mpd",
    streamType: "dash-shaka",
    isLive: true
  },
  {
    id: "live-pbb-extra",
    title: "PBB 3.0 EXTRA",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "Live",
    durationSeconds: 0,
    resolution: "1080p",
    publishedAt: "Live",
    description: "PBB 3.0 EXTRA live stream.",
    thumbnailSrc: "",
    videoUrl: "/api/edge-fetch/1/manifest.mpd",
    streamType: "dash-shaka",
    isLive: true
  },
  {
    id: "live-pbb-house-talk",
    title: "PBB HOUSE TALK",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "Live",
    durationSeconds: 0,
    resolution: "1080p",
    publishedAt: "Live",
    description: "PBB HOUSE TALK live stream.",
    thumbnailSrc: "",
    videoUrl: "/api/edge-fetch/3/manifest.mpd",
    streamType: "dash-shaka",
    isLive: true,
    isOffline: true
  },
  {
    id: "live-pbb-extra-2",
    title: "PBB EXTRA STREAM 2",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "Live",
    durationSeconds: 0,
    resolution: "1080p",
    publishedAt: "Live",
    description: "PBB EXTRA STREAM 2 live stream.",
    thumbnailSrc: "",
    videoUrl: "/api/edge-fetch/hls2/master.m3u8",
    streamType: "hls",
    isLive: true
  },
  {
    id: "live-pbb-extra-3",
    title: "PBB EXTRA STREAM 3",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "Live",
    durationSeconds: 0,
    resolution: "1080p",
    publishedAt: "Live",
    description: "PBB EXTRA STREAM 3 live stream.",
    thumbnailSrc: "",
    videoUrl: "https://183.giatvcdn.com/ssh101/ssh101/pbb3s2/playlist.m3u8",
    isLive: true
  },
  {
    id: "live-pbb-extra-4",
    title: "PBB EXTRA STREAM 4",
    creator: "CollabEXTRA",
    category: "Studio",
    durationLabel: "Live",
    durationSeconds: 0,
    resolution: "1080p",
    publishedAt: "Live",
    description: "PBB EXTRA STREAM 4 live stream.",
    thumbnailSrc: "",
    videoUrl: "https://183.giatvcdn.com/ssh101/ssh101/pbb3s3/playlist.m3u8",
    isLive: true
  }
];

// src/utils/seoMetadata.ts
var DEFAULT_SITE_NAME = "CollabEXTRA";
var DEFAULT_SITE_TITLE = "CollabEXTRA \u2013 PBB EXTRA VODs & Live Streams";
var DEFAULT_SITE_DESCRIPTION = "Watch PBB EXTRA full episode VOD replays and live streams in one place on CollabEXTRA, with fast playback and instant sharing.";
var DEFAULT_SOCIAL_IMAGE = "/og/collabextra-default.png";
function resolveSocialShareImageUrl(rawThumbnailUrl, origin) {
  const trimmed = (rawThumbnailUrl || "").trim();
  const baseUrl = trimmed || DEFAULT_SOCIAL_IMAGE;
  let resolved = baseUrl;
  if (resolved.startsWith("/") && origin) {
    const cleanOrigin = origin.replace(/\/+$/, "");
    resolved = `${cleanOrigin}${resolved}`;
  }
  if (resolved.includes("res.cloudinary.com/") && resolved.includes("/image/upload/") && !resolved.includes("/f_jpg")) {
    resolved = resolved.replace("/image/upload/", "/image/upload/w_1200,f_jpg/");
  }
  return resolved;
}
function inferImageMimeType(imageUrl) {
  if (imageUrl.startsWith("data:image/jpeg") || imageUrl.startsWith("data:image/jpg")) {
    return "image/jpeg";
  }
  if (imageUrl.startsWith("data:image/png")) return "image/png";
  if (imageUrl.startsWith("data:image/webp")) return "image/webp";
  const clean = imageUrl.split("#")[0].split("?")[0].toLowerCase();
  if (imageUrl.includes("/f_jpg") || clean.endsWith(".jpg") || clean.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".webp")) return "image/webp";
  return void 0;
}
function formatIsoDuration(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return void 0;
  const total = Math.floor(durationSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = total % 60;
  let iso = "PT";
  if (hours > 0) iso += `${hours}H`;
  if (minutes > 0) iso += `${minutes}M`;
  if (seconds > 0 || iso === "PT") iso += `${seconds}S`;
  return iso;
}
function buildCanonicalUrl(origin, requestUrl) {
  const cleanOrigin = (origin || "https://collabextra.dpdns.org").replace(/\/+$/, "");
  if (!requestUrl) return `${cleanOrigin}/`;
  try {
    const parsed = new URL(requestUrl, cleanOrigin);
    return `${cleanOrigin}${parsed.pathname}${parsed.search}`;
  } catch {
    return `${cleanOrigin}/`;
  }
}
function buildPageMetadata(options) {
  const origin = (options.origin || "https://collabextra.dpdns.org").replace(/\/+$/, "");
  const url = buildCanonicalUrl(origin, options.requestUrl);
  const video = options.video ?? null;
  if (video) {
    const rawThumbnail = video.isLive ? options.shareThumbnailUrl?.trim() || options.liveThumbnails?.[video.id]?.trim() || video.thumbnailSrc?.trim() || DEFAULT_SOCIAL_IMAGE : video.thumbnailSrc?.trim() || "";
    const image2 = rawThumbnail ? resolveSocialShareImageUrl(rawThumbnail, origin) : void 0;
    const imageType = image2 ? inferImageMimeType(image2) : void 0;
    const title = `${video.title} | ${DEFAULT_SITE_NAME}`;
    const description = video.isLive ? `Watch ${video.title} live stream on ${DEFAULT_SITE_NAME}. Tune in now for real-time PBB EXTRA coverage and viewer updates.` : `Watch ${video.title} (${video.durationLabel}, ${video.resolution}) on ${DEFAULT_SITE_NAME}. ${video.description}`;
    const isoDuration = formatIsoDuration(video.durationSeconds);
    const videoSchema = {
      "@context": "https://schema.org",
      "@type": "VideoObject",
      name: video.title,
      description,
      ...image2 ? { thumbnailUrl: [image2] } : {},
      url,
      author: {
        "@type": "Organization",
        name: video.creator || DEFAULT_SITE_NAME
      },
      publisher: {
        "@type": "Organization",
        name: DEFAULT_SITE_NAME
      },
      ...isoDuration ? { duration: isoDuration } : {},
      ...video.isLive ? {
        publication: {
          "@type": "BroadcastEvent",
          isLiveBroadcast: true
        }
      } : {}
    };
    return {
      title,
      description,
      siteName: DEFAULT_SITE_NAME,
      type: "video.other",
      url,
      twitterCard: image2 ? "summary_large_image" : "summary",
      image: image2,
      imageAlt: image2 ? video.title : void 0,
      imageType,
      structuredData: videoSchema
    };
  }
  if (options.page === "video") {
    const image2 = resolveSocialShareImageUrl(DEFAULT_SOCIAL_IMAGE, origin);
    const title = `Videos \u2013 PBB EXTRA VOD Replays | ${DEFAULT_SITE_NAME}`;
    const description = "Browse and watch all PBB EXTRA full episode VOD replays on CollabEXTRA with instant thumbnails, viewer stats, and timestamp sharing.";
    return {
      title,
      description,
      siteName: DEFAULT_SITE_NAME,
      type: "website",
      url,
      twitterCard: "summary_large_image",
      image: image2,
      imageAlt: title,
      imageType: inferImageMimeType(image2),
      structuredData: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: title,
        description,
        url,
        mainEntity: {
          "@type": "ItemList",
          itemListElement: INITIAL_VIDEOS.map((item, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            item: {
              "@type": "VideoObject",
              name: item.title,
              description: item.description,
              thumbnailUrl: resolveSocialShareImageUrl(item.thumbnailSrc, origin),
              url: `${origin}/?page=video&id=${encodeURIComponent(item.id)}`,
              ...formatIsoDuration(item.durationSeconds) ? { duration: formatIsoDuration(item.durationSeconds) } : {}
            }
          }))
        }
      }
    };
  }
  if (options.page === "live") {
    const title = `Live Streams \u2013 PBB EXTRA Channels | ${DEFAULT_SITE_NAME}`;
    const description = "Watch PBB EXTRA live streams in real time on CollabEXTRA with multi-camera feeds and live viewer counts.";
    const onlineWithThumb = INITIAL_LIVE_STREAMS.find(
      (stream) => !stream.isOffline && Boolean(options.liveThumbnails?.[stream.id]?.trim())
    );
    const rawPageImage = onlineWithThumb && options.liveThumbnails?.[onlineWithThumb.id]?.trim() || DEFAULT_SOCIAL_IMAGE;
    const image2 = resolveSocialShareImageUrl(rawPageImage, origin);
    return {
      title,
      description,
      siteName: DEFAULT_SITE_NAME,
      type: "website",
      url,
      twitterCard: "summary_large_image",
      image: image2,
      imageAlt: title,
      imageType: inferImageMimeType(image2),
      structuredData: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: title,
        description,
        url,
        image: image2,
        mainEntity: {
          "@type": "ItemList",
          itemListElement: INITIAL_LIVE_STREAMS.map((stream, idx) => {
            const perStreamRawThumb = !stream.isOffline && options.liveThumbnails?.[stream.id]?.trim() || stream.thumbnailSrc?.trim() || DEFAULT_SOCIAL_IMAGE;
            return {
              "@type": "ListItem",
              position: idx + 1,
              item: {
                "@type": "VideoObject",
                name: stream.title,
                description: stream.description,
                thumbnailUrl: resolveSocialShareImageUrl(perStreamRawThumb, origin),
                url: `${origin}/?page=live&id=${encodeURIComponent(stream.id)}`,
                publication: {
                  "@type": "BroadcastEvent",
                  isLiveBroadcast: true
                }
              }
            };
          })
        }
      }
    };
  }
  const image = resolveSocialShareImageUrl(DEFAULT_SOCIAL_IMAGE, origin);
  return {
    title: DEFAULT_SITE_TITLE,
    description: DEFAULT_SITE_DESCRIPTION,
    siteName: DEFAULT_SITE_NAME,
    type: "website",
    url,
    twitterCard: "summary_large_image",
    image,
    imageAlt: DEFAULT_SITE_NAME,
    imageType: inferImageMimeType(image),
    structuredData: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: DEFAULT_SITE_NAME,
      applicationCategory: "EntertainmentApplication",
      operatingSystem: "All",
      description: DEFAULT_SITE_DESCRIPTION,
      url,
      image
    }
  };
}
function escapeHtmlAttr(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function renderMetaTagsHtml(meta) {
  const titleEsc = escapeHtmlAttr(meta.title);
  const descEsc = escapeHtmlAttr(meta.description);
  const siteEsc = escapeHtmlAttr(meta.siteName);
  const typeEsc = escapeHtmlAttr(meta.type);
  const urlEsc = escapeHtmlAttr(meta.url);
  const jsonLd = JSON.stringify(meta.structuredData).replace(/</g, "\\u003c");
  let ogImageTags = "";
  let twitterImageTags = "";
  if (meta.image) {
    const imageEsc = escapeHtmlAttr(meta.image);
    const imageAltEsc = escapeHtmlAttr(meta.imageAlt || meta.title);
    const secureImageTag = meta.image.startsWith("https://") ? `
    <meta property="og:image:secure_url" content="${imageEsc}" />` : "";
    const imageTypeTag = meta.imageType ? `
    <meta property="og:image:type" content="${escapeHtmlAttr(meta.imageType)}" />` : "";
    ogImageTags = `
    <meta property="og:image" content="${imageEsc}" />${secureImageTag}
    <meta property="og:image:alt" content="${imageAltEsc}" />${imageTypeTag}`;
    twitterImageTags = `
    <meta name="twitter:image" content="${imageEsc}" />
    <meta name="twitter:image:alt" content="${imageAltEsc}" />`;
  }
  return `<title>${titleEsc}</title>
    <meta name="description" content="${descEsc}" />
    <link rel="canonical" href="${urlEsc}" />
    <meta property="og:type" content="${typeEsc}" />
    <meta property="og:site_name" content="${siteEsc}" />
    <meta property="og:title" content="${titleEsc}" />
    <meta property="og:description" content="${descEsc}" />
    <meta property="og:url" content="${urlEsc}" />${ogImageTags}
    <meta name="twitter:card" content="${meta.twitterCard}" />
    <meta name="twitter:title" content="${titleEsc}" />
    <meta name="twitter:description" content="${descEsc}" />${twitterImageTags}
    <script type="application/ld+json">${jsonLd}</script>`;
}

// server/liveHub.ts
import crypto from "node:crypto";
import fs from "node:fs";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";

// src/lib/firebase.ts
var DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyA_9vWXfOe5IdVZGlzagoRiig4CTZ_ymE8",
  authDomain: "collabextra-d26f8.firebaseapp.com",
  projectId: "collabextra-d26f8",
  storageBucket: "collabextra-d26f8.firebasestorage.app",
  messagingSenderId: "956824102076",
  appId: "1:956824102076:web:9049a9a1ba535a3480dcb9",
  measurementId: "G-W6BHEHR0SY",
  databaseURL: "https://collabextra-d26f8-default-rtdb.asia-southeast1.firebasedatabase.app"
};

// src/utils/profanityFilter.ts
var EXACT_BLOCKED_WORDS = /* @__PURE__ */ new Set([
  // English explicit, profanity, slurs & toxic slang
  "fuck",
  "fucker",
  "fuckers",
  "fuckin",
  "fucking",
  "fucked",
  "fucks",
  "fuckoff",
  "fuckface",
  "fuckhead",
  "fuckboy",
  "fuccboi",
  "fuckwit",
  "fucktard",
  "fvck",
  "fck",
  "fuk",
  "phuck",
  "motherfucker",
  "motherfuckers",
  "motherfucking",
  "motherfucka",
  "mofo",
  "mofos",
  "mf",
  "mfs",
  "stfu",
  "gtfo",
  "sybau",
  "kys",
  "kms",
  "smd",
  "shit",
  "shits",
  "shitting",
  "shitty",
  "shithead",
  "shitface",
  "shitshow",
  "bullshit",
  "horseshit",
  "dipshit",
  "dumbshit",
  "apeshit",
  "batshit",
  "chickenshit",
  "bitch",
  "bitches",
  "bitching",
  "bitchass",
  "btch",
  "ass",
  "asshole",
  "assholes",
  "asswipe",
  "asshat",
  "assclown",
  "asskiss",
  "kissass",
  "smartass",
  "fatass",
  "dumbass",
  "jackass",
  "badass",
  "bastard",
  "bastards",
  "cunt",
  "cunts",
  "dick",
  "dicks",
  "dickhead",
  "dickwad",
  "dickweed",
  "dicksucker",
  "cock",
  "cocks",
  "cocksucker",
  "cockblock",
  "cockhead",
  "pussy",
  "pussies",
  "whore",
  "whores",
  "slut",
  "sluts",
  "slutty",
  "hoe",
  "hoes",
  "thot",
  "thots",
  "skank",
  "hooker",
  "prostitute",
  "camwhore",
  "camgirl",
  "douche",
  "douchebag",
  "scumbag",
  "dirtbag",
  "sleazebag",
  "piss",
  "pissed",
  "pissoff",
  "pissing",
  "nigger",
  "niggers",
  "nigga",
  "niggas",
  "niglet",
  "coon",
  "chink",
  "gook",
  "kike",
  "spic",
  "wetback",
  "raghead",
  "faggot",
  "faggots",
  "fag",
  "fags",
  "faggy",
  "dyke",
  "tranny",
  "shemale",
  "retard",
  "retarded",
  "retards",
  "cuck",
  "cuckold",
  "incel",
  "wanker",
  "tosser",
  "bellend",
  "knobhead",
  "twat",
  "prick",
  "bollocks",
  "minge",
  "rape",
  "raped",
  "rapes",
  "rapist",
  "rapists",
  "raping",
  "gangrape",
  "gangraped",
  "irape",
  "marape",
  "narape",
  "nirape",
  "rarape",
  "rapin",
  "rapehin",
  "molest",
  "molested",
  "molester",
  "molesting",
  "pedophile",
  "pedo",
  "pedos",
  "incest",
  "loli",
  "shota",
  "porn",
  "porno",
  "pornography",
  "pornhub",
  "xvideos",
  "xnxx",
  "xhamster",
  "redtube",
  "youporn",
  "brazzers",
  "onlyfans",
  "rule34",
  "nsfw",
  "lewd",
  "hentai",
  "ahegao",
  "ecchi",
  "nude",
  "nudes",
  "sex",
  "sexy",
  "horny",
  "erection",
  "erotic",
  "cum",
  "cums",
  "cumming",
  "cumshot",
  "cumstain",
  "jizz",
  "jizzing",
  "splooge",
  "dildo",
  "blowjob",
  "handjob",
  "rimjob",
  "footjob",
  "titjob",
  "gangbang",
  "deepthroat",
  "creampie",
  "bukkake",
  "threesome",
  "foursome",
  "orgy",
  "bdsm",
  "masturbate",
  "masturbating",
  "masturbation",
  "jackoff",
  "jerkoff",
  "fap",
  "fapping",
  "fapped",
  "gooner",
  "gooning",
  "penis",
  "vagina",
  "clit",
  "clitoris",
  "boobs",
  "boobies",
  "tits",
  "titties",
  "milf",
  "dilf",
  "anal",
  "orgasm",
  "suckmydick",
  "suckmycock",
  "eatshit",
  "killyourself",
  // Tagalog / Filipino profanity, mura, bastos, explicit & internet slang
  "puta",
  "putang",
  "putangina",
  "putanginamo",
  "putanginaka",
  "putanginaniyo",
  "putanginanyo",
  "putanginamoka",
  "putaena",
  "putaenamo",
  "putaka",
  "putacca",
  "putragis",
  "putrages",
  "pota",
  "potang",
  "potangina",
  "potanginamo",
  "potanginaka",
  "potacca",
  "potaka",
  "ptangina",
  "ptngina",
  "tangina",
  "tanginamo",
  "tanginaka",
  "tanginaniyo",
  "tanginanyo",
  "tangnamo",
  "tangnang",
  "tangna",
  "tngina",
  "tngna",
  "tgina",
  "taena",
  "taenamo",
  "taenaka",
  "taina",
  "tainamo",
  "kingina",
  "kinginamo",
  "kinginaka",
  "kinangina",
  "kinanginamo",
  "anakngputa",
  "deputa",
  "diputa",
  "depota",
  "dipota",
  "yudepota",
  "yudiputa",
  "udepota",
  "udiputa",
  "gago",
  "gaga",
  "gagu",
  "gagi",
  "gagohan",
  "kagaguhan",
  "kagagohan",
  "ogag",
  "bobo",
  "bubu",
  "bobita",
  "bobito",
  "bobohan",
  "kabobohan",
  "bopols",
  "tanga",
  "tangahan",
  "katangahan",
  "ulol",
  "olol",
  "ulul",
  "ulolin",
  "tarantado",
  "tarantada",
  "tado",
  "kupal",
  "kupalan",
  "kukupal",
  "kakupalan",
  "leche",
  "letse",
  "letche",
  "lecheng",
  "letseng",
  "lintik",
  "lintek",
  "punyeta",
  "punyemas",
  "nyeta",
  "nyemas",
  "pucha",
  "putsa",
  "puchangina",
  "pakshet",
  "pakshit",
  "pakshyet",
  "shet",
  "pakyu",
  "pakyo",
  "pakyow",
  "pakyou",
  "fakyu",
  "fakyow",
  "fakyou",
  "hayupak",
  "hinayupak",
  "inutil",
  "ungas",
  "bwisit",
  "buwisit",
  "bwesit",
  "bwiset",
  "siraulo",
  "siraulong",
  "engot",
  "shunga",
  "syunga",
  "shonga",
  "demonyo",
  "demonya",
  "walanghiya",
  "walangya",
  "walanjo",
  "walanja",
  "haliparot",
  "malandi",
  "manyak",
  "manyakol",
  "manyakis",
  "kantot",
  "kantut",
  "kantutan",
  "kantutin",
  "kantotan",
  "kantotero",
  "kantotera",
  "kangkang",
  "kangkangan",
  "jakol",
  "jakolan",
  "jakulin",
  "jabol",
  "jabolan",
  "salsal",
  "salsalan",
  "salsalin",
  "tite",
  "titi",
  "etits",
  "burat",
  "burats",
  "borat",
  "bayag",
  "bayags",
  "betlog",
  "tamod",
  "modta",
  "puke",
  "puki",
  "pekpek",
  "pepe",
  "pempem",
  "kipay",
  "kiki",
  "puday",
  "pokpok",
  "pokpokin",
  "pok2",
  "pek2",
  "pem2",
  "chupa",
  "tsupa",
  "chupain",
  "tsupain",
  "chupaan",
  "tsupaan",
  "hindot",
  "hindutan",
  "hindutin",
  "libog",
  "malibog",
  "kalibugan",
  "libugan",
  "bastos",
  "kabastusan",
  "torjak",
  "torjakan",
  "totnak",
  "totnakan",
  "bembang",
  "bembangan",
  "bembangin",
  "kadyot",
  "kadyutan",
  "jugjug",
  "jugjugan",
  "dyugdyug",
  "dyugdyugan",
  "laplap",
  "laplapan",
  "laplapin",
  "tsansing",
  "chansing",
  "kasta",
  "kastahan",
  "dede",
  "dedehin",
  "suso",
  "utong",
  "puwet",
  "pwet",
  "tumbong",
  "tae",
  "taeng",
  "ebak",
  "utot",
  "gahasa",
  "gahasain",
  "ginahasa",
  "ginagahasa",
  "nanggahasa",
  "manggahasa",
  "manggagahasa",
  // Regional Philippine languages (Bisaya / Cebuano / Ilonggo / Waray / Ilocano / Kapampangan / Bicolano)
  "yawa",
  "yawaa",
  "yawaha",
  "yawat",
  "giatay",
  "giataya",
  "atay",
  "ataya",
  "yatay",
  "yati",
  "yatiha",
  "piste",
  "pisti",
  "pistiha",
  "pisteng",
  "pisting",
  "pesteng",
  "pistingyawa",
  "pestengyawa",
  "pistiyawa",
  "piskot",
  "piskit",
  "paksit",
  "buang",
  "boang",
  "buanga",
  "boanga",
  "buangon",
  "bugok",
  "bugo",
  "bogo",
  "bogok",
  "bogoon",
  "bogoa",
  "bugoa",
  "tabogo",
  "iyot",
  "iyota",
  "iyoton",
  "iyotan",
  "iyotay",
  "iyut",
  "iyutan",
  "eyot",
  "eyota",
  "eyoton",
  "kayot",
  "kayata",
  "kayat",
  "kayaton",
  "kayatay",
  "oten",
  "otin",
  "otina",
  "utin",
  "utina",
  "bilat",
  "belat",
  "bilata",
  "bilatsangina",
  "bilatibay",
  "luso",
  "loso",
  "lusu",
  "losu",
  "lusi",
  "amaw",
  "amawa",
  "hungog",
  "hungoga",
  "biga",
  "bigaon",
  "bigaun",
  "bigaona",
  "uwagan",
  "uwag",
  "owagan",
  "animala",
  "kagwang",
  "kagwanga",
  "hinampak",
  "hinampaka",
  "tonto",
  "tonta",
  "burikat",
  "buring",
  "buringon",
  "lubot",
  "lobot",
  "lubotmo",
  "igit",
  "igits",
  "pakno",
  "paknoha",
  "tulingig",
  "tulingiga",
  "ukinnam",
  "ukininam",
  "ukinnana",
  "ukinana",
  "ukinayo",
  "ukinayu",
  "kinnam",
  "kinnayo",
  "ubet",
  "ubetmo",
  "salbag",
  "taknaydamo",
  "taknaydana",
  "aydana",
  "aydanamo",
  "altamo",
  "pukingina",
  "pukinginamo",
  "buray",
  "burayniina",
  "burayniinamo"
]);
var BLOCKED_PHRASES = [
  "putang ina",
  "putang ina mo",
  "putang ina ka",
  "putang ina niyo",
  "putang ina nyo",
  "potang ina",
  "potang ina mo",
  "potang ina ka",
  "tang ina",
  "tang ina mo",
  "tang ina ka",
  "tang ina niyo",
  "tang ina nyo",
  "tang na",
  "tang na mo",
  "taena mo",
  "taena ka",
  "king ina",
  "king ina mo",
  "king ina ka",
  "kinang ina",
  "kinang ina mo",
  "anak ng puta",
  "anak ka ng puta",
  "puchang ina",
  "pakyu ka",
  "pak yu",
  "pak u",
  "fak u",
  "fak yu",
  "gago ka",
  "gaga ka",
  "bobo ka",
  "tanga ka",
  "ulol ka",
  "kupal ka",
  "tarantado ka",
  "inutil ka",
  "demonyo ka",
  "walang hiya ka",
  "walanghiya ka",
  "hayop ka",
  "hayup ka",
  "animal ka",
  "yawa ka",
  "giatay ka",
  "atay ka",
  "piste ka",
  "pisti ka",
  "buang ka",
  "boang ka",
  "bugok ka",
  "bogo ka",
  "amaw ka",
  "bigaon ka",
  "uwagan ka",
  "pisting yawa",
  "pisteng yawa",
  "pesteng yawa",
  "bilat sang ina",
  "buray ni ina mo",
  "send nudes",
  "send noods",
  "pasend nudes",
  "pasubo ng tite",
  "pasubo tite",
  "pa chupa",
  "pa tsupa",
  "pa jakol",
  "pa bembang",
  "pa iyot",
  "pa kantot",
  "kantutan tayo",
  "iyot tayo",
  "bembang tayo",
  "chupaan tayo",
  "jakol tayo",
  "fuck you",
  "fuck u",
  "fuck off",
  "fuck me",
  "fuck this",
  "fuck that",
  "fucking hell",
  "shut the fuck up",
  "get the fuck out",
  "shut your bitch ass up",
  "suck my dick",
  "suck my cock",
  "suck my ass",
  "suck my balls",
  "eat my ass",
  "eat shit",
  "lick my balls",
  "lick my pussy",
  "sit on my face",
  "blow me",
  "son of a bitch",
  "piece of shit",
  "kill yourself",
  "go die",
  "rape me",
  "rape you",
  "rape her",
  "rape him",
  "rape them",
  "rape joke",
  "gang rape",
  "i will rape",
  "gonna rape",
  "wanna rape",
  "pa rape",
  "ma rape",
  "na rape",
  "ni rape"
];
var MASKED_TOKEN_PATTERNS = [
  // English masked roots
  /^f[\W_*x#?]*[u*@?#]*[\W_*x#?]*c[\W_*x#?]*k(?:er|ers|ing|in|ed|s|off|face|head|boy|wit)?$/i,
  /^f[\W_*#?]+[*#?]{1,2}[\W_*#?]*[ck](?:ing|er)?$/i,
  /^f[\W_*#?]*[u*@?#][\W_*#?]*[*#?]+[\W_*#?]*k(?:ing|er|ed|s)?$/i,
  /^m[\W_*x#?]*[o0*#?]+[\W_*x#?]*t[\W_*x#?]*h[\W_*x#?]*[e3*#?]+[\W_*x#?]*r[\W_*x#?]*f[\W_*x#?]*[u*@?#]+[\W_*x#?]*c[\W_*x#?]*k(?:er|ers|ing|a)?$/i,
  /^s[\W_*x#?]*h[\W_*x#?]*[i1!*#?]+[\W_*x#?]*t(?:s|ty|ting|head|face|show)?$/i,
  /^s[\W_*#?]*(?:h[\W_*#?]*[*#?]+|[*#?]{2})[\W_*#?]*t$/i,
  /^b[\W_*x#?]*[u*#?]+[\W_*x#?]*l[\W_*x#?]*l[\W_*x#?]*s[\W_*x#?]*h[\W_*x#?]*[i1!*#?]+[\W_*x#?]*t$/i,
  /^b[\W_*x#?]*[i1!*#?]+[\W_*x#?]*(?:t|[*#?]+)[\W_*x#?]*c[\W_*x#?]*h(?:es|ing|ass)?$/i,
  /^a[\W_*x#?]*[s5$*#?]{2}[\W_*x#?]*h[\W_*x#?]*[o0*#?]+[\W_*x#?]*l[\W_*x#?]*[e3*#?]+s?$/i,
  /^c[\W_*x#?]*[u*#?]+[\W_*x#?]*n[\W_*x#?]*t[s*]?$/i,
  /^p[\W_*x#?]*[u*#?]+[\W_*x#?]*[s5$*#?]{2}[\W_*x#?]*y$/i,
  /^p[\W_*#?]*[u*#?]+[\W_*#?]*[*#?s5$]{2}[\W_*#?]*y$/i,
  /^d[\W_*x#?]*[i1!*#?]+[\W_*x#?]*(?:c|[*#?]+)[\W_*x#?]*k(?:s|head|wad|weed|sucker)?$/i,
  /^c[\W_*x#?]*[o0*#?]+[\W_*x#?]*c[\W_*x#?]*k(?:s|sucker|head|block)?$/i,
  /^w[\W_*x#?]*h[\W_*x#?]*[o0*#?]+[\W_*x#?]*r[\W_*x#?]*[e3*#?]+s?$/i,
  /^s[\W_*x#?]*l[\W_*x#?]*[u*#?]+[\W_*x#?]*t[s]?$/i,
  /^n[\W_*x#?]*[i1!*#?]+[\W_*x#?]*g[\W_*x#?]*g[\W_*x#?]*[e3a@*#?]+r?s?$/i,
  /^f[\W_*x#?]*[a@*#?]+[\W_*x#?]*g[\W_*x#?]*g[\W_*x#?]*[o0*#?]+[\W_*x#?]*t[s]?$/i,
  /^r[\W_*x#?]*[e3*#?]+[\W_*x#?]*t[\W_*x#?]*[a@*#?]+[\W_*x#?]*r[\W_*x#?]*d(?:ed|s)?$/i,
  /^p[\W_*x#?]*[o0*#?]+[\W_*x#?]*r[\W_*x#?]*n(?:o|hub)?$/i,
  /^n[\W_*x#?]*[u*#?]+[\W_*x#?]*d[\W_*x#?]*[e3*#?]+s?$/i,
  /^s[\W_*x#?]*[e3*#?]+[\W_*x#?]*x[y]?$/i,
  /^d[\W_*x#?]*[i1!*#?]+[\W_*x#?]*l[\W_*x#?]*d[\W_*x#?]*[o0*#?]+s?$/i,
  /^b[\W_*x#?]*l[\W_*x#?]*[o0*#?]+[\W_*x#?]*w[\W_*x#?]*j[\W_*x#?]*[o0*#?]+[\W_*x#?]*b$/i,
  /^h[\W_*x#?]*[a@*#?]+[\W_*x#?]*n[\W_*x#?]*d[\W_*x#?]*j[\W_*x#?]*[o0*#?]+[\W_*x#?]*b$/i,
  /^(?:ma|na|ni|ra|i)?r[\W_*x#?]*[a@*#?]+[\W_*x#?]*p[\W_*x#?]*[e3*#?]+(?:d|s|in|hin)?$/i,
  /^r[\W_*x#?]*[a@*#?]+[\W_*x#?]*[*#?]+[\W_*x#?]*[e3*#?]+$/i,
  /^r[\W_*x#?]*[a@*#?]+[\W_*x#?]*p[\W_*x#?]*[i1!*#?]+[\W_*x#?]*s[\W_*x#?]*t[s]?$/i,
  // Tagalog masked roots & repeat-2 text slang
  /^g[\W_*x#?]*[a@*#?]+[\W_*x#?]*h[\W_*x#?]*[a@*#?]+[\W_*x#?]*s[\W_*x#?]*[a@*#?]+(?:in)?$/i,
  /^p[\W_*x#?]*[u0o*@?#]+[\W_*x#?]*(?:t|[*#?]+)[\W_*x#?]*[a@*#?]+(?:[\W_*x#?]*n[\W_*x#?]*g(?:[\W_*x#?]*[i1!*#?]*n[\W_*x#?]*[a@*#?]+(?:mo|ka|niyo|nyo)?)?)?$/i,
  /^p[\W_*#?]+t[\W_*#?]*[a@*#?]+$/i,
  /^t[\W_*x#?]*[a@*#?]*[\W_*x#?]*n[\W_*x#?]*g[\W_*x#?]*[i1!*#?]+[\W_*x#?]*n[\W_*x#?]*[a@*#?]+(?:mo|ka|niyo|nyo)?$/i,
  /^t[\W_*x#?]*[a@*#?]+[\W_*x#?]*(?:n[\W_*x#?]*g|n[*#?]|[*#?]g)[\W_*x#?]*[a@*#?]+$/i,
  /^g[\W_*x#?]*[a@*#?]+[\W_*x#?]*(?:g|[*#?]+)[\W_*x#?]*[o0u*#?]+$/i,
  /^b[\W_*x#?]*[o0u*#?]+[\W_*x#?]*(?:b|[*#?]+)[\W_*x#?]*[o0u*#?]+$/i,
  /^u[\W_*x#?]*l[\W_*x#?]*[o0u*#?]+[\W_*x#?]*l$/i,
  /^t[\W_*x#?]*[a@*#?]+[\W_*x#?]*r[\W_*x#?]*[a@*#?]+[\W_*x#?]*n[\W_*x#?]*t[\W_*x#?]*[a@*#?]+[\W_*x#?]*d[\W_*x#?]*[o0a@*#?]+$/i,
  /^k[\W_*x#?]*[a@*#?]+[\W_*x#?]*(?:n|[*#?])[\W_*x#?]*(?:t|[*#?])[\W_*x#?]*[o0u*#?]+[\W_*x#?]*t(?:an|in|ero|era)?$/i,
  /^k[\W_*x#?]*[u*#?]+[\W_*x#?]*p[\W_*x#?]*[a@*#?]+[\W_*x#?]*l$/i,
  /^p[\W_*x#?]*[u*#?]+[\W_*x#?]*n[\W_*x#?]*y[\W_*x#?]*[e3*#?]+[\W_*x#?]*t[\W_*x#?]*[a@*#?]+$/i,
  /^p[\W_*x#?]*[a@*#?]+[\W_*x#?]*k[\W_*x#?]*y[\W_*x#?]*[u0o*#?]+w?$/i,
  /^p[\W_*x#?]*[a@*#?]+[\W_*x#?]*k[\W_*x#?]*s[\W_*x#?]*h[\W_*x#?]*[e3i1*#?]+[\W_*x#?]*t$/i,
  /^t[\W_*x#?]*[i1!*#?]+[\W_*x#?]*(?:t|[*#?]+)[\W_*x#?]*[e3i1*#?]+$/i,
  /^p[\W_*x#?]*[e3*#?]+[\W_*x#?]*k[\W_*x#?]*p[\W_*x#?]*[e3*#?]+[\W_*x#?]*k$/i,
  /^p[\W_*x#?]*[u*#?]+[\W_*x#?]*k[\W_*x#?]*[e3i1*#?]+$/i,
  /^p[\W_*x#?]*[o0*#?]+[\W_*x#?]*k[\W_*x#?]*2$/i,
  /^p[\W_*x#?]*[e3*#?]+[\W_*x#?]*k[\W_*x#?]*2$/i,
  /^p[\W_*x#?]*[e3*#?]+[\W_*x#?]*m[\W_*x#?]*2$/i,
  /^b[\W_*x#?]*[u*#?]+[\W_*x#?]*r[\W_*x#?]*[a@*#?]+[\W_*x#?]*t$/i,
  /^h[\W_*x#?]*[i1!*#?]+[\W_*x#?]*n[\W_*x#?]*[a@*#?]+[\W_*x#?]*y[\W_*x#?]*[u*#?]+[\W_*x#?]*p[\W_*x#?]*[a@*#?]+[\W_*x#?]*k$/i,
  /^l[\W_*x#?]*[e3*#?]+[\W_*x#?]*c[\W_*x#?]*h[\W_*x#?]*[e3*#?]+$/i,
  /^l[\W_*x#?]*[e3*#?]+[\W_*x#?]*t[\W_*x#?]*s[\W_*x#?]*[e3*#?]+$/i,
  /^j[\W_*x#?]*[a@*#?]+[\W_*x#?]*k[\W_*x#?]*[o0*#?]+[\W_*x#?]*l(?:an|in)?$/i,
  /^j[\W_*x#?]*[a@*#?]+[\W_*x#?]*b[\W_*x#?]*[o0*#?]+[\W_*x#?]*l(?:an)?$/i,
  /^s[\W_*x#?]*[a@*#?]+[\W_*x#?]*l[\W_*x#?]*s[\W_*x#?]*[a@*#?]+[\W_*x#?]*l(?:an|in)?$/i,
  /^(?:ch|ts)[\W_*x#?]*[u*#?]+[\W_*x#?]*p[\W_*x#?]*[a@*#?]+(?:in|an)?$/i,
  /^b[\W_*x#?]*[e3*#?]+[\W_*x#?]*m[\W_*x#?]*b[\W_*x#?]*[a@*#?]+[\W_*x#?]*n[\W_*x#?]*g(?:an|in)?$/i,
  /^h[\W_*x#?]*[i1!*#?]+[\W_*x#?]*n[\W_*x#?]*d[\W_*x#?]*[o0u*#?]+[\W_*x#?]*t(?:an|in)?$/i,
  /^m[\W_*x#?]*[a@*#?]*[\W_*x#?]*l[\W_*x#?]*[i1!*#?]+[\W_*x#?]*b[\W_*x#?]*[o0*#?]+[\W_*x#?]*g$/i,
  /^b[\W_*x#?]*[a@*#?]+[\W_*x#?]*s[\W_*x#?]*t[\W_*x#?]*[o0*#?]+[\W_*x#?]*s$/i,
  // Visaya / Bisaya / Regional masked roots
  /^y[\W_*x#?]*[a@*#?]+[\W_*x#?]*(?:w|[*#?]+)[\W_*x#?]*[a@*#?]+(?:ha|a)?$/i,
  /^p[\W_*x#?]*[i1e3!*#?]+[\W_*x#?]*(?:s|[*#?])[\W_*x#?]*(?:t|[*#?])[\W_*x#?]*[i1e3!*#?]+(?:ha|ng)?$/i,
  /^p[\W_*x#?]*[i1!*#?]+[\W_*x#?]*s[\W_*x#?]*k[\W_*x#?]*[o0*#?]+[\W_*x#?]*t$/i,
  /^g[\W_*x#?]*[i1!*#?]*[a@*#?]+[\W_*x#?]*t[\W_*x#?]*[a@*#?]+[\W_*x#?]*y[a@*#?]?$/i,
  /^b[\W_*x#?]*[i1e3!*#?]+[\W_*x#?]*(?:l|[*#?]+)[\W_*x#?]*[a@*#?]+[\W_*x#?]*t[a@*#?]?$/i,
  /^[i1e3][\W_*x#?]*(?:y|[*#?]+)[\W_*x#?]*[o0u*#?]+[\W_*x#?]*t(?:a|on|an|ay)?$/i,
  /^k[\W_*x#?]*[a@*#?]+[\W_*x#?]*(?:y|[*#?]+)[\W_*x#?]*[o0*#?]+[\W_*x#?]*t(?:a|on|ay)?$/i,
  /^[o0u][\W_*x#?]*(?:t|[*#?])[\W_*x#?]*[e3i1!*#?]+[\W_*x#?]*n[a@*#?]?$/i,
  /^b[\W_*x#?]*[u0o*#?]+[\W_*x#?]*(?:g|[*#?]+)[\W_*x#?]*[o0*#?]+[\W_*x#?]*k?$/i,
  /^b[\W_*x#?]*[i1!*#?]+[\W_*x#?]*g[\W_*x#?]*[a@*#?]+(?:[o0u*#?]+n)?$/i,
  /^u[\W_*x#?]*w[\W_*x#?]*[a@*#?]+[\W_*x#?]*g[\W_*x#?]*[a@*#?]*n?$/i,
  /^b[\W_*x#?]*[u*#?]+[\W_*x#?]*r[\W_*x#?]*[i1!*#?]+[\W_*x#?]*k[\W_*x#?]*[a@*#?]+[\W_*x#?]*t$/i,
  /^[u*#?]*[\W_*x#?]*k[\W_*x#?]*[i1!*#?]+[\W_*x#?]*n[\W_*x#?]*n?[\W_*x#?]*[a@*#?]+[\W_*x#?]*m$/i
];
function decodeLeetspeak(input) {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[@4]/g, "a").replace(/3/g, "e").replace(/[1!|]/g, "i").replace(/0/g, "o").replace(/[$5]/g, "s").replace(/[7+]/g, "t").replace(/8/g, "b");
}
function collapseRepeats(word) {
  return word.replace(/(.)\1+/g, "$1");
}
function normalizeTokenLettersOnly(token) {
  return decodeLeetspeak(token).replace(/[^a-z]/g, "");
}
function stripOuterSentencePunctuation(token) {
  return token.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^[.,!?;:'"()[\]{}<>~`]+|[.,!?;:'"()[\]{}<>~`]+$/g, "");
}
function isTokenProfane(rawToken) {
  const letters = normalizeTokenLettersOnly(rawToken);
  if (letters) {
    if (EXACT_BLOCKED_WORDS.has(letters)) return true;
    const collapsed = collapseRepeats(letters);
    if (EXACT_BLOCKED_WORDS.has(collapsed)) return true;
  }
  const stripped = stripOuterSentencePunctuation(rawToken);
  if (stripped) {
    for (const re of MASKED_TOKEN_PATTERNS) {
      if (re.test(stripped)) return true;
    }
  }
  return false;
}
function containsBlockedProfanity(rawText) {
  if (!rawText || typeof rawText !== "string") return false;
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  const normalizedSpaces = trimmed.replace(/\s+/g, " ");
  const rawTokens = normalizedSpaces.split(" ");
  const cleanTokens = [];
  for (const rawTok of rawTokens) {
    if (isTokenProfane(rawTok)) return true;
    const subParts = rawTok.split(/[/,;:|\\._-]+/);
    for (const part of subParts) {
      if (part && part !== rawTok && isTokenProfane(part)) return true;
    }
    const cleanWord = normalizeTokenLettersOnly(rawTok);
    if (cleanWord) cleanTokens.push(cleanWord);
  }
  if (cleanTokens.length >= 2) {
    const joinedPhrase = cleanTokens.join(" ");
    for (const phrase of BLOCKED_PHRASES) {
      if (joinedPhrase === phrase || joinedPhrase.startsWith(`${phrase} `) || joinedPhrase.endsWith(` ${phrase}`) || joinedPhrase.includes(` ${phrase} `)) {
        return true;
      }
    }
  }
  let singleCharBuffer = "";
  for (const rawTok of rawTokens) {
    const stripped = stripOuterSentencePunctuation(rawTok);
    if (stripped.length === 1 && /[a-z0-9@!$*#?]/i.test(stripped)) {
      singleCharBuffer += stripped;
    } else {
      if (singleCharBuffer.length >= 3 && isTokenProfane(singleCharBuffer)) {
        return true;
      }
      singleCharBuffer = "";
    }
  }
  if (singleCharBuffer.length >= 3 && isTokenProfane(singleCharBuffer)) {
    return true;
  }
  return false;
}

// server/liveHub.ts
var LIVE_CHAT_STATE_FILE = "/tmp/collabextra-live-chat.json";
var MAX_MESSAGES_PER_STREAM = 60;
var ADMIN_TOKEN_TTL_MS = 4 * 60 * 60 * 1e3;
var VIEWER_HTTP_TTL_MS = 9e4;
var CHAT_RATE_LIMIT_MS = 1100;
var SERVER_ADMIN_SIGNING_KEY = crypto.randomBytes(32);
function getValidLiveStreamIds() {
  return new Set(
    INITIAL_LIVE_STREAMS.filter((s) => Boolean(s.isLive)).map((s) => s.id)
  );
}
function getStreamTitleById(streamId) {
  return INITIAL_LIVE_STREAMS.find((s) => s.id === streamId)?.title || "Live Stream";
}
function sanitizeName(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, 24);
}
function sanitizeText(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").replace(/\r?\n+/g, " ").trim().slice(0, 300);
}
function escapeHtml(raw) {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function normalizeModKey(name) {
  return name.trim().toLowerCase();
}
function isPersonalModViewerId(viewerId) {
  if (typeof viewerId !== "string") return false;
  const trimmed = viewerId.trim();
  return Boolean(trimmed) && trimmed !== "anon" && trimmed !== "admin" && trimmed !== "telegram-group" && !trimmed.startsWith("tg:");
}
function compareMessagesChronologically(a, b) {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}
function constantTimeHashEqual(a, b) {
  const hA = crypto.createHash("sha256").update(a).digest();
  const hB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hA, hB);
}
function signAdminToken(displayName) {
  const exp = Date.now() + ADMIN_TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({ role: "admin", name: displayName, exp }),
    "utf-8"
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", SERVER_ADMIN_SIGNING_KEY).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
function verifyAdminToken(rawAuthHeader) {
  if (!rawAuthHeader || !rawAuthHeader.startsWith("Bearer ")) {
    return { valid: false, displayName: "" };
  }
  const token = rawAuthHeader.slice(7).trim();
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) return { valid: false, displayName: "" };
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac("sha256", SERVER_ADMIN_SIGNING_KEY).update(payload).digest("base64url");
  if (!sig || sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return { valid: false, displayName: "" };
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf-8")
    );
    if (parsed.role !== "admin" || typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return { valid: false, displayName: "" };
    }
    return { valid: true, displayName: sanitizeName(parsed.name) || "Admin" };
  } catch {
    return { valid: false, displayName: "" };
  }
}
function attachLiveHub(app, httpServer, serverPort = 3e3) {
  const validStreamIds = getValidLiveStreamIds();
  const state = (() => {
    try {
      if (fs.existsSync(LIVE_CHAT_STATE_FILE)) {
        const parsed = JSON.parse(
          fs.readFileSync(LIVE_CHAT_STATE_FILE, "utf-8")
        );
        return {
          messagesByStream: parsed.messagesByStream && typeof parsed.messagesByStream === "object" ? parsed.messagesByStream : {},
          moderators: Array.isArray(parsed.moderators) ? parsed.moderators : [],
          deletedMessageIdsByStream: parsed.deletedMessageIdsByStream && typeof parsed.deletedMessageIdsByStream === "object" ? parsed.deletedMessageIdsByStream : {},
          profilesByViewerId: parsed.profilesByViewerId && typeof parsed.profilesByViewerId === "object" ? parsed.profilesByViewerId : {}
        };
      }
    } catch {
    }
    return {
      messagesByStream: {},
      moderators: [],
      deletedMessageIdsByStream: {},
      profilesByViewerId: {}
    };
  })();
  const deletedIdsByStream = /* @__PURE__ */ new Map();
  for (const [streamId, ids] of Object.entries(state.deletedMessageIdsByStream)) {
    if (Array.isArray(ids)) {
      deletedIdsByStream.set(
        streamId,
        new Set(ids.filter((id) => typeof id === "string" && id.length > 0))
      );
    }
  }
  function isMessageDeleted(streamId, messageId) {
    return Boolean(deletedIdsByStream.get(streamId)?.has(messageId));
  }
  function markMessageDeleted(streamId, messageId) {
    let set = deletedIdsByStream.get(streamId);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      deletedIdsByStream.set(streamId, set);
    }
    set.add(messageId);
    state.deletedMessageIdsByStream[streamId] = Array.from(set);
  }
  const telegramMessageMap = /* @__PURE__ */ new Map();
  for (const [streamId, list] of Object.entries(state.messagesByStream)) {
    if (!Array.isArray(list)) {
      state.messagesByStream[streamId] = [];
      continue;
    }
    const filtered = list.filter((msg) => !isMessageDeleted(streamId, msg.id));
    filtered.sort(compareMessagesChronologically);
    const trimmed = filtered.length > MAX_MESSAGES_PER_STREAM ? filtered.slice(-MAX_MESSAGES_PER_STREAM) : filtered;
    state.messagesByStream[streamId] = trimmed;
    for (const msg of trimmed) {
      if (typeof msg.telegramMessageId === "number") {
        telegramMessageMap.set(msg.telegramMessageId, {
          streamId,
          messageId: msg.id,
          senderName: msg.senderName,
          text: msg.text
        });
      }
    }
  }
  let persistTimer = null;
  const persistStateNow = () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    try {
      fs.writeFileSync(LIVE_CHAT_STATE_FILE, JSON.stringify(state), "utf-8");
    } catch {
    }
  };
  const schedulePersistState = () => {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        fs.writeFileSync(LIVE_CHAT_STATE_FILE, JSON.stringify(state), "utf-8");
      } catch {
      }
    }, 400);
  };
  const firebaseDatabaseUrl = (process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL || DEFAULT_FIREBASE_CONFIG.databaseURL).trim().replace(/\/+$/, "");
  function toRtdbSafeKey(rawKey) {
    return encodeURIComponent(rawKey).replace(/\./g, "%2E");
  }
  async function syncMessageToFirestoreRest(msg, prevMsgId = "") {
    if (!firebaseDatabaseUrl || isMessageDeleted(msg.streamId, msg.id)) return;
    try {
      const encodedStream = encodeURIComponent(msg.streamId);
      const url = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${toRtdbSafeKey(
        msg.id
      )}.json`;
      const metaUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/meta.json`;
      const record = {
        id: msg.id,
        streamId: msg.streamId,
        viewerId: msg.viewerId,
        senderName: msg.senderName,
        role: msg.role,
        text: msg.text,
        createdAt: msg.createdAt
      };
      if (msg.replyTo) {
        record.replyTo = {
          messageId: msg.replyTo.messageId,
          senderName: msg.replyTo.senderName,
          text: msg.replyTo.text
        };
      }
      if (typeof msg.telegramMessageId === "number") {
        record.telegramMessageId = msg.telegramMessageId;
      }
      await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(5e3)
      });
      if (isMessageDeleted(msg.streamId, msg.id)) {
        await fetch(url, {
          method: "DELETE",
          signal: AbortSignal.timeout(5e3)
        }).catch(() => {
        });
        return;
      }
      await fetch(metaUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seq: msg.createdAt,
          lastId: msg.id,
          prevId: prevMsgId,
          last: record
        }),
        signal: AbortSignal.timeout(5e3)
      }).catch(() => {
      });
    } catch {
    }
  }
  async function deleteMessageFromFirestoreRest(streamId, messageId) {
    if (!firebaseDatabaseUrl) return;
    const encodedStream = encodeURIComponent(streamId);
    const safeKey = toRtdbSafeKey(messageId);
    try {
      const msgUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${safeKey}.json`;
      const tombstoneUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/deleted/${safeKey}.json`;
      const metaUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/meta.json`;
      const delNow = Date.now();
      await Promise.all([
        fetch(tombstoneUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: "true",
          signal: AbortSignal.timeout(5e3)
        }).catch(() => {
        }),
        fetch(msgUrl, {
          method: "DELETE",
          signal: AbortSignal.timeout(5e3)
        }).catch(() => {
        }),
        fetch(metaUrl, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            seq: delNow,
            delAt: delNow,
            delId: messageId
          }),
          signal: AbortSignal.timeout(5e3)
        }).catch(() => {
        })
      ]);
      try {
        const listRes = await fetch(
          `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages.json`,
          { signal: AbortSignal.timeout(5e3) }
        );
        if (listRes.ok) {
          const rawMsgs = await listRes.json();
          if (rawMsgs && typeof rawMsgs === "object") {
            const matchingKeys = Object.entries(rawMsgs).filter(
              ([k, v]) => k === messageId || k === safeKey || v && typeof v === "object" && v.id === messageId
            ).map(([k]) => k);
            await Promise.all(
              matchingKeys.map(
                (k) => fetch(
                  `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${toRtdbSafeKey(
                    k
                  )}.json`,
                  { method: "DELETE", signal: AbortSignal.timeout(5e3) }
                ).catch(() => {
                })
              )
            );
          }
        }
      } catch {
      }
    } catch {
    }
  }
  async function deletePrunedMessageFromRtdb(streamId, messageId) {
    if (!firebaseDatabaseUrl) return;
    const encodedStream = encodeURIComponent(streamId);
    const safeKey = toRtdbSafeKey(messageId);
    try {
      await fetch(
        `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${safeKey}.json`,
        {
          method: "DELETE",
          signal: AbortSignal.timeout(5e3)
        }
      );
    } catch {
    }
  }
  async function syncModeratorToFirestoreRest(mod, action) {
    if (!firebaseDatabaseUrl) return;
    try {
      const url = `${firebaseDatabaseUrl}/live_chat_moderators/${toRtdbSafeKey(mod.key)}.json`;
      if (action === "delete") {
        await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(5e3) });
        return;
      }
      const record = {
        key: mod.key,
        name: mod.name,
        addedAt: mod.addedAt,
        addedBy: mod.addedBy
      };
      if (mod.viewerId) {
        record.viewerId = mod.viewerId;
      }
      await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(5e3)
      });
    } catch {
    }
  }
  async function syncProfileToRtdbRest(profile) {
    if (!firebaseDatabaseUrl || !profile.viewerId) return;
    try {
      await fetch(
        `${firebaseDatabaseUrl}/live_chat_profiles/${toRtdbSafeKey(profile.viewerId)}.json`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(profile),
          signal: AbortSignal.timeout(5e3)
        }
      );
    } catch {
    }
  }
  async function fetchProfileFromRtdbRest(viewerId) {
    if (!firebaseDatabaseUrl || !viewerId) return null;
    try {
      const res = await fetch(
        `${firebaseDatabaseUrl}/live_chat_profiles/${toRtdbSafeKey(viewerId)}.json`,
        { signal: AbortSignal.timeout(4e3) }
      );
      if (!res.ok) return null;
      const raw = await res.json();
      if (!raw || typeof raw.name !== "string" || !raw.name.trim()) return null;
      const cleanName = sanitizeName(raw.name);
      if (!cleanName) return null;
      return {
        viewerId,
        name: cleanName,
        locked: true,
        savedAt: typeof raw.savedAt === "number" ? raw.savedAt : Date.now()
      };
    } catch {
      return null;
    }
  }
  function parseRequestCookies(cookieHeader) {
    const out = {};
    if (!cookieHeader) return out;
    for (const part of cookieHeader.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const rawKey = part.slice(0, eq).trim();
      const rawVal = part.slice(eq + 1).trim();
      try {
        const key = decodeURIComponent(rawKey);
        const val = decodeURIComponent(rawVal);
        if (key && val) out[key] = val;
      } catch {
      }
    }
    return out;
  }
  function setProfileResponseCookies(req, res, profile) {
    const isHttps = req.secure || String(req.headers["x-forwarded-proto"] || "").toLowerCase().includes("https");
    const serialized = encodeURIComponent(JSON.stringify(profile));
    const encodedVid = encodeURIComponent(profile.viewerId);
    const attrs = isHttps ? "Path=/; Max-Age=31536000; SameSite=None; Secure" : "Path=/; Max-Age=31536000; SameSite=Lax";
    const cookies = [
      `collabextra_live_chat_profile=${serialized}; ${attrs}`,
      `collabextra_live_viewer_id=${encodedVid}; ${attrs}`
    ];
    if (isHttps) {
      cookies.push(
        `collabextra_live_chat_profile_p=${serialized}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`,
        `collabextra_live_viewer_id_p=${encodedVid}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`
      );
    }
    res.setHeader("Set-Cookie", cookies);
  }
  async function hydrateFromRtdbOnBoot() {
    if (!firebaseDatabaseUrl) return;
    try {
      const modsRes = await fetch(`${firebaseDatabaseUrl}/live_chat_moderators.json`, {
        signal: AbortSignal.timeout(5e3)
      });
      if (modsRes.ok) {
        const rawMods = await modsRes.json();
        if (rawMods && typeof rawMods === "object") {
          for (const [docKey, item] of Object.entries(rawMods)) {
            if (!item || typeof item.name !== "string") continue;
            const key = typeof item.key === "string" ? item.key : decodeURIComponent(docKey);
            if (!state.moderators.some((m) => m.key === key)) {
              state.moderators.push({
                key,
                name: item.name,
                viewerId: typeof item.viewerId === "string" ? item.viewerId : void 0,
                addedAt: typeof item.addedAt === "number" ? item.addedAt : Date.now(),
                addedBy: typeof item.addedBy === "string" ? item.addedBy : "Admin"
              });
            }
          }
          schedulePersistState();
        }
      }
      for (const streamId of validStreamIds) {
        const encodedStream = encodeURIComponent(streamId);
        const [deletedRes, msgsRes] = await Promise.all([
          fetch(`${firebaseDatabaseUrl}/live_chats/${encodedStream}/deleted.json`, {
            signal: AbortSignal.timeout(5e3)
          }).catch(() => null),
          fetch(`${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages.json`, {
            signal: AbortSignal.timeout(5e3)
          }).catch(() => null)
        ]);
        if (deletedRes && deletedRes.ok) {
          const rawDeleted = await deletedRes.json();
          if (rawDeleted && typeof rawDeleted === "object") {
            for (const [delKey, val] of Object.entries(rawDeleted)) {
              if (val) {
                markMessageDeleted(streamId, decodeURIComponent(delKey));
              }
            }
          }
        }
        const currentList = (state.messagesByStream[streamId] || []).filter(
          (m) => !isMessageDeleted(streamId, m.id)
        );
        state.messagesByStream[streamId] = currentList;
        if (!msgsRes || !msgsRes.ok) continue;
        const rawMsgs = await msgsRes.json();
        if (!rawMsgs || typeof rawMsgs !== "object") continue;
        const existingIds = new Set(currentList.map((m) => m.id));
        const loaded = [];
        for (const [msgKey, m] of Object.entries(rawMsgs)) {
          if (!m || typeof m.text !== "string" || typeof m.senderName !== "string") continue;
          const id = typeof m.id === "string" ? m.id : msgKey;
          if (isMessageDeleted(streamId, id) || isMessageDeleted(streamId, msgKey)) {
            void fetch(
              `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${toRtdbSafeKey(
                msgKey
              )}.json`,
              { method: "DELETE", signal: AbortSignal.timeout(5e3) }
            ).catch(() => {
            });
            continue;
          }
          if (existingIds.has(id)) continue;
          loaded.push({
            id,
            streamId,
            viewerId: typeof m.viewerId === "string" ? m.viewerId : "anon",
            senderName: m.senderName,
            role: m.role || "viewer",
            text: m.text,
            ...m.replyTo ? { replyTo: m.replyTo } : {},
            ...typeof m.telegramMessageId === "number" ? { telegramMessageId: m.telegramMessageId } : {},
            createdAt: typeof m.createdAt === "number" ? m.createdAt : 0
          });
        }
        const merged = [...currentList, ...loaded].sort(compareMessagesChronologically);
        if (merged.length > MAX_MESSAGES_PER_STREAM) {
          const overflow = merged.slice(0, merged.length - MAX_MESSAGES_PER_STREAM);
          state.messagesByStream[streamId] = merged.slice(-MAX_MESSAGES_PER_STREAM);
          schedulePersistState();
          for (const old of overflow) {
            void deletePrunedMessageFromRtdb(streamId, old.id);
          }
        } else if (loaded.length > 0) {
          state.messagesByStream[streamId] = merged;
          schedulePersistState();
        }
      }
      persistStateNow();
    } catch {
    }
  }
  void hydrateFromRtdbOnBoot();
  function isViewerModerator(viewerId, name) {
    const cleanId = isPersonalModViewerId(viewerId) ? viewerId.trim().slice(0, 80) : "";
    const cleanKey = typeof name === "string" ? normalizeModKey(name) : "";
    const found = state.moderators.find(
      (m) => Boolean(cleanId) && isPersonalModViewerId(m.viewerId) && m.viewerId === cleanId || Boolean(cleanKey) && m.key === cleanKey
    );
    if (found && cleanId && !isPersonalModViewerId(found.viewerId)) {
      found.viewerId = cleanId;
      schedulePersistState();
      void syncModeratorToFirestoreRest(found, "upsert");
    }
    return Boolean(found);
  }
  let migratedTelegramGroupId = null;
  function getTelegramConfig() {
    const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
    const groupId = migratedTelegramGroupId || (process.env.TELEGRAM_GROUP_ID || "").trim();
    if (!token || !groupId) return null;
    return { token, groupId };
  }
  async function sendToTelegramGroup(msg) {
    const tg = getTelegramConfig();
    if (!tg) return;
    try {
      const streamLabel = escapeHtml(getStreamTitleById(msg.streamId));
      const roleTag = msg.role === "admin" ? " <b>[ADMIN]</b>" : msg.role === "moderator" ? " <b>[MOD]</b>" : "";
      const senderLabel = escapeHtml(msg.senderName);
      const replyLine = msg.replyTo ? `
<i>\u21A9 Replying to ${escapeHtml(msg.replyTo.senderName)}: ${escapeHtml(
        msg.replyTo.text.slice(0, 80)
      )}</i>` : "";
      const bodyText = escapeHtml(msg.text);
      const text = `<b>[${streamLabel}]</b> <b>${senderLabel}</b>${roleTag}${replyLine}
${bodyText}`;
      let replyToTgMsgId;
      if (msg.replyTo) {
        const list = state.messagesByStream[msg.streamId] || [];
        const parentMsg = list.find((m) => m.id === msg.replyTo?.messageId);
        if (parentMsg && typeof parentMsg.telegramMessageId === "number") {
          replyToTgMsgId = parentMsg.telegramMessageId;
        }
      }
      const sendOnce = async (targetChatId2, replyMsgId) => {
        const payload = {
          chat_id: targetChatId2,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true
        };
        if (typeof replyMsgId === "number" && replyMsgId > 0) {
          payload.reply_to_message_id = replyMsgId;
        }
        const res = await fetch(
          `https://api.telegram.org/bot${tg.token}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(6e3)
          }
        );
        return await res.json().catch(() => null);
      };
      let targetChatId = tg.groupId;
      let json = await sendOnce(targetChatId, replyToTgMsgId);
      if (json && !json.ok && json.parameters?.migrate_to_chat_id !== void 0) {
        migratedTelegramGroupId = String(json.parameters.migrate_to_chat_id);
        targetChatId = migratedTelegramGroupId;
        json = await sendOnce(targetChatId, replyToTgMsgId);
      }
      if (json && !json.ok && typeof replyToTgMsgId === "number") {
        json = await sendOnce(targetChatId, void 0);
      }
      const tgMsgId = json?.ok ? json.result?.message_id : void 0;
      if (typeof tgMsgId === "number") {
        if (isMessageDeleted(msg.streamId, msg.id)) {
          void deleteTelegramMessage(tgMsgId);
          return;
        }
        msg.telegramMessageId = tgMsgId;
        telegramMessageMap.set(tgMsgId, {
          streamId: msg.streamId,
          messageId: msg.id,
          senderName: msg.senderName,
          text: msg.text
        });
        schedulePersistState();
        void syncMessageToFirestoreRest(msg);
      }
    } catch {
    }
  }
  async function deleteTelegramMessage(telegramMessageId) {
    if (typeof telegramMessageId !== "number") return;
    const tg = getTelegramConfig();
    if (!tg) return;
    try {
      await fetch(`https://api.telegram.org/bot${tg.token}/deleteMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: tg.groupId,
          message_id: telegramMessageId
        }),
        signal: AbortSignal.timeout(5e3)
      });
    } catch {
    }
  }
  const SERVER_INSTANCE_ID = `srv-${crypto.randomBytes(6).toString("hex")}`;
  const RTDB_VIEWER_TTL_MS = 135e3;
  const RTDB_BUCKET_TTL_MS = 75e3;
  const RTDB_LEGACY_SKEW_GUARD_MS = 15e3;
  const clients = /* @__PURE__ */ new Set();
  const httpViewersByStream = /* @__PURE__ */ new Map();
  const rateLimitMap = /* @__PURE__ */ new Map();
  const rtdbOtherCountByStream = /* @__PURE__ */ new Map();
  const lastSyncedBucketByStream = /* @__PURE__ */ new Map();
  const rtdbRefreshInFlight = /* @__PURE__ */ new Set();
  let rtdbServerOffsetMs = 0;
  let hasExactRtdbClock = false;
  let rtdbCountsEtag = null;
  let rtdbPollInFlight = false;
  let rtdbLastPolledAt = 0;
  let didBootstrapRtdbV2 = false;
  let rtdbSyncTimer = null;
  let rtdbPollTimer = null;
  let rtdbBucketHeartbeatTimer = null;
  function getRtdbNow() {
    return Date.now() + rtdbServerOffsetMs;
  }
  function syncRtdbClockFromServerTs(ts) {
    if (typeof ts === "number" && Number.isFinite(ts) && ts > 17e11) {
      rtdbServerOffsetMs = ts - Date.now();
      hasExactRtdbClock = true;
      return ts;
    }
    return null;
  }
  function syncRtdbClockFromHeaders(res) {
    const dateHeader = res.headers.get("date");
    if (!dateHeader) return;
    const parsed = Date.parse(dateHeader);
    if (!Number.isFinite(parsed) || parsed <= 17e11) return;
    if (!hasExactRtdbClock || Math.abs(parsed - getRtdbNow()) > 1e4) {
      rtdbServerOffsetMs = parsed - Date.now();
    }
  }
  function computeLocalViewerCounts() {
    const now = Date.now();
    const setsByStream = /* @__PURE__ */ new Map();
    for (const meta of clients) {
      if (meta.watchedStreamId && meta.viewerId) {
        let set = setsByStream.get(meta.watchedStreamId);
        if (!set) {
          set = /* @__PURE__ */ new Set();
          setsByStream.set(meta.watchedStreamId, set);
        }
        set.add(meta.viewerId);
      }
    }
    for (const [streamId, viewerMap] of httpViewersByStream.entries()) {
      let set = setsByStream.get(streamId);
      for (const [viewerId, lastSeen] of viewerMap.entries()) {
        if (now - lastSeen > VIEWER_HTTP_TTL_MS) {
          viewerMap.delete(viewerId);
          continue;
        }
        if (!set) {
          set = /* @__PURE__ */ new Set();
          setsByStream.set(streamId, set);
        }
        set.add(viewerId);
      }
    }
    const out = {};
    for (const [streamId, set] of setsByStream.entries()) {
      out[streamId] = set.size;
    }
    return out;
  }
  function computeViewerCounts() {
    const local = computeLocalViewerCounts();
    const out = {};
    for (const streamId of validStreamIds) {
      const localCount = local[streamId] ?? 0;
      const otherCount = rtdbOtherCountByStream.get(streamId) ?? 0;
      const total = localCount + otherCount;
      if (total > 0) {
        out[streamId] = total;
      }
    }
    return out;
  }
  let lastBroadcastCountsJson = "";
  let countsBroadcastTimer = null;
  function flushViewerCountsBroadcast() {
    if (countsBroadcastTimer) {
      clearTimeout(countsBroadcastTimer);
      countsBroadcastTimer = null;
    }
    const counts = computeViewerCounts();
    const serialized = JSON.stringify({ type: "viewer_counts", counts });
    if (serialized === lastBroadcastCountsJson) return;
    lastBroadcastCountsJson = serialized;
    for (const meta of clients) {
      if (meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(serialized);
      }
    }
  }
  function broadcastViewerCountsSoon(immediate = false) {
    if (immediate) {
      flushViewerCountsBroadcast();
      return;
    }
    if (countsBroadcastTimer) return;
    countsBroadcastTimer = setTimeout(() => {
      countsBroadcastTimer = null;
      flushViewerCountsBroadcast();
    }, 250);
  }
  async function refreshRtdbStreamSummary(streamId) {
    if (!firebaseDatabaseUrl || rtdbRefreshInFlight.has(streamId)) return;
    rtdbRefreshInFlight.add(streamId);
    try {
      const encodedStream = encodeURIComponent(streamId);
      const [v2Res, bucketsRes, legacyRes] = await Promise.all([
        fetch(`${firebaseDatabaseUrl}/live_viewers_v2/${encodedStream}.json`, {
          signal: AbortSignal.timeout(4500)
        }).catch(() => null),
        fetch(`${firebaseDatabaseUrl}/live_server_buckets/${encodedStream}.json`, {
          signal: AbortSignal.timeout(4500)
        }).catch(() => null),
        fetch(`${firebaseDatabaseUrl}/live_viewers/${encodedStream}.json`, {
          signal: AbortSignal.timeout(4500)
        }).catch(() => null)
      ]);
      if (!v2Res || !v2Res.ok) return;
      syncRtdbClockFromHeaders(v2Res);
      if (bucketsRes?.ok) syncRtdbClockFromHeaders(bucketsRes);
      const [rawV2, rawBuckets, rawLegacy] = await Promise.all([
        v2Res.json().catch(() => null),
        bucketsRes && bucketsRes.ok ? bucketsRes.json().catch(() => null) : Promise.resolve(null),
        legacyRes && legacyRes.ok ? legacyRes.json().catch(() => null) : Promise.resolve(null)
      ]);
      const rtdbNow = getRtdbNow();
      const activeDirectIds = /* @__PURE__ */ new Set();
      const staleV2Keys = [];
      if (rawV2 && typeof rawV2 === "object") {
        for (const [key, val] of Object.entries(rawV2)) {
          if (typeof val === "number" && Number.isFinite(val) && rtdbNow - val <= RTDB_VIEWER_TTL_MS && val <= rtdbNow + 6e4) {
            activeDirectIds.add(key);
          } else {
            staleV2Keys.push(key);
          }
        }
      }
      if (rawLegacy && typeof rawLegacy === "object") {
        for (const [key, val] of Object.entries(rawLegacy)) {
          if (activeDirectIds.has(key)) continue;
          if (typeof val === "number" && Number.isFinite(val) && rtdbNow - val <= RTDB_VIEWER_TTL_MS && val <= rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS) {
            activeDirectIds.add(key);
          }
        }
      }
      let otherServerCount = 0;
      const staleServerKeys = [];
      if (rawBuckets && typeof rawBuckets === "object") {
        for (const [srvId, entry] of Object.entries(rawBuckets)) {
          if (srvId === SERVER_INSTANCE_ID) continue;
          const c = entry && typeof entry === "object" && typeof entry.c === "number" && Number.isFinite(entry.c) ? Math.max(0, Math.floor(entry.c)) : 0;
          const t = entry && typeof entry === "object" && typeof entry.t === "number" && Number.isFinite(entry.t) ? entry.t : 0;
          if (c > 0 && t > 17e11 && rtdbNow - t <= RTDB_BUCKET_TTL_MS && t <= rtdbNow + 6e4) {
            otherServerCount += c;
          } else {
            staleServerKeys.push(srvId);
          }
        }
      }
      for (const staleKey of staleV2Keys.slice(0, 8)) {
        void fetch(
          `${firebaseDatabaseUrl}/live_viewers_v2/${encodedStream}/${toRtdbSafeKey(staleKey)}.json`,
          { method: "DELETE", signal: AbortSignal.timeout(4e3) }
        ).catch(() => {
        });
      }
      for (const staleSrv of staleServerKeys.slice(0, 4)) {
        void fetch(
          `${firebaseDatabaseUrl}/live_server_buckets/${encodedStream}/${toRtdbSafeKey(staleSrv)}.json`,
          { method: "DELETE", signal: AbortSignal.timeout(4e3) }
        ).catch(() => {
        });
      }
      const otherCount = activeDirectIds.size + otherServerCount;
      rtdbOtherCountByStream.set(streamId, otherCount);
      const currentLocalCount = computeLocalViewerCounts()[streamId] ?? 0;
      const total = currentLocalCount + otherCount;
      const putRes = await fetch(
        `${firebaseDatabaseUrl}/live_viewer_counts_v2/${encodedStream}.json`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ c: total, t: { ".sv": "timestamp" } }),
          signal: AbortSignal.timeout(4500)
        }
      ).catch(() => null);
      if (putRes?.ok) {
        const saved = await putRes.json().catch(() => null);
        syncRtdbClockFromServerTs(saved?.t);
      }
      rtdbCountsEtag = null;
      broadcastViewerCountsSoon(true);
    } catch {
    } finally {
      rtdbRefreshInFlight.delete(streamId);
    }
  }
  async function syncBucketsToRtdb(forceHeartbeat = false) {
    if (!firebaseDatabaseUrl) return;
    const local = computeLocalViewerCounts();
    const affectedStreams = /* @__PURE__ */ new Set([
      ...Object.keys(local),
      ...lastSyncedBucketByStream.keys()
    ]);
    const changedStreams = [];
    await Promise.all(
      Array.from(affectedStreams).map(async (streamId) => {
        const localCount = local[streamId] ?? 0;
        const prev = lastSyncedBucketByStream.get(streamId);
        const prevCount = prev?.c ?? 0;
        const countChanged = localCount !== prevCount;
        const needsBeat = forceHeartbeat && localCount > 0;
        if (!countChanged && !needsBeat) return;
        const encodedStream = encodeURIComponent(streamId);
        const bucketUrl = `${firebaseDatabaseUrl}/live_server_buckets/${encodedStream}/${toRtdbSafeKey(
          SERVER_INSTANCE_ID
        )}.json`;
        if (localCount > 0) {
          try {
            const res = await fetch(bucketUrl, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ c: localCount, t: { ".sv": "timestamp" } }),
              signal: AbortSignal.timeout(4e3)
            });
            if (res.ok) {
              syncRtdbClockFromHeaders(res);
              const saved = await res.json().catch(() => null);
              const savedT = syncRtdbClockFromServerTs(saved?.t) ?? getRtdbNow();
              lastSyncedBucketByStream.set(streamId, { c: localCount, t: savedT });
            }
          } catch {
          }
        } else {
          lastSyncedBucketByStream.delete(streamId);
          try {
            await fetch(bucketUrl, {
              method: "DELETE",
              signal: AbortSignal.timeout(4e3)
            });
          } catch {
          }
        }
        if (countChanged) {
          changedStreams.push(streamId);
        }
      })
    );
    if (changedStreams.length > 0) {
      await Promise.all(changedStreams.map((sid) => refreshRtdbStreamSummary(sid)));
    }
  }
  function scheduleRtdbBucketSync() {
    if (!firebaseDatabaseUrl || rtdbSyncTimer) return;
    rtdbSyncTimer = setTimeout(() => {
      rtdbSyncTimer = null;
      void syncBucketsToRtdb(false);
    }, 300);
  }
  async function pollRtdbViewerCounts(force = false) {
    if (!firebaseDatabaseUrl || rtdbPollInFlight) return;
    if (!force && Date.now() - rtdbLastPolledAt < 2e3) return;
    rtdbPollInFlight = true;
    rtdbLastPolledAt = Date.now();
    try {
      const headers = { "X-Firebase-ETag": "true" };
      if (rtdbCountsEtag) headers["If-None-Match"] = rtdbCountsEtag;
      const res = await fetch(`${firebaseDatabaseUrl}/live_viewer_counts_v2.json`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(4500)
      });
      if (res.status === 304) {
        syncRtdbClockFromHeaders(res);
        return;
      }
      if (!res.ok) return;
      syncRtdbClockFromHeaders(res);
      const nextTag = res.headers.get("ETag");
      if (nextTag) rtdbCountsEtag = nextTag;
      const raw = await res.json().catch(() => null);
      const rtdbNow = getRtdbNow();
      const staleNonZeroStreams = [];
      if (raw && typeof raw === "object") {
        for (const streamId of validStreamIds) {
          const entry = raw[streamId];
          if (!entry || typeof entry !== "object") {
            rtdbOtherCountByStream.set(streamId, 0);
            continue;
          }
          const c = typeof entry.c === "number" && Number.isFinite(entry.c) && entry.c >= 0 ? Math.floor(entry.c) : 0;
          const t = typeof entry.t === "number" && Number.isFinite(entry.t) ? entry.t : 0;
          const isValid = t > 17e11 && t <= rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS && rtdbNow - t <= RTDB_VIEWER_TTL_MS * 2;
          const syncedBucket = lastSyncedBucketByStream.get(streamId);
          if (!rtdbRefreshInFlight.has(streamId) && (!syncedBucket || t >= syncedBucket.t)) {
            const other = isValid ? Math.max(0, c - (syncedBucket?.c ?? 0)) : 0;
            rtdbOtherCountByStream.set(streamId, other);
          }
          if (c > 0 && (!isValid || rtdbNow - t > 35e3)) {
            staleNonZeroStreams.push(streamId);
          }
        }
      } else {
        for (const streamId of validStreamIds) {
          rtdbOtherCountByStream.set(streamId, 0);
        }
      }
      broadcastViewerCountsSoon(true);
      if (staleNonZeroStreams.length > 0) {
        await Promise.all(staleNonZeroStreams.slice(0, 3).map((sid) => refreshRtdbStreamSummary(sid)));
      } else if (!didBootstrapRtdbV2 && (!raw || !raw["live-pbb-extra"])) {
        didBootstrapRtdbV2 = true;
        await refreshRtdbStreamSummary("live-pbb-extra");
      }
    } catch {
    } finally {
      rtdbPollInFlight = false;
    }
  }
  function ensureRtdbBackgroundTimers() {
    if (!firebaseDatabaseUrl) return;
    if (!rtdbPollTimer) {
      rtdbPollTimer = setInterval(() => {
        if (clients.size === 0 && httpViewersByStream.size === 0) {
          if (rtdbPollTimer) {
            clearInterval(rtdbPollTimer);
            rtdbPollTimer = null;
          }
          return;
        }
        void pollRtdbViewerCounts(false);
      }, 4500);
    }
    if (!rtdbBucketHeartbeatTimer) {
      rtdbBucketHeartbeatTimer = setInterval(() => {
        if (clients.size === 0 && httpViewersByStream.size === 0) {
          if (rtdbBucketHeartbeatTimer) {
            clearInterval(rtdbBucketHeartbeatTimer);
            rtdbBucketHeartbeatTimer = null;
          }
          return;
        }
        void syncBucketsToRtdb(true);
      }, 25e3);
    }
  }
  httpServer.on("close", () => {
    if (!firebaseDatabaseUrl) return;
    for (const streamId of lastSyncedBucketByStream.keys()) {
      void fetch(
        `${firebaseDatabaseUrl}/live_server_buckets/${encodeURIComponent(streamId)}/${toRtdbSafeKey(
          SERVER_INSTANCE_ID
        )}.json`,
        { method: "DELETE" }
      ).catch(() => {
      });
    }
  });
  function broadcastToChatRoom(streamId, payload) {
    const serialized = JSON.stringify(payload);
    for (const meta of clients) {
      if (meta.chatStreamId === streamId && meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(serialized);
      }
    }
  }
  function broadcastModsUpdated() {
    for (const meta of clients) {
      if (meta.chatStreamId && meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(
          JSON.stringify({
            type: "mods_updated",
            moderators: state.moderators,
            isMod: isViewerModerator(
              meta.chatViewerId || void 0,
              meta.chatViewerName || void 0
            )
          })
        );
      }
    }
  }
  function appendAndBroadcastMessage(msg) {
    if (isMessageDeleted(msg.streamId, msg.id)) return;
    const existing = state.messagesByStream[msg.streamId] || [];
    if (existing.some((m) => m.id === msg.id)) return;
    const lastOther = [...existing].reverse().find((m) => m.id !== msg.id) || null;
    const prevMsgId = lastOther ? lastOther.id : "";
    const lastCreatedAt = existing.length > 0 ? existing[existing.length - 1].createdAt : 0;
    if (msg.createdAt <= lastCreatedAt) {
      msg.createdAt = lastCreatedAt + 1;
    }
    existing.push(msg);
    existing.sort(compareMessagesChronologically);
    let prunedOld = [];
    if (existing.length > MAX_MESSAGES_PER_STREAM) {
      prunedOld = existing.splice(0, existing.length - MAX_MESSAGES_PER_STREAM);
    }
    state.messagesByStream[msg.streamId] = existing;
    schedulePersistState();
    for (const old of prunedOld) {
      broadcastToChatRoom(msg.streamId, {
        type: "chat_delete",
        streamId: msg.streamId,
        messageId: old.id
      });
      void deletePrunedMessageFromRtdb(msg.streamId, old.id);
    }
    broadcastToChatRoom(msg.streamId, { type: "chat_message", message: msg });
    void syncMessageToFirestoreRest(msg, prevMsgId);
  }
  async function deleteAndBroadcastMessage(streamId, messageId) {
    markMessageDeleted(streamId, messageId);
    const list = state.messagesByStream[streamId] || [];
    const idx = list.findIndex((m) => m.id === messageId);
    const [removed] = idx !== -1 ? list.splice(idx, 1) : [null];
    state.messagesByStream[streamId] = list.filter((m) => !isMessageDeleted(streamId, m.id));
    persistStateNow();
    broadcastToChatRoom(streamId, {
      type: "chat_delete",
      streamId,
      messageId
    });
    await Promise.all([
      deleteMessageFromFirestoreRest(streamId, messageId),
      deleteTelegramMessage(removed?.telegramMessageId)
    ]);
    return removed;
  }
  function handleIncomingTelegramUpdate(update) {
    const tg = getTelegramConfig();
    if (!tg || !update.message) return;
    const m = update.message;
    if (m.from?.is_bot) return;
    if (String(m.chat?.id ?? "") !== tg.groupId) return;
    const cleanText = sanitizeText(m.text);
    if (!cleanText || containsBlockedProfanity(cleanText)) return;
    let targetStreamId = INITIAL_LIVE_STREAMS.find((s) => s.isLive && !s.isOffline)?.id || "live-prime-time";
    let replyTo;
    if (typeof m.reply_to_message?.message_id === "number") {
      const mapped = telegramMessageMap.get(m.reply_to_message.message_id);
      if (mapped) {
        targetStreamId = mapped.streamId;
        replyTo = {
          messageId: mapped.messageId,
          senderName: mapped.senderName,
          text: mapped.text.slice(0, 90)
        };
      }
    }
    const now = Date.now();
    const senderName = sanitizeName(m.from?.first_name || m.from?.username || "Telegram") || "Telegram";
    const msg = {
      id: `m_${now.toString(36)}_tg_${m.message_id ?? crypto.randomBytes(4).toString("hex")}`,
      streamId: targetStreamId,
      viewerId: "telegram-group",
      senderName,
      role: "telegram",
      text: cleanText,
      replyTo,
      telegramMessageId: m.message_id,
      createdAt: now
    };
    if (typeof m.message_id === "number") {
      telegramMessageMap.set(m.message_id, {
        streamId: targetStreamId,
        messageId: msg.id,
        senderName: msg.senderName,
        text: msg.text
      });
    }
    appendAndBroadcastMessage(msg);
  }
  let lastTgUpdateOffset = 0;
  let tgPollingStopped = false;
  async function pollTelegramUpdatesLoop() {
    while (!tgPollingStopped) {
      const tg = getTelegramConfig();
      if (!tg) {
        await new Promise((r) => setTimeout(r, 15e3));
        continue;
      }
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${tg.token}/getUpdates?offset=${lastTgUpdateOffset}&timeout=20&allowed_updates=${encodeURIComponent('["message"]')}`,
          { signal: AbortSignal.timeout(25e3) }
        );
        if (res.status === 409) {
          tgPollingStopped = true;
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data.ok && Array.isArray(data.result)) {
            for (const upd of data.result) {
              if (typeof upd.update_id === "number") {
                lastTgUpdateOffset = Math.max(lastTgUpdateOffset, upd.update_id + 1);
              }
              handleIncomingTelegramUpdate(upd);
            }
          }
        }
      } catch {
        await new Promise((r) => setTimeout(r, 4e3));
      }
    }
  }
  void pollTelegramUpdatesLoop();
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const viewerMap of httpViewersByStream.values()) {
      for (const [id, lastSeen] of viewerMap.entries()) {
        if (now - lastSeen > VIEWER_HTTP_TTL_MS) {
          viewerMap.delete(id);
          changed = true;
        }
      }
    }
    if (changed) {
      broadcastViewerCountsSoon();
      scheduleRtdbBucketSync();
    }
  }, 3e4);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
  httpServer.on("upgrade", (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || "/", "http://localhost");
      if (reqUrl.pathname !== "/ws/live") {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } catch {
      socket.destroy();
    }
  });
  wss.on("connection", (ws) => {
    const meta = {
      ws,
      wsKey: `ws:${crypto.randomBytes(6).toString("hex")}`,
      viewerId: null,
      watchedStreamId: null,
      chatStreamId: null,
      chatViewerId: null,
      chatViewerName: null,
      subscribedCounts: false
    };
    const wasEmpty = clients.size === 0;
    clients.add(meta);
    ensureRtdbBackgroundTimers();
    if (wasEmpty) {
      void pollRtdbViewerCounts(true);
    }
    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(String(raw));
        if (data.type === "ping") {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "pong" }));
          }
          return;
        }
        if (data.type === "subscribe_counts") {
          meta.subscribedCounts = true;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: "viewer_counts",
                counts: computeViewerCounts()
              })
            );
          }
          void pollRtdbViewerCounts(false);
          return;
        }
        if (data.type === "watch") {
          const streamId = typeof data.streamId === "string" ? data.streamId.trim() : "";
          const viewerId = typeof data.viewerId === "string" ? data.viewerId.trim().slice(0, 80) : "";
          if (validStreamIds.has(streamId) && viewerId) {
            meta.watchedStreamId = streamId;
            meta.viewerId = viewerId;
            broadcastViewerCountsSoon();
            scheduleRtdbBucketSync();
            void pollRtdbViewerCounts(false);
          }
          return;
        }
        if (data.type === "unwatch") {
          if (meta.watchedStreamId !== null) {
            meta.watchedStreamId = null;
            broadcastViewerCountsSoon();
            scheduleRtdbBucketSync();
          }
          return;
        }
        if (data.type === "join_chat") {
          const streamId = typeof data.streamId === "string" ? data.streamId.trim() : "";
          if (!validStreamIds.has(streamId)) return;
          const viewerId = typeof data.viewerId === "string" ? data.viewerId.trim().slice(0, 80) : "";
          const viewerName = sanitizeName(data.name);
          meta.chatStreamId = streamId;
          meta.chatViewerId = viewerId || null;
          meta.chatViewerName = viewerName || null;
          if (ws.readyState === WebSocket.OPEN) {
            const visibleMessages = (state.messagesByStream[streamId] || []).filter(
              (m) => !isMessageDeleted(streamId, m.id)
            );
            ws.send(
              JSON.stringify({
                type: "chat_init",
                streamId,
                messages: visibleMessages,
                moderators: state.moderators,
                isMod: isViewerModerator(viewerId, viewerName)
              })
            );
          }
          return;
        }
        if (data.type === "leave_chat") {
          meta.chatStreamId = null;
        }
      } catch {
      }
    });
    ws.on("close", () => {
      const hadWatch = meta.watchedStreamId !== null;
      clients.delete(meta);
      if (hadWatch) {
        broadcastViewerCountsSoon();
        scheduleRtdbBucketSync();
      }
    });
  });
  app.use("/api/viewers", express.json({ limit: "8kb" }));
  app.use("/api/live-chat", express.json({ limit: "64kb" }));
  app.get("/api/viewers", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    await pollRtdbViewerCounts(false);
    res.json({ counts: computeViewerCounts() });
  });
  app.post("/api/viewers/heartbeat", async (req, res) => {
    const streamId = typeof req.body?.streamId === "string" ? req.body.streamId.trim() : "";
    const viewerId = typeof req.body?.viewerId === "string" ? req.body.viewerId.trim().slice(0, 80) : "";
    if (!validStreamIds.has(streamId) || !viewerId) {
      res.status(400).json({ error: "Invalid streamId or viewerId" });
      return;
    }
    let map = httpViewersByStream.get(streamId);
    if (!map) {
      map = /* @__PURE__ */ new Map();
      httpViewersByStream.set(streamId, map);
    }
    map.set(viewerId, Date.now());
    ensureRtdbBackgroundTimers();
    broadcastViewerCountsSoon();
    scheduleRtdbBucketSync();
    await pollRtdbViewerCounts(false);
    res.json({ counts: computeViewerCounts() });
  });
  app.get("/api/live-chat/messages", (req, res) => {
    const streamId = typeof req.query.streamId === "string" ? req.query.streamId.trim() : "";
    if (!validStreamIds.has(streamId)) {
      res.status(400).json({ error: "Invalid live streamId" });
      return;
    }
    const viewerId = typeof req.query.viewerId === "string" ? req.query.viewerId.trim() : "";
    const name = sanitizeName(req.query.name);
    res.setHeader("Cache-Control", "no-store");
    const visibleMessages = (state.messagesByStream[streamId] || []).filter(
      (m) => !isMessageDeleted(streamId, m.id)
    );
    res.json({
      messages: visibleMessages,
      moderators: state.moderators,
      isMod: isViewerModerator(viewerId, name)
    });
  });
  app.post("/api/live-chat/messages", (req, res) => {
    const streamId = typeof req.body?.streamId === "string" ? req.body.streamId.trim() : "";
    if (!validStreamIds.has(streamId)) {
      res.status(400).json({ error: "Invalid live streamId" });
      return;
    }
    const adminAuth = verifyAdminToken(req.headers.authorization);
    const viewerId = typeof req.body?.viewerId === "string" && req.body.viewerId.trim() ? req.body.viewerId.trim().slice(0, 80) : "anon";
    const rawSenderName = sanitizeName(req.body?.senderName);
    const senderName = adminAuth.valid ? adminAuth.displayName || "Admin" : rawSenderName;
    if (!senderName) {
      res.status(400).json({ error: "Display name is required." });
      return;
    }
    if (!adminAuth.valid && containsBlockedProfanity(senderName)) {
      res.status(400).json({ error: "Display name contains blocked words." });
      return;
    }
    const cleanText = sanitizeText(req.body?.text);
    if (!cleanText) {
      res.status(400).json({ error: "Message cannot be empty." });
      return;
    }
    if (containsBlockedProfanity(cleanText)) {
      res.status(400).json({ error: "Message blocked: inappropriate language is not allowed." });
      return;
    }
    const rateKey = `${streamId}:${viewerId}`;
    const now = Date.now();
    const lastSent = rateLimitMap.get(rateKey) || 0;
    if (!adminAuth.valid && now - lastSent < CHAT_RATE_LIMIT_MS) {
      res.status(429).json({ error: "You are sending messages too fast." });
      return;
    }
    rateLimitMap.set(rateKey, now);
    const role = adminAuth.valid ? "admin" : isViewerModerator(viewerId, senderName) ? "moderator" : "viewer";
    let replyTo;
    if (req.body?.replyTo && typeof req.body.replyTo === "object") {
      const rId = typeof req.body.replyTo.messageId === "string" ? req.body.replyTo.messageId.trim().slice(0, 80) : "";
      const rName = sanitizeName(req.body.replyTo.senderName);
      const rText = sanitizeText(req.body.replyTo.text).slice(0, 100);
      if (rId && rName && rText) {
        replyTo = { messageId: rId, senderName: rName, text: rText };
      }
    }
    const message = {
      id: `m_${now.toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
      streamId,
      viewerId: adminAuth.valid ? "admin" : viewerId,
      senderName,
      role,
      text: cleanText,
      ...replyTo ? { replyTo } : {},
      createdAt: now
    };
    appendAndBroadcastMessage(message);
    void sendToTelegramGroup(message);
    res.status(201).json({ ok: true, message });
  });
  app.delete("/api/live-chat/messages/:messageId", async (req, res) => {
    const streamId = typeof req.query.streamId === "string" ? req.query.streamId.trim() : "";
    const messageId = String(req.params.messageId || "").trim();
    if (!validStreamIds.has(streamId) || !messageId) {
      res.status(400).json({ error: "Invalid streamId or messageId" });
      return;
    }
    const adminAuth = verifyAdminToken(req.headers.authorization);
    const viewerId = typeof req.body?.viewerId === "string" && req.body.viewerId.trim() ? req.body.viewerId.trim() : typeof req.query.viewerId === "string" ? req.query.viewerId.trim() : "";
    const senderName = sanitizeName(
      typeof req.body?.senderName === "string" && req.body.senderName.trim() ? req.body.senderName : req.query.senderName
    );
    const isMod = isViewerModerator(viewerId, senderName);
    if (!adminAuth.valid && !isMod) {
      res.status(403).json({ error: "Only admin or moderators can delete messages." });
      return;
    }
    const list = state.messagesByStream[streamId] || [];
    const target = list.find((m) => m.id === messageId);
    if (target && !adminAuth.valid && target.role === "admin") {
      res.status(403).json({ error: "Moderators cannot delete admin messages." });
      return;
    }
    await deleteAndBroadcastMessage(streamId, messageId);
    res.json({ ok: true });
  });
  app.post("/api/live-chat/admin/verify", (req, res) => {
    const configuredCode = (process.env.LIVE_CHAT_ADMIN_CODE || "").trim();
    if (!configuredCode) {
      res.status(503).json({
        error: "Admin code is not configured yet (set LIVE_CHAT_ADMIN_CODE)."
      });
      return;
    }
    const submittedCode = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    if (!submittedCode || !constantTimeHashEqual(submittedCode, configuredCode)) {
      res.status(403).json({ error: "Incorrect admin code." });
      return;
    }
    const displayName = sanitizeName(req.body?.displayName) || "Admin";
    const adminToken = signAdminToken(displayName);
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, adminToken, displayName });
  });
  app.get("/api/live-chat/moderators", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ moderators: state.moderators });
  });
  app.post("/api/live-chat/moderators", (req, res) => {
    const adminAuth = verifyAdminToken(req.headers.authorization);
    if (!adminAuth.valid) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    const name = sanitizeName(req.body?.name);
    if (!name) {
      res.status(400).json({ error: "Moderator name is required." });
      return;
    }
    const viewerId = isPersonalModViewerId(req.body?.viewerId) ? req.body.viewerId.trim().slice(0, 80) : void 0;
    const key = normalizeModKey(name);
    const existing = state.moderators.find((m) => m.key === key);
    if (existing) {
      if (viewerId && !isPersonalModViewerId(existing.viewerId)) {
        existing.viewerId = viewerId;
      }
      schedulePersistState();
      void syncModeratorToFirestoreRest(existing, "upsert");
      broadcastModsUpdated();
      res.json({ ok: true, moderators: state.moderators });
      return;
    }
    const mod = {
      key,
      name,
      ...viewerId ? { viewerId } : {},
      addedAt: Date.now(),
      addedBy: adminAuth.displayName || "Admin"
    };
    state.moderators.push(mod);
    schedulePersistState();
    void syncModeratorToFirestoreRest(mod, "upsert");
    broadcastModsUpdated();
    res.status(201).json({ ok: true, moderators: state.moderators });
  });
  app.delete("/api/live-chat/moderators/:key", (req, res) => {
    const adminAuth = verifyAdminToken(req.headers.authorization);
    if (!adminAuth.valid) {
      res.status(403).json({ error: "Admin authorization required." });
      return;
    }
    const rawKey = decodeURIComponent(String(req.params.key || "")).trim().toLowerCase();
    const idx = state.moderators.findIndex((m) => m.key === rawKey);
    if (idx === -1) {
      res.status(404).json({ error: "Moderator not found" });
      return;
    }
    const [removed] = state.moderators.splice(idx, 1);
    schedulePersistState();
    void syncModeratorToFirestoreRest(removed, "delete");
    broadcastModsUpdated();
    res.json({ ok: true, moderators: state.moderators });
  });
  app.get("/api/live-chat/profile", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const cookies = parseRequestCookies(req.headers.cookie);
    const cookieProfileRaw = cookies.collabextra_live_chat_profile || cookies.collabextra_live_chat_profile_p;
    let cookieProfile = null;
    if (cookieProfileRaw) {
      try {
        const parsed = JSON.parse(cookieProfileRaw);
        const cleanName = sanitizeName(parsed.name);
        const cleanId = typeof parsed.viewerId === "string" && /^[a-zA-Z0-9_-]{8,80}$/.test(parsed.viewerId.trim()) ? parsed.viewerId.trim() : "";
        if (cleanName && cleanId) {
          cookieProfile = {
            viewerId: cleanId,
            name: cleanName,
            locked: true,
            savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now()
          };
        }
      } catch {
      }
    }
    const queryViewerId = typeof req.query.viewerId === "string" && /^[a-zA-Z0-9_-]{8,80}$/.test(req.query.viewerId.trim()) ? req.query.viewerId.trim() : "";
    const cookieViewerId = cookies.collabextra_live_viewer_id || cookies.collabextra_live_viewer_id_p || "";
    const validCookieVid = /^[a-zA-Z0-9_-]{8,80}$/.test(cookieViewerId) ? cookieViewerId : "";
    const lookupId = cookieProfile?.viewerId || validCookieVid || queryViewerId;
    let found = lookupId ? state.profilesByViewerId[lookupId] || null : null;
    if (!found && lookupId) {
      found = await fetchProfileFromRtdbRest(lookupId);
      if (found) {
        state.profilesByViewerId[lookupId] = found;
        schedulePersistState();
      }
    }
    if (!found && cookieProfile) {
      found = cookieProfile;
      state.profilesByViewerId[cookieProfile.viewerId] = cookieProfile;
      schedulePersistState();
      void syncProfileToRtdbRest(cookieProfile);
    }
    if (found) {
      setProfileResponseCookies(req, res, found);
    }
    res.json({ profile: found });
  });
  app.post("/api/live-chat/profile", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const rawViewerId = typeof req.body?.viewerId === "string" ? req.body.viewerId.trim() : "";
    const viewerId = /^[a-zA-Z0-9_-]{8,80}$/.test(rawViewerId) ? rawViewerId : "";
    const name = sanitizeName(req.body?.name);
    if (!viewerId || !name) {
      res.status(400).json({ error: "Valid viewerId and display name are required." });
      return;
    }
    if (containsBlockedProfanity(name)) {
      res.status(400).json({ error: "Display name contains blocked words." });
      return;
    }
    const existing = state.profilesByViewerId[viewerId];
    const profile = existing ? existing : {
      viewerId,
      name,
      locked: true,
      savedAt: typeof req.body?.savedAt === "number" && Number.isFinite(req.body.savedAt) ? req.body.savedAt : Date.now()
    };
    if (!existing) {
      state.profilesByViewerId[viewerId] = profile;
      persistStateNow();
      void syncProfileToRtdbRest(profile);
    }
    setProfileResponseCookies(req, res, profile);
    res.json({ ok: true, profile });
  });
  app.post("/api/live-chat/telegram-webhook", (req, res) => {
    const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
    if (expectedSecret) {
      const provided = String(req.headers["x-telegram-bot-api-secret-token"] || "").trim();
      if (!provided || !constantTimeHashEqual(provided, expectedSecret)) {
        res.status(403).json({ error: "Invalid webhook secret" });
        return;
      }
    }
    handleIncomingTelegramUpdate(
      req.body
    );
    res.json({ ok: true });
  });
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var HOST = "0.0.0.0";
var DEFAULT_EDGE_UA = "Mozilla/5.0 (Windows NT 10.0; Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
function parseMpdUrlConfig(envUrl, fallbackUrl) {
  const trimmedEnv = envUrl?.trim();
  const [fallbackWithoutQuery = ""] = fallbackUrl.split("?");
  const fallbackBaseDir = fallbackWithoutQuery.replace(/[^/]+$/, "");
  let raw = trimmedEnv || fallbackUrl;
  if (trimmedEnv && !/^https?:\/\//i.test(trimmedEnv)) {
    const cleanToken = trimmedEnv.replace(/^\?/, "");
    raw = `${fallbackBaseDir}manifest.mpd?${cleanToken}`;
  }
  const [withoutQuery = "", query = ""] = raw.split("?");
  const baseDir = withoutQuery.replace(/[^/]+$/, "") || fallbackBaseDir;
  const hdntlMatch = query.match(/(?:^|&)(hdntl=[^&]+)/i);
  const hdntsMatch = query.match(/(?:^|&)(hdnts=[^&]+)/i);
  const authQuery = hdntlMatch ? `?${hdntlMatch[1]}` : hdntsMatch ? `?${hdntsMatch[1]}` : query ? `?${query}` : "";
  let upstreamUa = DEFAULT_EDGE_UA;
  try {
    const parsed = new URL(raw);
    const qUa = parsed.searchParams.get("ua")?.trim();
    if (qUa) {
      upstreamUa = qUa;
    }
  } catch {
  }
  return { baseDir, manifestUrl: raw, authQuery, upstreamUa };
}
function parseKeyBuffer(envKey, fallbackHex) {
  const raw = envKey && envKey.trim() || fallbackHex;
  const keyPart = raw.includes(":") ? raw.split(":").pop() || fallbackHex : raw;
  const clean = keyPart.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length !== 32) {
    return Buffer.from(fallbackHex.replace(/[^0-9a-fA-F]/g, ""), "hex");
  }
  return Buffer.from(clean, "hex");
}
var cam1Source = parseMpdUrlConfig(
  process.env.STREAM_CAM1_MPD_URL,
  "https://absp-live.akamaized.net/dash/live/2099522/pbbcollaballaccesslivestream/manifest.mpd?hdntl=exp=1796828814~acl=%2f*~id=7eb558eb-431c-4f7d-80dc-6ab7275f4d37~data=hdntl~hmac=9a9dc7fbd89b0d4b8cf2724be2caf7662df5deb141691b5654b48338925530ae&app_bundle=&app_name=iwant&app_store_url=&channel_name=PBBCollab30Extra&conparid=09f9149f-acaa-42ca-a18f-5e2735f5de6a&contentType=Live&content_id=09f9149f-acaa-42ca-a18f-5e2735f5de6a&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=26933c94-3800-59c8-895d-0c0c0be9101a&dnt=0&dur=50400&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=7eb558eb-431c-4f7d-80dc-6ab7275f4d37&title=PBBCollab30Extra&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%3B%20rv%3A161.0%29%20Gecko%2F20100101%20Firefox%2F161.0&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F09f9149f-acaa-42ca-a18f-5e2735f5de6a&us_privacy=1---&sentinel=awake"
);
var cam2Source = parseMpdUrlConfig(
  process.env.STREAM_CAM2_MPD_URL,
  "https://absp-live.akamaized.net/dash/live/2099522/pinoybigbrothercollabedition30live/manifest.mpd?hdntl=exp=1796219123~acl=%2f*~id=33b3e72b-1d93-4a3d-a781-f0524796fcbf~data=hdntl~hmac=6ef999e3bb6d3369045dae8f218d737baf9906bfd7a94825ec423797919e0704&app_bundle=&app_name=iwant&app_store_url=&channel_name=PinoyBigBrotherCollabEdition30LIVE&conparid=54bbba0c-ada2-41ec-ba51-05e6de5e8305&contentType=Live&content_id=54bbba0c-ada2-41ec-ba51-05e6de5e8305&content_livestream=1&content_producer_name=ABS-CBN&coppa=0&did=84aae97e-4a82-587a-aac0-442f2e8e557a&dnt=0&dur=0&gdpr=0&gdpr_consent=0&genre=Reality&ifa_type=PPID&language=fil&lmt=0&network_name=ABS-CBN&pmxd=%7B%7BPOD_MAX_DUR_MILLIS%7D%7D&rating=PG&sid=33b3e72b-1d93-4a3d-a781-f0524796fcbf&title=PinoyBigBrotherCollabEdition30LIVE&ua=Mozilla%2F5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%3B%20rv%3A161.0%29%20Gecko%2F20100101%20Firefox%2F161.0&url=https%3A%2F%2Fwww.iwanttfc.com%2Fcontent%2F54bbba0c-ada2-41ec-ba51-05e6de5e8305&us_privacy=1---&sentinel=awake"
);
var cam3Source = parseMpdUrlConfig(
  process.env.STREAM_CAM3_MPD_URL,
  "https://abslive.akamaized.net/dash/live/2027618/pbbhousetalk/manifest.mpd"
);
var LIVE_SPECS = {
  "1": {
    camId: "1",
    label: "PBB EXTRA STREAM 1",
    baseDir: cam1Source.baseDir,
    manifestUrl: cam1Source.manifestUrl,
    authQuery: cam1Source.authQuery,
    cookieHeader: "",
    upstreamUa: cam1Source.upstreamUa,
    keyBuf: parseKeyBuffer(process.env.STREAM_CAM1_KEY, "39876c3c4f32a11dee56078febbb67dd"),
    videoPrefix: "manifest_",
    audioMediaPattern: "manifest_audio_$Number$.mp4",
    audioInitFile: "manifest_audio_init.mp4",
    timescale: 9e4,
    segmentDuration: 360360,
    audioTimescale: 48e3,
    audioDuration: 192192,
    availStart: "2026-12-07T01:24:46.000Z",
    p2StartNum: 1796606680,
    periodStartSec: 1796606686,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    lastRolloverScanAtMs: 0,
    last404ResyncAtMs: 0,
    lastUpstreamStatus: 0,
    needsResync: false,
    syncPromise: null
  },
  "2": (() => {
    const cam2Cookie = (process.env.STREAM_CAM2_COOKIE || "").trim();
    const cam2CookieHdntl = cam2Cookie.match(/(?:^|;\s*)(hdntl=[^;\s]+)/i)?.[1] || "";
    return {
      camId: "2",
      label: "PRIME TIME",
      baseDir: cam2Source.baseDir,
      manifestUrl: cam2Source.manifestUrl,
      authQuery: cam2CookieHdntl ? `?${cam2CookieHdntl}` : cam2Source.authQuery,
      cookieHeader: cam2Cookie,
      upstreamUa: cam2Source.upstreamUa,
      keyBuf: parseKeyBuffer(process.env.STREAM_CAM2_KEY, "f5e17f169ff05ea40c5d3f065f523942"),
      videoPrefix: "manifest",
      audioMediaPattern: "manifest_audio_$Number$.mp4",
      audioInitFile: "manifest_audio_init.mp4",
      timescale: 9e4,
      segmentDuration: 360360,
      audioTimescale: 48e3,
      audioDuration: 192192,
      availStart: "2026-12-02T10:16:24.000Z",
      p2StartNum: 1796206579,
      periodStartSec: 1796206584,
      clockOffsetMs: 0,
      verifiedAtMs: 0,
      lastRolloverScanAtMs: 0,
      last404ResyncAtMs: 0,
      lastUpstreamStatus: 0,
      needsResync: false,
      syncPromise: null
    };
  })(),
  "3": {
    camId: "3",
    label: "PBB HOUSE TALK",
    baseDir: cam3Source.baseDir,
    manifestUrl: cam3Source.manifestUrl,
    authQuery: cam3Source.authQuery,
    cookieHeader: "",
    upstreamUa: cam3Source.upstreamUa,
    keyBuf: parseKeyBuffer(
      process.env.STREAM_CAM3_KEY || process.env.STREAM_CAM1_KEY,
      "39876c3c4f32a11dee56078febbb67dd"
    ),
    videoPrefix: "manifest_",
    audioMediaPattern: "manifest_audio_$Number$.mp4",
    audioInitFile: "manifest_audio_init.mp4",
    timescale: 9e4,
    segmentDuration: 360360,
    audioTimescale: 48e3,
    audioDuration: 192192,
    availStart: "2026-12-07T01:36:28.000Z",
    p2StartNum: 1796607382,
    periodStartSec: 1796607388,
    clockOffsetMs: 0,
    verifiedAtMs: 0,
    lastRolloverScanAtMs: 0,
    last404ResyncAtMs: 0,
    lastUpstreamStatus: 0,
    needsResync: false,
    syncPromise: null
  }
};
var ALLOWED_DASH_FILE_RE = /^(manifest\.mpd|manifest_?(?:1080p|720p|480p|360p|180p|audio)_(?:init|\d+)\.mp4)$/;
function appendStreamQuery(baseUrl, authQuery, extraParams = "") {
  const base = baseUrl.split("?")[0];
  const q = authQuery.replace(/^\?/, "");
  const extra = extraParams.replace(/^[?&]/, "");
  const parts = [q, extra].filter(Boolean);
  return parts.length > 0 ? `${base}?${parts.join("&")}` : base;
}
function buildUpstreamHeaders(spec, extraHeaders) {
  const headers = {
    "User-Agent": spec.upstreamUa || DEFAULT_EDGE_UA
  };
  if (spec.camId === "1" || spec.camId === "2" || spec.manifestUrl.includes("iwanttfc")) {
    headers.Origin = "https://www.iwanttfc.com";
    headers.Referer = "https://www.iwanttfc.com/";
  }
  if (spec.cookieHeader) {
    headers.Cookie = spec.cookieHeader;
  }
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  return headers;
}
function captureAkamaiCookies(spec, res) {
  const hdrs = res.headers;
  const setCookies = typeof hdrs.getSetCookie === "function" ? hdrs.getSetCookie() : res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : [];
  for (const rawCookie of setCookies) {
    const hdntlPair = rawCookie.split(";")[0]?.trim();
    if (!hdntlPair) continue;
    if (/^hdntl=/i.test(hdntlPair)) {
      spec.cookieHeader = hdntlPair;
      spec.authQuery = `?${hdntlPair}`;
    }
  }
}
function readAscii4(u8, off) {
  return String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
}
function writeAscii4(u8, off, text) {
  for (let i = 0; i < 4; i += 1) {
    u8[off + i] = text.charCodeAt(i);
  }
}
function getTrakHandlerType(u8, start, end) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = start;
  while (off + 8 <= end) {
    let sz = view.getUint32(off, false);
    const tp = readAscii4(u8, off + 4);
    if (sz === 0) sz = end - off;
    if (sz < 8 || off + sz > end) break;
    if (tp === "mdia") {
      let mOff = off + 8;
      while (mOff + 8 <= off + sz) {
        let mSz = view.getUint32(mOff, false);
        const mTp = readAscii4(u8, mOff + 4);
        if (mSz === 0) mSz = off + sz - mOff;
        if (mSz < 8 || mOff + mSz > off + sz) break;
        if (mTp === "hdlr" && mOff + 20 <= off + sz) {
          return readAscii4(u8, mOff + 16);
        }
        mOff += mSz;
      }
    }
    off += sz;
  }
  return null;
}
function getTrakId(u8, start, end) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = start;
  while (off + 8 <= end) {
    let sz = view.getUint32(off, false);
    const tp = readAscii4(u8, off + 4);
    if (sz === 0) sz = end - off;
    if (sz < 8 || off + sz > end) break;
    if (tp === "tkhd" && off + 32 <= end) {
      const ver = u8[off + 8];
      return view.getUint32(off + (ver === 0 ? 20 : 28), false);
    }
    off += sz;
  }
  return null;
}
function cleanMp4InitInPlace(u8) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const removedTrackIds = /* @__PURE__ */ new Set();
  const walk = (start, end) => {
    let off = start;
    while (off + 8 <= end) {
      let sz = view.getUint32(off, false);
      const tp = readAscii4(u8, off + 4);
      if (sz === 0) sz = end - off;
      if (sz < 8 || off + sz > end) break;
      if (tp === "pssh" || tp === "sinf") {
        writeAscii4(u8, off + 4, "free");
        u8.fill(0, off + 8, off + sz);
      } else if (tp === "trak") {
        const handler = getTrakHandlerType(u8, off + 8, off + sz);
        if (handler && handler !== "vide" && handler !== "soun") {
          const trackId = getTrakId(u8, off + 8, off + sz);
          if (trackId !== null) {
            removedTrackIds.add(trackId);
          }
          writeAscii4(u8, off + 4, "free");
          u8.fill(0, off + 8, off + sz);
        } else {
          walk(off + 8, off + sz);
        }
      } else if (tp === "trex" && off + 16 <= end) {
        const trackId = view.getUint32(off + 12, false);
        if (removedTrackIds.has(trackId)) {
          writeAscii4(u8, off + 4, "free");
          u8.fill(0, off + 8, off + sz);
        }
      } else if (tp === "encv") {
        writeAscii4(u8, off + 4, "avc1");
        walk(off + 86, off + sz);
      } else if (tp === "enca") {
        writeAscii4(u8, off + 4, "mp4a");
        walk(off + 36, off + sz);
      } else if (tp === "stsd") {
        walk(off + 16, off + sz);
      } else if (tp === "moov" || tp === "mvex" || tp === "mdia" || tp === "minf" || tp === "stbl") {
        walk(off + 8, off + sz);
      }
      off += sz;
    }
  };
  walk(0, u8.byteLength);
  return u8;
}
function decryptMp4SegmentInPlace(u8, keyBuf) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = 0;
  while (off + 8 <= u8.byteLength) {
    let sz = view.getUint32(off, false);
    const tp = readAscii4(u8, off + 4);
    if (sz === 0) sz = u8.byteLength - off;
    if (sz < 8 || off + sz > u8.byteLength) break;
    if (tp === "moov") {
      cleanMp4InitInPlace(u8.subarray(off, off + sz));
    } else if (tp === "moof") {
      const moofOff = off;
      const moofEnd = off + sz;
      const trafs = [];
      let p = moofOff + 8;
      while (p + 8 <= moofEnd) {
        let bsz = view.getUint32(p, false);
        const btp = readAscii4(u8, p + 4);
        if (bsz === 0) bsz = moofEnd - p;
        if (bsz < 8 || p + bsz > moofEnd) break;
        if (btp === "pssh") {
          writeAscii4(u8, p + 4, "free");
          u8.fill(0, p + 8, p + bsz);
        } else if (btp === "traf") {
          let defSize = 0;
          let trunBox = null;
          let sencBox = null;
          let q = p + 8;
          const trafEnd = p + bsz;
          while (q + 8 <= trafEnd) {
            let csz = view.getUint32(q, false);
            const ctp = readAscii4(u8, q + 4);
            if (csz === 0) csz = trafEnd - q;
            if (csz < 8 || q + csz > trafEnd) break;
            if (ctp === "tfhd") {
              const fl = view.getUint32(q + 8, false) & 16777215;
              let r = q + 16;
              if (fl & 1) r += 8;
              if (fl & 2) r += 4;
              if (fl & 8) r += 4;
              if ((fl & 16) !== 0 && r + 4 <= q + csz) {
                defSize = view.getUint32(r, false);
              }
            } else if (ctp === "trun") {
              trunBox = { offset: q, size: csz };
            } else if (ctp === "senc") {
              sencBox = { offset: q, size: csz };
            } else if (ctp === "pssh" || ctp === "saio" || ctp === "saiz" || ctp === "sbgp" || ctp === "sgpd") {
              writeAscii4(u8, q + 4, "free");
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
        const trunFlags = view.getUint32(trunBox.offset + 8, false) & 16777215;
        const sampleCount = view.getUint32(trunBox.offset + 12, false);
        let tPos = trunBox.offset + 16;
        let dataOffset = 0;
        if (trunFlags & 1) {
          dataOffset = view.getInt32(tPos, false);
          tPos += 4;
        }
        if (trunFlags & 4) {
          tPos += 4;
        }
        const sampleSizes = new Uint32Array(sampleCount);
        const trunEnd = trunBox.offset + trunBox.size;
        for (let i = 0; i < sampleCount; i += 1) {
          if (trunFlags & 256) tPos += 4;
          if (trunFlags & 512) {
            if (tPos + 4 > trunEnd) break;
            sampleSizes[i] = view.getUint32(tPos, false);
            tPos += 4;
          } else {
            sampleSizes[i] = defSize;
          }
          if (trunFlags & 1024) tPos += 4;
          if (trunFlags & 2048) tPos += 4;
        }
        const sencFlags = view.getUint32(sencBox.offset + 8, false) & 16777215;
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
          if (sencFlags & 2) {
            if (sPos + 2 > sencEnd) break;
            const subCount = view.getUint16(sPos, false);
            sPos += 2;
            let subCursor = mediaCursor;
            const ranges = [];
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
              const decipher = crypto2.createDecipheriv("aes-128-ctr", keyBuf, iv);
              for (const range of ranges) {
                const dec = decipher.update(u8.subarray(range.start, range.start + range.len));
                u8.set(dec, range.start);
              }
              decipher.final();
            }
          } else if (sampleSize > 0 && mediaCursor + sampleSize <= u8.byteLength) {
            const decipher = crypto2.createDecipheriv("aes-128-ctr", keyBuf, iv);
            const dec = decipher.update(u8.subarray(mediaCursor, mediaCursor + sampleSize));
            u8.set(dec, mediaCursor);
            decipher.final();
          }
          mediaCursor += sampleSize;
        }
        writeAscii4(u8, sencBox.offset + 4, "free");
        u8.fill(0, sencBox.offset + 8, sencBox.offset + sencBox.size);
      }
    }
    off += sz;
  }
  return u8;
}
function parseIsoDurationToSec(isoDur) {
  const match = isoDur.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!match) return 0;
  const h = Number.parseFloat(match[1] || "0");
  const m = Number.parseFloat(match[2] || "0");
  const s = Number.parseFloat(match[3] || "0");
  return h * 3600 + m * 60 + s;
}
async function probeEdgeManifest(spec) {
  try {
    const targetUrl = spec.cookieHeader ? appendStreamQuery(`${spec.baseDir}manifest.mpd`, spec.authQuery) : spec.manifestUrl || appendStreamQuery(`${spec.baseDir}manifest.mpd`, spec.authQuery);
    const cleanMpdUrl = appendStreamQuery(`${spec.baseDir}manifest.mpd`, spec.authQuery);
    let res = await fetch(targetUrl, {
      method: "GET",
      headers: buildUpstreamHeaders(spec),
      signal: AbortSignal.timeout(5e3)
    });
    captureAkamaiCookies(spec, res);
    if ((res.status === 401 || res.status === 403) && cleanMpdUrl !== targetUrl) {
      res = await fetch(cleanMpdUrl, {
        method: "GET",
        headers: buildUpstreamHeaders(spec),
        signal: AbortSignal.timeout(5e3)
      });
      captureAkamaiCookies(spec, res);
    }
    if (res.status === 401 || res.status === 403) {
      res = await fetch(cleanMpdUrl, {
        method: "GET",
        headers: { "User-Agent": spec.upstreamUa || DEFAULT_EDGE_UA },
        signal: AbortSignal.timeout(5e3)
      });
      captureAkamaiCookies(spec, res);
    }
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const xml = await res.text();
    const dtStr = res.headers.get("date") || "";
    const dtMs = dtStr ? Date.parse(dtStr) : 0;
    if (dtMs > 0) {
      spec.clockOffsetMs = dtMs - Date.now();
    }
    if (res.url) {
      try {
        const finalUrl = new URL(res.url);
        const hdntl = finalUrl.searchParams.get("hdntl");
        if (hdntl) {
          spec.authQuery = `?hdntl=${hdntl}`;
        }
        spec.baseDir = `${finalUrl.origin}${finalUrl.pathname.replace(/[^/]+$/, "")}`;
      } catch {
      }
    }
    const availMatch = xml.match(/availabilityStartTime="([^"]+)"/i);
    const periods = [...xml.matchAll(/<Period\b([^>]*)>([\s\S]*?)<\/Period>/gi)];
    const activePeriod = periods.length > 0 ? periods[periods.length - 1] : null;
    if (activePeriod) {
      const periodAttrs = activePeriod[1] || "";
      const periodBody = activePeriod[2] || "";
      const periodStartMatch = periodAttrs.match(/\bstart="([^"]+)"/i);
      const availMs = availMatch ? Date.parse(availMatch[1]) : 0;
      const periodOffsetSec = periodStartMatch ? parseIsoDurationToSec(periodStartMatch[1]) : 0;
      if (availMs > 0) {
        spec.availStart = availMatch[1];
        spec.periodStartSec = Math.round(availMs / 1e3 + periodOffsetSec);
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
        if (vBody.includes("manifest_360p") || vBody.includes("manifest_720p") || vBody.includes("manifest_1080p")) {
          spec.videoPrefix = "manifest_";
        } else if (vBody.includes("manifest360p") || vBody.includes("manifest720p") || vBody.includes("manifest1080p")) {
          spec.videoPrefix = "manifest";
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
        if (aMediaMatch) spec.audioMediaPattern = aMediaMatch[1].split("?")[0];
        if (aInitMatch) spec.audioInitFile = aInitMatch[1].split("?")[0];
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
async function probeEdgeInitTiming(spec) {
  try {
    const url = appendStreamQuery(
      `${spec.baseDir}${spec.videoPrefix}360p_init.mp4`,
      spec.authQuery,
      `_cb=${Date.now()}`
    );
    let res = await fetch(url, {
      method: "GET",
      headers: buildUpstreamHeaders(spec),
      signal: AbortSignal.timeout(4500)
    });
    captureAkamaiCookies(spec, res);
    if ((res.status === 401 || res.status === 403) && spec.cookieHeader) {
      spec.cookieHeader = "";
      res = await fetch(url, {
        method: "GET",
        headers: buildUpstreamHeaders(spec),
        signal: AbortSignal.timeout(4500)
      });
      captureAkamaiCookies(spec, res);
    }
    if (res.status === 401 || res.status === 403) {
      res = await fetch(url, {
        method: "GET",
        headers: { "User-Agent": spec.upstreamUa || DEFAULT_EDGE_UA },
        signal: AbortSignal.timeout(4500)
      });
      captureAkamaiCookies(spec, res);
    }
    if (!res.ok) {
      return {
        initSec: 0,
        srvNowSec: Math.floor((Date.now() + spec.clockOffsetMs) / 1e3),
        clockOffsetMs: spec.clockOffsetMs,
        status: res.status
      };
    }
    await res.arrayBuffer();
    const lmStr = res.headers.get("last-modified") || "";
    const dtStr = res.headers.get("date") || "";
    const lmMs = lmStr ? Date.parse(lmStr) : 0;
    const dtMs = dtStr ? Date.parse(dtStr) : Date.now();
    const validSrvMs = dtMs > 0 ? dtMs : Date.now();
    const initSec = lmMs > 0 ? Math.floor(lmMs / 1e3) : Math.floor(Date.parse(spec.availStart) / 1e3);
    return {
      initSec,
      srvNowSec: Math.floor(validSrvMs / 1e3),
      clockOffsetMs: validSrvMs - Date.now(),
      status: 200
    };
  } catch {
    return {
      initSec: 0,
      srvNowSec: Math.floor((Date.now() + spec.clockOffsetMs) / 1e3),
      clockOffsetMs: spec.clockOffsetMs,
      status: 502
    };
  }
}
async function probeEdgeSegmentSidx(spec, segNum) {
  if (!Number.isFinite(segNum) || segNum <= 0) return null;
  try {
    const url = appendStreamQuery(
      `${spec.baseDir}${spec.videoPrefix}360p_${segNum}.mp4`,
      spec.authQuery
    );
    const res = await fetch(url, {
      method: "GET",
      headers: buildUpstreamHeaders(spec, { Range: "bytes=0-255" }),
      signal: AbortSignal.timeout(3e3)
    });
    captureAkamaiCookies(spec, res);
    if (!res.ok) return null;
    const u8 = new Uint8Array(await res.arrayBuffer());
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let off = 0;
    while (off + 8 <= u8.byteLength) {
      const sz = dv.getUint32(off, false);
      const tp = readAscii4(u8, off + 4);
      if (tp === "sidx" && off + 24 <= u8.byteLength) {
        const ver = u8[off + 8];
        const ept = ver === 0 ? dv.getUint32(off + 20, false) : off + 28 <= u8.byteLength ? dv.getUint32(off + 20, false) * 4294967296 + dv.getUint32(off + 24, false) : 3003;
        const segIdx = Math.max(0, Math.round((ept - 3003) / 360360));
        const startNum = segNum - segIdx;
        const lmStr = res.headers.get("last-modified") || "";
        const dtStr = res.headers.get("date") || "";
        const lmMs = lmStr ? Date.parse(lmStr) : 0;
        const dtMs = dtStr ? Date.parse(dtStr) : 0;
        const periodStartSec = lmMs > 0 ? Math.round(lmMs / 1e3 - segIdx * 4.004) : startNum + 5;
        const clockOffsetMs = dtMs > 0 ? dtMs - Date.now() : 0;
        return { startNum, periodStartSec, clockOffsetMs };
      }
      if (sz < 8) break;
      off += sz;
    }
  } catch {
  }
  return null;
}
function applyDiscoveredPeriod(spec, hit) {
  const keepStable = spec.p2StartNum === hit.startNum && spec.periodStartSec > 0 && hit.periodStartSec > 0 && Math.abs(hit.periodStartSec - spec.periodStartSec) <= 2;
  spec.p2StartNum = hit.startNum;
  spec.periodStartSec = keepStable ? spec.periodStartSec : hit.periodStartSec || spec.periodStartSec || hit.startNum + 6;
  if (Number.isFinite(hit.clockOffsetMs) && hit.clockOffsetMs !== 0) {
    spec.clockOffsetMs = hit.clockOffsetMs;
  }
  spec.verifiedAtMs = Date.now();
  spec.needsResync = false;
  spec.lastUpstreamStatus = 200;
}
async function ensureEdgePeriodSynced(camId, forceRescan = false) {
  const spec = LIVE_SPECS[camId];
  if (!forceRescan && !spec.needsResync && spec.verifiedAtMs > 0 && spec.lastUpstreamStatus !== 401 && spec.lastUpstreamStatus !== 403) {
    return spec;
  }
  if (spec.syncPromise) {
    return spec.syncPromise;
  }
  spec.syncPromise = (async () => {
    try {
      spec.lastUpstreamStatus = 0;
      const manifestProbe = await probeEdgeManifest(spec);
      if (manifestProbe.ok) {
        return spec;
      }
      const init = await probeEdgeInitTiming(spec);
      if (init.status === 401 || init.status === 403) {
        spec.cookieHeader = "";
        spec.verifiedAtMs = 0;
        spec.needsResync = true;
        spec.lastUpstreamStatus = init.status;
        return spec;
      }
      const srvNowSec = init.status === 200 ? init.srvNowSec : Math.floor((Date.now() + spec.clockOffsetMs) / 1e3);
      if (init.status === 200) {
        spec.clockOffsetMs = init.clockOffsetMs;
      }
      if (spec.p2StartNum && spec.periodStartSec) {
        const curEst = spec.p2StartNum + Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / 4.004) - 3);
        const curHit = await probeEdgeSegmentSidx(spec, curEst) || (await Promise.all([curEst - 3, curEst + 2].map((s) => probeEdgeSegmentSidx(spec, s)))).find(
          Boolean
        );
        if (curHit) {
          applyDiscoveredPeriod(spec, curHit);
          return spec;
        }
      }
      if (init.status === 200 && init.initSec > 0) {
        const elapsed = Math.max(0, srvNowSec - init.initSec);
        const estFromInit = init.initSec - 1 + Math.max(0, Math.floor(elapsed / 4.004) - 3);
        const initHit = await probeEdgeSegmentSidx(spec, estFromInit) || (await Promise.all(
          [estFromInit - 3, estFromInit - 8, estFromInit + 2].map(
            (s) => probeEdgeSegmentSidx(spec, s)
          )
        )).find(Boolean);
        if (initHit) {
          applyDiscoveredPeriod(spec, initHit);
          return spec;
        }
      }
      if (Date.now() - spec.lastRolloverScanAtMs >= 15e3) {
        spec.lastRolloverScanAtMs = Date.now();
        const coarseCandidates = [];
        const seen = /* @__PURE__ */ new Set();
        const anchorOffset = spec.camId === "1" ? 6 : 5;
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
        const fineCandidates = [];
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
function buildDecryptedLiveMpdXml(spec) {
  const pubIso = new Date(Date.now() + spec.clockOffsetMs).toISOString();
  const periodStartSec = spec.periodStartSec || Math.floor(Date.parse(spec.availStart) / 1e3);
  const periodStartIso = new Date(periodStartSec * 1e3).toISOString();
  const videoReps = spec.videoPrefix === "manifest" ? `      <Representation id="1" width="1920" height="1080" bandwidth="4000000" codecs="avc1.4d4029">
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
      </Representation>` : `      <Representation id="1" width="1920" height="1080" bandwidth="4000000" codecs="avc1.4d4028">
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
var segmentCaches = {
  "1": /* @__PURE__ */ new Map(),
  "2": /* @__PURE__ */ new Map(),
  "3": /* @__PURE__ */ new Map()
};
var inflightSegments = /* @__PURE__ */ new Map();
var MAX_CACHED_SEGMENTS_PER_CAM = 128;
function getCachedSegment(camId, cacheKey) {
  const cache = segmentCaches[camId];
  const entry = cache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > 6e4) {
    cache.delete(cacheKey);
    return null;
  }
  cache.delete(cacheKey);
  cache.set(cacheKey, entry);
  return entry;
}
function setCachedSegment(camId, cacheKey, value) {
  const cache = segmentCaches[camId];
  if (cache.size >= MAX_CACHED_SEGMENTS_PER_CAM) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(cacheKey, value);
}
async function fetchAndDecryptSegment(spec, fileName, allowPrefetchNext = true) {
  const isInit = fileName.endsWith("_init.mp4");
  const cacheKey = `${spec.camId}:${fileName}`;
  const scheduleNextSegmentWarmup = () => {
    if (!allowPrefetchNext || isInit) return;
    const m = fileName.match(/^(.+_)(\d+)\.mp4$/);
    if (!m) return;
    const requestedNum = Number.parseInt(m[2], 10);
    if (!Number.isFinite(requestedNum) || requestedNum <= 0) return;
    const segDurSec = spec.timescale > 0 ? spec.segmentDuration / spec.timescale : 4.004;
    const srvNowSec = Math.floor((Date.now() + spec.clockOffsetMs) / 1e3);
    const expectedLiveNum = spec.p2StartNum + Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / segDurSec));
    const nextNum = requestedNum + 1;
    if (nextNum > expectedLiveNum - 1) return;
    const nextFileName = `${m[1]}${nextNum}.mp4`;
    const nextCacheKey = `${spec.camId}:${nextFileName}`;
    if (getCachedSegment(spec.camId, nextCacheKey) || inflightSegments.has(nextCacheKey)) {
      return;
    }
    void fetchAndDecryptSegment(spec, nextFileName, false).catch(() => {
    });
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
  const task = (async () => {
    const upstreamUrl = appendStreamQuery(
      `${spec.baseDir}${fileName}`,
      spec.authQuery,
      isInit ? `_cb=${Date.now()}` : ""
    );
    const maxAttempts = 3;
    let lastStatus = 502;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await fetch(upstreamUrl, {
          method: "GET",
          headers: buildUpstreamHeaders(spec),
          signal: AbortSignal.timeout(1e4)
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
            const srvNowSec = Math.floor((Date.now() + spec.clockOffsetMs) / 1e3);
            const expectedLiveNum = spec.p2StartNum + Math.max(0, Math.floor((srvNowSec - spec.periodStartSec) / segDurSec));
            const now = Date.now();
            if (requestedNum > 0 && requestedNum <= expectedLiveNum - 3 && now - spec.last404ResyncAtMs >= 1e4) {
              spec.last404ResyncAtMs = now;
              spec.needsResync = true;
              spec.verifiedAtMs = 0;
            }
          }
          if (res.status === 401 || res.status === 403) {
            spec.cookieHeader = "";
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
        const contentType = fileName.includes("audio") ? "audio/mp4" : "video/mp4";
        if (!isInit) {
          setCachedSegment(spec.camId, cacheKey, {
            data: raw,
            contentType,
            cachedAt: Date.now()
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
var VIDEO_VIEWS_FILE = "/tmp/collabextra-video-views.json";
function loadServerVideoViews() {
  try {
    if (!fs2.existsSync(VIDEO_VIEWS_FILE)) return {};
    const raw = fs2.readFileSync(VIDEO_VIEWS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    const normalized = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
        normalized[key] = Math.floor(val);
      }
    }
    return normalized;
  } catch {
    return {};
  }
}
function saveServerVideoViews(counts) {
  try {
    fs2.writeFileSync(VIDEO_VIEWS_FILE, JSON.stringify(counts), "utf-8");
  } catch {
  }
}
var serverVideoViews = loadServerVideoViews();
var DEFAULT_SHARE_KEY_SEED = "collabextra:share:default-key:v1";
var SHARE_SECRET_FILE = "/tmp/collabextra-share-secret.key";
var SHARE_LINKS_FILE = "/tmp/collabextra-share-links.json";
var MAX_STORED_SHARE_LINKS = 5e3;
function loadOrCreateShareSecret() {
  const envSecret = process.env.SHARE_LINK_SECRET?.trim();
  if (envSecret) {
    return crypto2.createHash("sha256").update(envSecret).digest();
  }
  return crypto2.createHash("sha256").update(DEFAULT_SHARE_KEY_SEED).digest();
}
function loadLegacyTmpShareSecret() {
  try {
    if (fs2.existsSync(SHARE_SECRET_FILE)) {
      const hex = fs2.readFileSync(SHARE_SECRET_FILE, "utf-8").trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        return Buffer.from(hex, "hex");
      }
    }
  } catch {
  }
  return null;
}
var SHARE_LINK_SECRET_BUF = loadOrCreateShareSecret();
var LEGACY_TMP_SHARE_SECRET_BUF = loadLegacyTmpShareSecret();
var LIVE_THUMBNAILS_DIR = "/tmp/collabextra-live-thumbnails";
var MAX_LIVE_THUMBNAIL_BYTES = 750 * 1024;
var MAX_STORED_SHARE_SNAPSHOTS = 500;
var serverLiveThumbnails = /* @__PURE__ */ new Map();
var serverShareSnapshots = /* @__PURE__ */ new Map();
function isValidLiveCatalogStreamId(streamId) {
  return INITIAL_LIVE_STREAMS.some((s) => s.id === streamId && Boolean(s.isLive));
}
function decodeAndValidateLiveThumbnailDataUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === "image/png" ? "image/png" : rawMime === "image/webp" ? "image/webp" : "image/jpeg";
  const data = Buffer.from(match[2], "base64");
  if (data.length < 64 || data.length > MAX_LIVE_THUMBNAIL_BYTES) {
    return null;
  }
  const isJpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
  const isPng = data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71;
  const isWebp = data.length >= 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP";
  if (mimeType === "image/jpeg" && !isJpeg) return null;
  if (mimeType === "image/png" && !isPng) return null;
  if (mimeType === "image/webp" && !isWebp) return null;
  return { mimeType, data };
}
function ensureLiveThumbnailsDir() {
  try {
    if (!fs2.existsSync(LIVE_THUMBNAILS_DIR)) {
      fs2.mkdirSync(LIVE_THUMBNAILS_DIR, { recursive: true });
    }
  } catch {
  }
}
function loadServerLiveThumbnailsFromDisk() {
  try {
    const indexPath = path.join(LIVE_THUMBNAILS_DIR, "index.json");
    if (!fs2.existsSync(indexPath)) return;
    const raw = fs2.readFileSync(indexPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.channels)) {
      for (const ch of parsed.channels) {
        if (typeof ch.streamId === "string" && isValidLiveCatalogStreamId(ch.streamId) && typeof ch.file === "string" && (ch.mimeType === "image/jpeg" || ch.mimeType === "image/png" || ch.mimeType === "image/webp")) {
          const fullPath = path.join(LIVE_THUMBNAILS_DIR, path.basename(ch.file));
          if (fs2.existsSync(fullPath)) {
            const data = fs2.readFileSync(fullPath);
            if (data.length >= 64 && data.length <= MAX_LIVE_THUMBNAIL_BYTES) {
              serverLiveThumbnails.set(ch.streamId, {
                streamId: ch.streamId,
                mimeType: ch.mimeType,
                data,
                updatedAt: typeof ch.updatedAt === "number" ? ch.updatedAt : Date.now()
              });
            }
          }
        }
      }
    }
    if (Array.isArray(parsed.shares)) {
      for (const sh of parsed.shares.slice(-MAX_STORED_SHARE_SNAPSHOTS)) {
        if (typeof sh.snapId === "string" && /^[a-f0-9]{12,32}$/.test(sh.snapId) && typeof sh.streamId === "string" && isValidLiveCatalogStreamId(sh.streamId) && typeof sh.file === "string" && (sh.mimeType === "image/jpeg" || sh.mimeType === "image/png" || sh.mimeType === "image/webp")) {
          const fullPath = path.join(LIVE_THUMBNAILS_DIR, path.basename(sh.file));
          if (fs2.existsSync(fullPath)) {
            const data = fs2.readFileSync(fullPath);
            if (data.length >= 64 && data.length <= MAX_LIVE_THUMBNAIL_BYTES) {
              serverShareSnapshots.set(sh.snapId, {
                snapId: sh.snapId,
                streamId: sh.streamId,
                mimeType: sh.mimeType,
                data,
                createdAt: typeof sh.createdAt === "number" ? sh.createdAt : Date.now()
              });
            }
          }
        }
      }
    }
  } catch {
  }
}
function persistLiveThumbnailsIndexToDisk() {
  try {
    ensureLiveThumbnailsDir();
    const channels = Array.from(serverLiveThumbnails.values()).map((entry) => {
      const file = `channel-${entry.streamId.replace(/[^a-zA-Z0-9_-]/g, "_")}.img`;
      fs2.writeFileSync(path.join(LIVE_THUMBNAILS_DIR, file), entry.data);
      return {
        streamId: entry.streamId,
        mimeType: entry.mimeType,
        updatedAt: entry.updatedAt,
        file
      };
    });
    const shares = Array.from(serverShareSnapshots.values()).slice(-MAX_STORED_SHARE_SNAPSHOTS).map((entry) => {
      const file = `share-${entry.snapId}.img`;
      const filePath = path.join(LIVE_THUMBNAILS_DIR, file);
      if (!fs2.existsSync(filePath)) {
        fs2.writeFileSync(filePath, entry.data);
      }
      return {
        snapId: entry.snapId,
        streamId: entry.streamId,
        mimeType: entry.mimeType,
        createdAt: entry.createdAt,
        file
      };
    });
    fs2.writeFileSync(
      path.join(LIVE_THUMBNAILS_DIR, "index.json"),
      JSON.stringify({ channels, shares }),
      "utf-8"
    );
  } catch {
  }
}
loadServerLiveThumbnailsFromDisk();
function saveChannelLiveThumbnail(streamId, image) {
  const updatedAt = Date.now();
  const entry = {
    streamId,
    mimeType: image.mimeType,
    data: image.data,
    updatedAt
  };
  serverLiveThumbnails.set(streamId, entry);
  persistLiveThumbnailsIndexToDisk();
  return {
    entry,
    channelUrl: `/api/live-thumbnails/${encodeURIComponent(streamId)}.jpg?v=${updatedAt}`
  };
}
function saveShareLiveSnapshot(streamId, image) {
  const { channelUrl } = saveChannelLiveThumbnail(streamId, image);
  const snapId = crypto2.randomBytes(10).toString("hex");
  if (serverShareSnapshots.size >= MAX_STORED_SHARE_SNAPSHOTS) {
    const oldestKey = serverShareSnapshots.keys().next().value;
    if (oldestKey) {
      serverShareSnapshots.delete(oldestKey);
      try {
        const oldPath = path.join(LIVE_THUMBNAILS_DIR, `share-${oldestKey}.img`);
        if (fs2.existsSync(oldPath)) fs2.unlinkSync(oldPath);
      } catch {
      }
    }
  }
  serverShareSnapshots.set(snapId, {
    snapId,
    streamId,
    mimeType: image.mimeType,
    data: image.data,
    createdAt: Date.now()
  });
  persistLiveThumbnailsIndexToDisk();
  return {
    snapId,
    shareThumbnailUrl: `/api/live-thumbnails/s/${snapId}.jpg`,
    channelThumbnailUrl: channelUrl
  };
}
function getServerLiveThumbnailsUrlMap() {
  const out = {};
  for (const [streamId, entry] of serverLiveThumbnails.entries()) {
    if (isValidLiveCatalogStreamId(streamId)) {
      out[streamId] = `/api/live-thumbnails/${encodeURIComponent(streamId)}.jpg?v=${entry.updatedAt}`;
    }
  }
  return out;
}
function loadServerShareLinks() {
  const map = /* @__PURE__ */ new Map();
  try {
    if (!fs2.existsSync(SHARE_LINKS_FILE)) return map;
    const raw = fs2.readFileSync(SHARE_LINKS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === "object" && typeof item.s === "string" && typeof item.auth === "string" && typeof item.videoId === "string") {
          const rec = item;
          map.set(rec.s, rec);
        }
      }
    }
  } catch {
  }
  return map;
}
function saveServerShareLinks(map) {
  try {
    const entries = Array.from(map.values()).slice(-MAX_STORED_SHARE_LINKS);
    fs2.writeFileSync(SHARE_LINKS_FILE, JSON.stringify(entries), "utf-8");
  } catch {
  }
}
var serverShareLinks = loadServerShareLinks();
function findServerCatalogVideo(videoId) {
  return INITIAL_VIDEOS.find((v) => v.id === videoId) ?? INITIAL_LIVE_STREAMS.find((s) => s.id === videoId) ?? null;
}
function xorSharePayloadWithKeystream(data, secret, nonce) {
  const out = Buffer.alloc(data.length);
  let offset = 0;
  let counter = 0;
  while (offset < data.length) {
    const block = crypto2.createHmac("sha256", secret).update(Buffer.concat([nonce, Buffer.from([counter & 255])])).digest();
    const chunkLen = Math.min(block.length, data.length - offset);
    for (let i = 0; i < chunkLen; i += 1) {
      out[offset + i] = data[offset + i] ^ block[i];
    }
    offset += chunkLen;
    counter += 1;
  }
  return out;
}
function signShareTokenAuth(s, secretBuf = SHARE_LINK_SECRET_BUF) {
  return crypto2.createHmac("sha256", secretBuf).update(`collabextra:share:v1|${s}`).digest("base64url").slice(0, 24);
}
async function captureLiveStreamFrameViaFfmpeg(video) {
  if (!video || !video.isLive || video.isOffline || !video.videoUrl) {
    return null;
  }
  const rawUrl = video.videoUrl.trim();
  const dashMatch = rawUrl.match(/^\/api\/edge-fetch\/(1|2|3)\/manifest\.mpd(?:\?.*)?$/);
  let inputUrl;
  let loopbackHeaders;
  if (dashMatch) {
    inputUrl = `http://127.0.0.1:${PORT}/api/edge-fetch/${dashMatch[1]}/manifest.mpd`;
    loopbackHeaders = `Origin: http://127.0.0.1:${PORT}\r
Referer: http://127.0.0.1:${PORT}/\r
`;
  } else {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" || isDisallowedHostname(parsed.hostname)) {
        return null;
      }
      inputUrl = parsed.toString();
    } catch {
      return null;
    }
  }
  const args = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    ...loopbackHeaders ? ["-headers", loopbackHeaders] : ["-user_agent", DEFAULT_EDGE_UA],
    "-i",
    inputUrl,
    "-frames:v",
    "1",
    "-vf",
    "scale='min(960,iw)':-2",
    "-q:v",
    "4",
    "-f",
    "image2pipe",
    "-vcodec",
    "mjpeg",
    "pipe:1"
  ];
  return new Promise((resolve) => {
    execFile(
      "ffmpeg",
      args,
      {
        encoding: "buffer",
        timeout: 3500,
        maxBuffer: MAX_LIVE_THUMBNAIL_BYTES
      },
      (err, stdout) => {
        if (err || !stdout || !Buffer.isBuffer(stdout)) {
          resolve(null);
          return;
        }
        if (stdout.length < 64 || stdout.length > MAX_LIVE_THUMBNAIL_BYTES || stdout[0] !== 255 || stdout[1] !== 216 || stdout[2] !== 255) {
          resolve(null);
          return;
        }
        resolve({ mimeType: "image/jpeg", data: stdout });
      }
    );
  });
}
async function mintAuthenticatedShareToken(videoId, timestampSeconds, thumbnailDataUrl) {
  const video = findServerCatalogVideo(videoId);
  if (!video) return null;
  const pageType = video.isLive ? "live" : "video";
  const pageCode = video.isLive ? "l" : "v";
  let safeTs = 0;
  if (!video.isLive && typeof timestampSeconds === "number" && Number.isFinite(timestampSeconds)) {
    const floored = Math.floor(timestampSeconds);
    const maxAllowed = video.durationSeconds > 0 ? video.durationSeconds - 1 : Number.MAX_SAFE_INTEGER;
    if (floored >= 1 && floored <= maxAllowed) {
      safeTs = floored;
    }
  }
  let thumbnailId;
  let thumbnailUrl;
  let channelThumbnailUrl;
  if (video.isLive) {
    let decoded = decodeAndValidateLiveThumbnailDataUrl(thumbnailDataUrl);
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
  const nonce = crypto2.randomBytes(10);
  const issuedSec = Math.floor(Date.now() / 1e3);
  const payloadStr = thumbnailId ? `${video.id}|${pageCode}|${safeTs}|${issuedSec}|${thumbnailId}` : `${video.id}|${pageCode}|${safeTs}|${issuedSec}`;
  const payloadBuf = Buffer.from(payloadStr, "utf-8");
  const masked = xorSharePayloadWithKeystream(payloadBuf, SHARE_LINK_SECRET_BUF, nonce);
  const s = Buffer.concat([Buffer.from([1]), nonce, masked]).toString("base64url");
  const auth = signShareTokenAuth(s, SHARE_LINK_SECRET_BUF);
  const record = {
    s,
    auth,
    videoId: video.id,
    pageType,
    timestampSeconds: safeTs > 0 ? safeTs : void 0,
    ...thumbnailId ? { thumbnailId } : {},
    createdAt: Date.now()
  };
  if (serverShareLinks.size >= MAX_STORED_SHARE_LINKS) {
    const oldestKey = serverShareLinks.keys().next().value;
    if (oldestKey) serverShareLinks.delete(oldestKey);
  }
  serverShareLinks.set(s, record);
  saveServerShareLinks(serverShareLinks);
  return { record, thumbnailUrl, channelThumbnailUrl };
}
function verifyAndResolveShareToken(s, auth) {
  if (!/^[A-Za-z0-9_-]{16,180}$/.test(s) || !/^[A-Za-z0-9_-]{16,64}$/.test(auth)) {
    return null;
  }
  const secretCandidates = [SHARE_LINK_SECRET_BUF];
  if (LEGACY_TMP_SHARE_SECRET_BUF && !LEGACY_TMP_SHARE_SECRET_BUF.equals(SHARE_LINK_SECRET_BUF)) {
    secretCandidates.push(LEGACY_TMP_SHARE_SECRET_BUF);
  }
  const matchedSecretBuf = secretCandidates.find(
    (candidate) => constantTimeTokenEqual(auth, signShareTokenAuth(s, candidate))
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
      pageType: verified.isLive ? "live" : "video",
      timestampSeconds: !verified.isLive && typeof existing.timestampSeconds === "number" && existing.timestampSeconds > 0 ? existing.timestampSeconds : void 0,
      thumbnailId: verified.isLive ? existing.thumbnailId : void 0,
      stored: true
    };
  }
  try {
    const raw = Buffer.from(s, "base64url");
    if (raw.length < 15 || raw[0] !== 1) {
      return null;
    }
    const nonce = raw.subarray(1, 11);
    const masked = raw.subarray(11);
    const plain = xorSharePayloadWithKeystream(masked, matchedSecretBuf, nonce).toString(
      "utf-8"
    );
    const parts = plain.split("|");
    if (parts.length !== 4 && parts.length !== 5) return null;
    const [videoId, pageCode, tsStr, issuedStr, rawThumbId] = parts;
    const video = findServerCatalogVideo(videoId);
    if (!video) return null;
    const expectedPageCode = video.isLive ? "l" : "v";
    if (pageCode !== expectedPageCode) return null;
    const issuedSec = Number.parseInt(issuedStr, 10);
    if (!Number.isSafeInteger(issuedSec) || issuedSec <= 0) return null;
    let timestampSeconds;
    if (!video.isLive && tsStr !== "0") {
      const parsedTs = Number.parseInt(tsStr, 10);
      if (!Number.isSafeInteger(parsedTs) || parsedTs < 0 || video.durationSeconds > 0 && parsedTs >= video.durationSeconds) {
        return null;
      }
      if (parsedTs > 0) {
        timestampSeconds = parsedTs;
      }
    }
    const thumbnailId = video.isLive && typeof rawThumbId === "string" && /^[a-f0-9]{12,32}$/.test(rawThumbId) ? rawThumbId : void 0;
    return {
      videoId: video.id,
      pageType: video.isLive ? "live" : "video",
      timestampSeconds,
      thumbnailId,
      stored: false
    };
  } catch {
    return null;
  }
}
var FALLBACK_SHARE_PEPPER = "cx-share-fallback-v1-9c4f2b8a";
function verifyFallbackShareTokenOnServer(s, auth) {
  if (!s.startsWith("c1.") || !/^c1\.[A-Za-z0-9_-]{16,180}$/.test(s) || !/^[A-Za-z0-9_-]{16,64}$/.test(auth)) {
    return null;
  }
  try {
    const expectedAuth = crypto2.createHash("sha256").update(`${FALLBACK_SHARE_PEPPER}|${s}`).digest("base64url").slice(0, 24);
    if (!constantTimeTokenEqual(auth, expectedAuth)) {
      return null;
    }
    const raw = Buffer.from(s.slice(3), "base64url");
    if (raw.length < 12) return null;
    const nonce = raw.subarray(0, 8);
    const masked = raw.subarray(8);
    const keystream = crypto2.createHash("sha256").update(Buffer.concat([Buffer.from(FALLBACK_SHARE_PEPPER, "utf-8"), nonce])).digest();
    const plainBuf = Buffer.alloc(masked.length);
    for (let i = 0; i < masked.length; i += 1) {
      plainBuf[i] = masked[i] ^ keystream[i % keystream.length];
    }
    const parts = plainBuf.toString("utf-8").split("|");
    if (parts.length !== 4) return null;
    const [videoId, pageCode, tsStr] = parts;
    const video = findServerCatalogVideo(videoId);
    if (!video) return null;
    if (pageCode !== (video.isLive ? "l" : "v")) return null;
    const parsedTs = tsStr === "0" ? 0 : Number.parseInt(tsStr, 10);
    return {
      videoId: video.id,
      pageType: video.isLive ? "live" : "video",
      timestampSeconds: !video.isLive && Number.isSafeInteger(parsedTs) && parsedTs > 0 ? parsedTs : void 0
    };
  } catch {
    return null;
  }
}
function getRequestOrigin(req) {
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = forwardedHost || String(req.headers.host || "").trim();
  if (host) {
    const isLocal = host.startsWith("localhost") || host.startsWith("127.0.0.1") || host.startsWith("0.0.0.0");
    const proto = forwardedProto || (isLocal ? "http" : req.protocol || "https");
    return `${proto}://${host}`;
  }
  const envAppUrl = process.env.APP_URL?.trim();
  if (envAppUrl) {
    try {
      return new URL(envAppUrl).origin;
    } catch {
    }
  }
  return "https://collabextra.dpdns.org";
}
function injectSocialMetaTags(html, req) {
  const origin = getRequestOrigin(req);
  const s = typeof req.query.s === "string" ? req.query.s.trim() : "";
  const auth = typeof req.query.auth === "string" ? req.query.auth.trim() : "";
  const rawId = typeof req.query.id === "string" ? req.query.id.trim() : "";
  const rawPage = typeof req.query.page === "string" ? req.query.page.trim() : "";
  let matchedVideo = null;
  let startSeconds;
  let shareThumbnailUrl;
  let page = "welcome";
  if (s && auth) {
    const resolved = verifyAndResolveShareToken(s, auth) ?? verifyFallbackShareTokenOnServer(s, auth);
    if (resolved) {
      matchedVideo = findServerCatalogVideo(resolved.videoId);
      startSeconds = resolved.timestampSeconds;
      if (matchedVideo) {
        page = "watch";
        if (matchedVideo.isLive) {
          const thumbId = "thumbnailId" in resolved && typeof resolved.thumbnailId === "string" ? resolved.thumbnailId : void 0;
          const snap = thumbId ? serverShareSnapshots.get(thumbId) : void 0;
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
      page = "watch";
      const rawT = typeof req.query.t === "string" ? Number.parseInt(req.query.t, 10) : 0;
      if (Number.isSafeInteger(rawT) && rawT > 0) {
        startSeconds = rawT;
      }
    }
  } else if (rawPage === "home" || rawPage === "video" || rawPage === "live" || rawPage === "welcome") {
    page = rawPage;
  }
  const meta = buildPageMetadata({
    page,
    video: matchedVideo,
    origin,
    requestUrl: req.originalUrl,
    startSeconds,
    liveThumbnails: getServerLiveThumbnailsUrlMap(),
    shareThumbnailUrl
  });
  const tagsHtml = `<!-- SEO_META_START -->
    ${renderMetaTagsHtml(meta)}
    <!-- SEO_META_END -->`;
  if (/<!--\s*SEO_META_START\s*-->[\s\S]*?<!--\s*SEO_META_END\s*-->/.test(html)) {
    return html.replace(
      /<!--\s*SEO_META_START\s*-->[\s\S]*?<!--\s*SEO_META_END\s*-->/,
      tagsHtml
    );
  }
  const stripped = html.replace(/<title>[\s\S]*?<\/title>/gi, "").replace(/<meta[^>]+name=["']description["'][^>]*>/gi, "").replace(/<meta[^>]+property=["']og:[^"']+["'][^>]*>/gi, "").replace(/<meta[^>]+name=["']twitter:[^"']+["'][^>]*>/gi, "").replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, "").replace(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, "");
  return stripped.replace(/<\/head>/i, `  ${tagsHtml}
  </head>`);
}
var STREAM_SESSION_TTL_MS = 45e3;
var SERVER_STREAM_SECRET = crypto2.createHash("sha256").update(
  process.env.STREAM_SESSION_SECRET?.trim() || process.env.SHARE_LINK_SECRET?.trim() || process.env.LIVE_CHAT_ADMIN_CODE?.trim() || "collabextra:stream-session:v1"
).digest("hex");
var STREAM_HLS_CHANNELS = {
  hls2: (process.env.STREAM_HLS_2_CHANNEL || "see-nothing").trim().replace(/^@/, "")
};
var dynamicHlsCache = /* @__PURE__ */ new Map();
function runCurlText(url, extraHeaders = []) {
  return new Promise((resolve) => {
    const args = [
      "-sS",
      "-L",
      "--fail-with-body",
      "--max-time",
      "9",
      "-A",
      DEFAULT_EDGE_UA,
      ...extraHeaders.flatMap((h) => ["-H", h]),
      url
    ];
    execFile("curl", args, { timeout: 1e4, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      resolve(stdout);
    });
  });
}
function parseJwtTokenExpMs(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const tok = parsed.searchParams.get("token") || "";
    const parts = tok.split(".");
    if (parts.length >= 2) {
      const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
      const payload = JSON.parse(payloadJson);
      if (typeof payload.exp === "number" && Number.isFinite(payload.exp) && payload.exp > 1e9) {
        return payload.exp * 1e3;
      }
    }
  } catch {
  }
  return Date.now() + 5 * 6e4;
}
async function fetchKickTextWithCurlFallback(url, acceptHeader = "text/html") {
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": DEFAULT_EDGE_UA,
        Accept: acceptHeader
      },
      signal: AbortSignal.timeout(7e3)
    });
    if (res.ok) {
      const txt = await res.text();
      if (txt) return txt;
    }
  } catch {
  }
  return await runCurlText(url, [`Accept: ${acceptHeader}`]) || "";
}
function extractKickChannelIdFromThumbnailUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const m = rawUrl.match(/\/channels\/(\d+)\//i);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function extractKickLiveVodIdFromHtml(html, livestreamId) {
  if (!html) return "";
  if (livestreamId !== null) {
    const idTokens = [
      `\\"id\\":${livestreamId}`,
      `"id":${livestreamId}`
    ];
    for (const token of idTokens) {
      const idx = html.indexOf(token);
      if (idx >= 0) {
        const windowSlice = html.slice(idx, idx + 6e3);
        const vodMatch = windowSlice.match(/\\?"vod_id\\?":\s*\\?"([0-9a-f-]{20,64})\\?"/i);
        if (vodMatch?.[1]) {
          return vodMatch[1];
        }
      }
    }
    const webQueryIdx = html.indexOf(`getChannelLivestream`);
    if (webQueryIdx >= 0) {
      const querySlice = html.slice(webQueryIdx, webQueryIdx + 2e3);
      const webIdMatch = querySlice.match(/\\?"livestream\\?"\s*:\s*\{[\s\S]{0,600}?\\?"id\\?"\s*:\s*\\?"([0-9a-f-]{20,64})\\?"/i);
      if (webIdMatch?.[1]) {
        return webIdMatch[1];
      }
    }
  }
  const genericMatch = html.match(/\\?"vod_id\\?":\s*\\?"([0-9a-f-]{20,64})\\?"/i);
  return genericMatch?.[1] || "";
}
function extractStreamKickMasterFromHtml(html) {
  if (!html) return "";
  let searchPos = 0;
  for (let i = 0; i < 12; i += 1) {
    const idx = html.indexOf("stream.kick.com", searchPos);
    if (idx < 0) break;
    const slice = html.slice(Math.max(0, idx - 16), idx + 512);
    const rawMatch = slice.match(
      /https?:\\?\/\\?\/stream\.kick\.com\/[^"'\s<>\\]+?\/media\/hls\/master\.m3u8(?:\?[^"'\s<>\\]*)?/i
    );
    if (rawMatch?.[0]) {
      return rawMatch[0].replace(/\\\//g, "/");
    }
    searchPos = idx + 15;
  }
  return "";
}
async function fetchKickMasterAndVerifyFirstChild(masterUrl, originHeader, requireChildSegments = false) {
  const headers = {
    Origin: originHeader,
    Referer: `${originHeader}/`,
    "User-Agent": DEFAULT_EDGE_UA
  };
  let masterText = "";
  let finalMasterUrl = masterUrl;
  let status = 502;
  try {
    const mRes = await fetch(masterUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(8e3)
    });
    status = mRes.status || 502;
    if (mRes.ok) {
      masterText = await mRes.text();
      finalMasterUrl = mRes.url || masterUrl;
    }
  } catch {
    status = 502;
  }
  if (!masterText || !masterText.includes("#EXTM3U")) {
    const curlMaster = await runCurlText(masterUrl, [
      `Origin: ${originHeader}`,
      `Referer: ${originHeader}/`
    ]);
    if (curlMaster && curlMaster.includes("#EXTM3U")) {
      masterText = curlMaster;
      status = 200;
    }
  }
  if (!masterText || !masterText.includes("#EXTM3U") || !masterText.includes("#EXT-X-STREAM-INF")) {
    return null;
  }
  if (requireChildSegments) {
    const firstVariantRel = masterText.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#"));
    if (!firstVariantRel) return null;
    const firstVariantUrl = resolveUpstreamUri(firstVariantRel, finalMasterUrl);
    let cText = "";
    try {
      const cRes = await fetch(firstVariantUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(6e3)
      });
      if (cRes.ok) {
        cText = await cRes.text();
      }
    } catch {
      cText = "";
    }
    if (!cText || !cText.includes("#EXTM3U")) {
      const curlChild = await runCurlText(firstVariantUrl, [
        `Origin: ${originHeader}`,
        `Referer: ${originHeader}/`
      ]);
      if (curlChild) {
        cText = curlChild;
      }
    }
    if (!cText.includes("#EXTM3U") || !cText.includes("#EXTINF")) {
      return null;
    }
  }
  return { masterText, finalMasterUrl, status };
}
async function fetchKickLiveMetadataFromWebApi(slug) {
  const rawJson = await fetchKickTextWithCurlFallback(
    `https://web.kick.com/api/v1/channels/${encodeURIComponent(slug)}/livestream`,
    "application/json"
  );
  if (!rawJson) return { vodId: "", channelId: null };
  try {
    const parsed = JSON.parse(rawJson);
    const ls = parsed?.data?.livestream;
    const vodId = ls && typeof ls.id === "string" && /^[0-9a-f-]{20,64}$/i.test(ls.id) ? ls.id : "";
    const channelId = extractKickChannelIdFromThumbnailUrl(ls?.thumbnail?.src);
    return { vodId, channelId };
  } catch {
    return { vodId: "", channelId: null };
  }
}
async function fetchKickRecordingUrlFromWebApi(channelId, vodId) {
  const rawJson = await fetchKickTextWithCurlFallback(
    `https://web.kick.com/api/v1/channels/${channelId}/videos/${encodeURIComponent(vodId)}`,
    "application/json"
  );
  if (!rawJson) return "";
  try {
    const parsed = JSON.parse(rawJson);
    const recUrl = parsed?.data && typeof parsed.data.recording_url === "string" ? parsed.data.recording_url.trim() : "";
    return /^https:\/\/stream\.kick\.com\/[^"'\s<>]+\/media\/hls\/master\.m3u8/i.test(recUrl) ? recUrl : "";
  } catch {
    return "";
  }
}
async function fetchKickLiveVodIdFromVideosApi(slug, livestreamId) {
  const rawJson = await fetchKickTextWithCurlFallback(
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/videos`,
    "application/json"
  );
  if (!rawJson) return "";
  try {
    const parsed = JSON.parse(rawJson);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
    if (list.length === 0) return "";
    if (livestreamId !== null) {
      const exact = list.find(
        (item) => item && (item.id === livestreamId || item.video?.live_stream_id === livestreamId) && typeof item.video?.uuid === "string" && /^[0-9a-f-]{20,64}$/i.test(item.video.uuid)
      );
      if (exact?.video?.uuid && typeof exact.video.uuid === "string") {
        return exact.video.uuid;
      }
    }
    const liveEntry = list.find(
      (item) => item && item.is_live === true && typeof item.video?.uuid === "string" && /^[0-9a-f-]{20,64}$/i.test(item.video.uuid)
    );
    if (liveEntry?.video?.uuid && typeof liveEntry.video.uuid === "string") {
      return liveEntry.video.uuid;
    }
  } catch {
  }
  return "";
}
async function resolveKickEventMasterUrl(slug, livestreamId, channelId) {
  const webMeta = await fetchKickLiveMetadataFromWebApi(slug);
  const resolvedChannelId = channelId ?? webMeta.channelId;
  const tryCandidateVodId = async (vodId) => {
    let candidateMasterUrl = "";
    if (resolvedChannelId !== null) {
      candidateMasterUrl = await fetchKickRecordingUrlFromWebApi(resolvedChannelId, vodId);
    }
    if (!candidateMasterUrl) {
      const vodHtml = await fetchKickTextWithCurlFallback(
        `https://kick.com/${encodeURIComponent(slug)}/videos/${encodeURIComponent(vodId)}`,
        "text/html"
      );
      candidateMasterUrl = extractStreamKickMasterFromHtml(vodHtml);
    }
    if (!candidateMasterUrl) return null;
    const verified = await fetchKickMasterAndVerifyFirstChild(
      candidateMasterUrl,
      "https://kick.com",
      true
    );
    if (!verified) return null;
    return {
      masterUrl: verified.finalMasterUrl,
      masterText: verified.masterText
    };
  };
  const triedVodIds = /* @__PURE__ */ new Set();
  if (webMeta.vodId) {
    triedVodIds.add(webMeta.vodId);
    const hit = await tryCandidateVodId(webMeta.vodId);
    if (hit) return hit;
  }
  const channelHtml = await fetchKickTextWithCurlFallback(
    `https://kick.com/${encodeURIComponent(slug)}`,
    "text/html"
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
async function fetchKickChannelPlayback(slug) {
  const endpoints = [
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/livestream`,
    `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`,
    `https://kick.com/api/v1/channels/${encodeURIComponent(slug)}`
  ];
  let lastStatus = 502;
  for (const endpoint of endpoints) {
    let rawJsonText = "";
    try {
      const res = await fetch(endpoint, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(8e3)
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
      const curlOut = await runCurlText(endpoint, ["Accept: application/json"]);
      if (curlOut && curlOut.trim().startsWith("{")) {
        rawJsonText = curlOut;
      }
    }
    if (!rawJsonText) continue;
    try {
      const parsed = JSON.parse(rawJsonText);
      if (parsed && typeof parsed === "object") {
        if ("error" in parsed && !("slug" in parsed) && !("data" in parsed)) {
          lastStatus = 403;
          continue;
        }
        if ("data" in parsed) {
          const playbackUrl2 = parsed.data && typeof parsed.data.playback_url === "string" ? parsed.data.playback_url.trim() : "";
          const livestreamId2 = parsed.data && typeof parsed.data.id === "number" && Number.isFinite(parsed.data.id) ? parsed.data.id : null;
          const channelId2 = parsed.data && typeof parsed.data.channel_id === "number" && Number.isFinite(parsed.data.channel_id) ? parsed.data.channel_id : extractKickChannelIdFromThumbnailUrl(parsed.data?.thumbnail?.src);
          if (!parsed.data || !/^https?:\/\//i.test(playbackUrl2)) {
            return { ok: false, offline: true, status: 404, playbackUrl: "", livestreamId: null, channelId: null };
          }
          return { ok: true, offline: false, status: 200, playbackUrl: playbackUrl2, livestreamId: livestreamId2, channelId: channelId2 };
        }
        const playbackUrl = typeof parsed.playback_url === "string" ? parsed.playback_url.trim() : "";
        const hasLiveStream = parsed.livestream !== null && parsed.livestream !== void 0 && parsed.livestream.is_live !== false;
        const livestreamId = parsed.livestream && typeof parsed.livestream.id === "number" && Number.isFinite(parsed.livestream.id) ? parsed.livestream.id : null;
        const channelId = typeof parsed.id === "number" && Number.isFinite(parsed.id) ? parsed.id : parsed.livestream && typeof parsed.livestream.channel_id === "number" && Number.isFinite(parsed.livestream.channel_id) ? parsed.livestream.channel_id : extractKickChannelIdFromThumbnailUrl(parsed.livestream?.thumbnail?.src);
        if (!hasLiveStream || !/^https?:\/\//i.test(playbackUrl)) {
          return { ok: false, offline: true, status: 404, playbackUrl: "", livestreamId: null, channelId: null };
        }
        return { ok: true, offline: false, status: 200, playbackUrl, livestreamId, channelId };
      }
    } catch {
    }
  }
  return { ok: false, offline: false, status: lastStatus, playbackUrl: "", livestreamId: null, channelId: null };
}
async function isKickChannelStillLive(sourceKey) {
  const slug = STREAM_HLS_CHANNELS[sourceKey];
  const entry = dynamicHlsCache.get(sourceKey);
  if (!slug || !entry) return false;
  const now = Date.now();
  if (now - entry.liveCheckAtMs < 3e4) {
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
        entry.masterText = "";
        entry.variantsByKey = /* @__PURE__ */ new Map();
        entry.refreshAtMs = tNow + 1e4;
      }
      return entry.isStillLive;
    } finally {
      entry.liveCheckPromise = null;
    }
  })();
  return entry.liveCheckPromise;
}
function buildHlsMediaVariantKey(line, index) {
  const typeMatch = line.match(/TYPE=([^,\s]+)/i)?.[1]?.toUpperCase() || "MEDIA";
  const groupMatch = line.match(/GROUP-ID="([^"]+)"/i)?.[1] || "";
  const langMatch = line.match(/LANGUAGE="([^"]+)"/i)?.[1] || "";
  const nameMatch = line.match(/NAME="([^"]+)"/i)?.[1] || "";
  return `m:${typeMatch}:${groupMatch}:${langMatch || nameMatch || index}`;
}
function buildHlsStreamVariantKey(streamInfLine, index) {
  const videoMatch = streamInfLine.match(/VIDEO="([^"]+)"/i)?.[1] || "";
  const resMatch = streamInfLine.match(/RESOLUTION=(\d+x\d+)/i)?.[1] || "";
  const bwMatch = streamInfLine.match(/BANDWIDTH=(\d+)/i)?.[1] || "";
  return `v:${videoMatch || resMatch || bwMatch || index}`;
}
function extractHlsMasterVariants(manifestText, basePlaylistUrl) {
  const variants = /* @__PURE__ */ new Map();
  const usedKeys = /* @__PURE__ */ new Set();
  const uniqueKey = (rawKey) => {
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
  let pendingStreamKey = null;
  let streamIdx = 0;
  let mediaIdx = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("#")) {
      if (trimmed.startsWith("#EXT-X-STREAM-INF")) {
        pendingStreamKey = uniqueKey(buildHlsStreamVariantKey(trimmed, streamIdx));
        streamIdx += 1;
      } else {
        pendingStreamKey = null;
        if (trimmed.includes('URI="') && trimmed.startsWith("#EXT-X-MEDIA")) {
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
async function resolveDynamicHlsSource(sourceKey, forceRefresh = false) {
  const slug = STREAM_HLS_CHANNELS[sourceKey];
  if (!slug) {
    return { ok: false, status: 404 };
  }
  let entry = dynamicHlsCache.get(sourceKey);
  if (!entry) {
    entry = {
      sourceKey,
      masterText: "",
      masterUrl: "",
      variantsByKey: /* @__PURE__ */ new Map(),
      fetchedAtMs: 0,
      refreshAtMs: 0,
      isOffline: false,
      isEventPlayback: false,
      livestreamId: null,
      isStillLive: false,
      liveCheckAtMs: 0,
      liveCheckPromise: null,
      lastErrorStatus: 0,
      refreshPromise: null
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
      isStillLive: entry.isStillLive
    };
  }
  if (!forceRefresh && entry.isOffline && now - entry.fetchedAtMs < 1e4) {
    return { ok: false, status: 404 };
  }
  if (entry.refreshPromise) {
    return entry.refreshPromise;
  }
  entry.refreshPromise = (async () => {
    try {
      const channelRes = await fetchKickChannelPlayback(slug);
      const tNow = Date.now();
      if (!channelRes.ok) {
        entry.fetchedAtMs = tNow;
        entry.isOffline = channelRes.offline;
        entry.isStillLive = false;
        entry.isEventPlayback = false;
        entry.livestreamId = null;
        entry.lastErrorStatus = channelRes.status;
        if (channelRes.offline) {
          entry.masterText = "";
          entry.masterUrl = "";
          entry.variantsByKey = /* @__PURE__ */ new Map();
          entry.refreshAtMs = tNow + 1e4;
        }
        return { ok: false, status: channelRes.status || 404 };
      }
      if (!forceRefresh && entry.isEventPlayback && entry.masterText && entry.livestreamId !== null && entry.livestreamId === channelRes.livestreamId) {
        entry.fetchedAtMs = tNow;
        entry.liveCheckAtMs = tNow;
        entry.isOffline = false;
        entry.isStillLive = true;
        entry.refreshAtMs = tNow + 6e4;
        return {
          ok: true,
          masterText: entry.masterText,
          masterUrl: entry.masterUrl,
          variantsByKey: entry.variantsByKey,
          isEventPlayback: true,
          isStillLive: true
        };
      }
      const eventResolved = await resolveKickEventMasterUrl(
        slug,
        channelRes.livestreamId,
        channelRes.channelId
      );
      let masterText = eventResolved?.masterText || "";
      let masterUrl = eventResolved?.masterUrl || channelRes.playbackUrl;
      let isEventPlayback = Boolean(eventResolved);
      let masterStatus = eventResolved ? 200 : 502;
      if (!isEventPlayback) {
        const verifiedLive = await fetchKickMasterAndVerifyFirstChild(
          channelRes.playbackUrl,
          "https://player.kick.com",
          false
        );
        if (verifiedLive) {
          masterText = verifiedLive.masterText;
          masterUrl = verifiedLive.finalMasterUrl;
          masterStatus = verifiedLive.status;
        }
      }
      if (!masterText || !masterText.includes("#EXTM3U")) {
        entry.fetchedAtMs = Date.now();
        entry.lastErrorStatus = masterStatus;
        return { ok: false, status: masterStatus || 502 };
      }
      const variantsByKey = extractHlsMasterVariants(masterText, masterUrl);
      const tokenExpMs = parseJwtTokenExpMs(channelRes.playbackUrl);
      const completedAt = Date.now();
      entry.masterText = masterText;
      entry.masterUrl = masterUrl;
      entry.variantsByKey = variantsByKey;
      entry.fetchedAtMs = completedAt;
      entry.liveCheckAtMs = completedAt;
      entry.isOffline = false;
      entry.isStillLive = true;
      entry.isEventPlayback = isEventPlayback;
      entry.livestreamId = channelRes.livestreamId;
      entry.lastErrorStatus = 200;
      entry.refreshAtMs = isEventPlayback ? completedAt + 6e4 : Math.min(
        completedAt + 25e3,
        Math.max(completedAt + 15e3, tokenExpMs - 9e4)
      );
      return {
        ok: true,
        masterText,
        masterUrl,
        variantsByKey,
        isEventPlayback,
        isStillLive: true
      };
    } finally {
      entry.refreshPromise = null;
    }
  })();
  return entry.refreshPromise;
}
var serverStreamSessions = /* @__PURE__ */ new Map();
function signServerStreamToken(sid, kind, resourceKey, exp) {
  return crypto2.createHmac("sha256", SERVER_STREAM_SECRET).update(`${sid}|${kind}|${resourceKey}|${exp}`).digest("base64url").slice(0, 22);
}
function constantTimeTokenEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto2.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function isDisallowedHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
    return true;
  }
  const ipv4Match = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const [, aStr, bStr] = ipv4Match;
    const a = Number(aStr);
    const b = Number(bStr);
    if (a === 10 || a === 127 || a === 0 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168) {
      return true;
    }
  }
  return false;
}
function isAllowedUpstreamStreamUrl(rawUrl) {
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
    if (parsed.protocol !== "https:") return false;
    if (isDisallowedHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}
function isAllowedProxyOrigin(rawOrigin) {
  if (!rawOrigin) return false;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    const extraOrigins = (process.env.ALLOWED_PROXY_ORIGINS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (extraOrigins.includes(parsed.origin.toLowerCase()) || extraOrigins.includes(host)) {
      return true;
    }
    return host === "collabextra.dpdns.org" || host.endsWith(".collabextra.dpdns.org") || host === "aistudio.google.com" || host.endsWith(".scf.usercontent.goog") || host.endsWith(".usercontent.goog") || host.endsWith(".googleusercontent.com") || host.endsWith(".pages.dev") || host.endsWith(".workers.dev") || host.endsWith(".vercel.app") || host.endsWith(".netlify.app") || host.endsWith(".github.io") || host.endsWith(".ai.studio") || host.endsWith(".run.app") || host.endsWith(".hf.space") || host.endsWith(".onrender.com") || host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}
function assertInternalPlayerRequest(req, allowNativeMediaPlayer = false, allowSignedOpaqueClient = false) {
  const secMode = String(req.headers["sec-fetch-mode"] || "").toLowerCase();
  const secDest = String(req.headers["sec-fetch-dest"] || "").toLowerCase();
  const secSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  const accept = String(req.headers.accept || "").toLowerCase();
  const ua = String(req.headers["user-agent"] || "").toLowerCase();
  const originHeader = String(req.headers.origin || "");
  const referer = String(req.headers.referer || "");
  const rawHost = String(req.headers.host || "").toLowerCase();
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase();
  if (secMode === "navigate" || secDest === "document") {
    return false;
  }
  if (secSite === "none") {
    return false;
  }
  if (accept.includes("text/html") || accept.includes("application/xhtml+xml")) {
    return false;
  }
  let hasMatchingOrigin = false;
  if (originHeader && (rawHost || forwardedHost)) {
    try {
      const origHost = new URL(originHeader).host.toLowerCase();
      hasMatchingOrigin = Boolean(rawHost) && origHost === rawHost || Boolean(forwardedHost) && origHost === forwardedHost;
    } catch {
      hasMatchingOrigin = false;
    }
  }
  let hasMatchingReferer = false;
  if (referer && (rawHost || forwardedHost)) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      hasMatchingReferer = Boolean(rawHost) && refHost === rawHost || Boolean(forwardedHost) && refHost === forwardedHost;
    } catch {
      hasMatchingReferer = false;
    }
  }
  if (secSite === "same-origin" || hasMatchingOrigin || hasMatchingReferer) {
    return true;
  }
  if (isAllowedProxyOrigin(originHeader) || referer && isAllowedProxyOrigin(referer)) {
    return true;
  }
  if (secSite === "same-site") {
    return true;
  }
  if (secSite === "cross-site") {
    return false;
  }
  if (allowSignedOpaqueClient && !secSite && !originHeader && !referer) {
    return true;
  }
  if (allowNativeMediaPlayer && !secSite && !referer && (ua.includes("applecoremedia/") || secDest === "video" || secDest === "audio")) {
    return true;
  }
  return false;
}
function cleanupExpiredServerSessions() {
  const now = Date.now();
  const activeMaxIdleMs = 24 * 60 * 6e4;
  for (const [sid, session] of serverStreamSessions.entries()) {
    const maxIdle = session.manifestReadCount > 0 ? activeMaxIdleMs : 10 * 6e4;
    if (now > session.exp && now - session.lastActivityAt > maxIdle) {
      session.childUrls.clear();
      serverStreamSessions.delete(sid);
    }
  }
}
function resolveUpstreamUri(rawUri, baseUrl) {
  if (rawUri.startsWith("https://") || rawUri.startsWith("http://")) {
    return rawUri;
  }
  try {
    return new URL(rawUri, baseUrl).toString();
  } catch {
    return rawUri;
  }
}
function isHlsPlaylistUri(url) {
  const clean = url.split("#")[0].split("?")[0].trim().toLowerCase();
  return clean.endsWith(".m3u8");
}
function mintServerChildPlaylistUrl(session, realUrl, variantKey) {
  for (const [existingChildId, child] of session.childUrls.entries()) {
    if (variantKey && child.variantKey === variantKey || child.realUrl === realUrl) {
      const nextExp2 = Date.now() + STREAM_SESSION_TTL_MS;
      child.realUrl = realUrl;
      child.exp = nextExp2;
      if (variantKey) {
        child.variantKey = variantKey;
      }
      const resourceKey2 = `p/${existingChildId}.m3u8`;
      const sig2 = signServerStreamToken(session.sid, "hls", resourceKey2, nextExp2);
      return `/api/s/hls/${session.sid}/${resourceKey2}?exp=${nextExp2}&sig=${sig2}`;
    }
  }
  const childId = crypto2.randomBytes(6).toString("hex");
  const nextExp = Date.now() + STREAM_SESSION_TTL_MS;
  session.childUrls.set(childId, { realUrl, exp: nextExp, variantKey });
  const resourceKey = `p/${childId}.m3u8`;
  const sig = signServerStreamToken(session.sid, "hls", resourceKey, nextExp);
  return `/api/s/hls/${session.sid}/${resourceKey}?exp=${nextExp}&sig=${sig}`;
}
function rewriteServerHlsManifest(manifestText, basePlaylistUrl, session, options) {
  const stripEndList = Boolean(options?.stripEndList);
  const lines = manifestText.split(/\r?\n/);
  const output = [];
  const usedVariantKeys = /* @__PURE__ */ new Set();
  const allocVariantKey = (rawKey) => {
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
  let pendingVariantKey;
  let streamIdx = 0;
  let mediaIdx = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      output.push(line);
      continue;
    }
    if (trimmed.startsWith("#")) {
      if (stripEndList && trimmed === "#EXT-X-ENDLIST") {
        continue;
      }
      if (trimmed.startsWith("#EXT-X-STREAM-INF")) {
        nextLineIsStreamVariant = true;
        pendingVariantKey = allocVariantKey(buildHlsStreamVariantKey(trimmed, streamIdx));
        streamIdx += 1;
      } else {
        nextLineIsStreamVariant = false;
        pendingVariantKey = void 0;
      }
      if (trimmed.includes('URI="')) {
        const isPlaylistTag = trimmed.startsWith("#EXT-X-MEDIA") || trimmed.startsWith("#EXT-X-I-FRAME-STREAM-INF") || trimmed.startsWith("#EXT-X-CONTENT-STEERING");
        const rewrittenTag = line.replace(/URI="([^"]+)"/g, (_match, rawUri) => {
          const abs = resolveUpstreamUri(rawUri, basePlaylistUrl);
          if ((isPlaylistTag || isHlsPlaylistUri(abs)) && isAllowedUpstreamStreamUrl(abs)) {
            const mediaKey = trimmed.startsWith("#EXT-X-MEDIA") ? allocVariantKey(buildHlsMediaVariantKey(trimmed, mediaIdx++)) : void 0;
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
    const variantKey = pendingVariantKey ?? (shouldVirtualizePlaylist ? allocVariantKey(`v:${streamIdx++}`) : void 0);
    nextLineIsStreamVariant = false;
    pendingVariantKey = void 0;
    if (shouldVirtualizePlaylist && isAllowedUpstreamStreamUrl(absUrl)) {
      output.push(mintServerChildPlaylistUrl(session, absUrl, variantKey));
    } else {
      output.push(absUrl);
    }
  }
  return output.join("\n");
}
function injectServerMpdBaseUrlIfNeeded(xml, manifestUrl) {
  if (/<BaseURL[\s>]/i.test(xml)) {
    return xml;
  }
  try {
    const parsed = new URL(manifestUrl);
    const baseDir = `${parsed.origin}${parsed.pathname.replace(/[^/]+$/, "")}`;
    return xml.replace(/(<MPD\b[^>]*>)/i, `$1
  <BaseURL>${baseDir}</BaseURL>`);
  } catch {
    return xml;
  }
}
async function startServer() {
  const app = express2();
  const httpServer = http.createServer(app);
  app.disable("x-powered-by");
  app.use("/api", (req, res, next) => {
    const reqOrigin = String(req.headers.origin || "");
    if (reqOrigin && isAllowedProxyOrigin(reqOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", reqOrigin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Expose-Headers", "X-Stream-Reauth");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use("/api/video-views", express2.json({ limit: "16kb" }));
  app.use("/api/stream-session", express2.json({ limit: "16kb" }));
  app.use("/api/share-links", express2.json({ limit: "1mb" }));
  app.use("/api/live-thumbnails", express2.json({ limit: "1mb" }));
  attachLiveHub(app, httpServer, PORT);
  app.get("/api/health", (_req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.json({ ok: true, liveWs: true });
  });
  app.get("/api/live-thumbnails", (_req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    const thumbnails = {};
    for (const [streamId, entry] of serverLiveThumbnails.entries()) {
      if (isValidLiveCatalogStreamId(streamId)) {
        thumbnails[streamId] = {
          url: `/api/live-thumbnails/${encodeURIComponent(streamId)}.jpg?v=${entry.updatedAt}`,
          updatedAt: entry.updatedAt
        };
      }
    }
    res.json({ thumbnails });
  });
  app.post("/api/live-thumbnails/:streamId", (req, res) => {
    const streamId = String(req.params.streamId || "").trim();
    if (!isValidLiveCatalogStreamId(streamId)) {
      res.status(404).json({ error: "Unknown live stream" });
      return;
    }
    const decoded = decodeAndValidateLiveThumbnailDataUrl(req.body?.thumbnailDataUrl);
    if (!decoded) {
      res.status(400).json({ error: "Invalid thumbnail image payload" });
      return;
    }
    const saved = saveChannelLiveThumbnail(streamId, decoded);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      streamId,
      url: saved.channelUrl,
      updatedAt: saved.entry.updatedAt
    });
  });
  app.get("/api/live-thumbnails/s/:snapFile", (req, res) => {
    const rawParam = String(req.params.snapFile || "").trim();
    const snapId = rawParam.replace(/\.(?:jpg|jpeg|png|webp)$/i, "");
    if (!/^[a-f0-9]{12,32}$/.test(snapId)) {
      res.status(404).end();
      return;
    }
    const entry = serverShareSnapshots.get(snapId);
    if (!entry) {
      res.status(404).end();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", entry.mimeType);
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.status(200).send(entry.data);
  });
  app.get("/api/live-thumbnails/:streamFile", (req, res) => {
    const rawParam = String(req.params.streamFile || "").trim();
    const streamId = rawParam.replace(/\.(?:jpg|jpeg|png|webp)$/i, "");
    if (!isValidLiveCatalogStreamId(streamId)) {
      res.status(404).end();
      return;
    }
    const entry = serverLiveThumbnails.get(streamId);
    if (!entry) {
      res.status(404).end();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", entry.mimeType);
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.status(200).send(entry.data);
  });
  app.post("/api/share-links", async (req, res) => {
    const videoId = typeof req.body?.videoId === "string" ? req.body.videoId.trim() : "";
    const timestampSeconds = typeof req.body?.timestampSeconds === "number" ? req.body.timestampSeconds : void 0;
    const thumbnailDataUrl = req.body?.thumbnailDataUrl;
    const mintedResult = await mintAuthenticatedShareToken(
      videoId,
      timestampSeconds,
      thumbnailDataUrl
    );
    if (!mintedResult) {
      res.status(400).json({ error: "Unknown videoId" });
      return;
    }
    const { record: minted, thumbnailUrl, channelThumbnailUrl } = mintedResult;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      s: minted.s,
      auth: minted.auth,
      videoId: minted.videoId,
      pageType: minted.pageType,
      timestampSeconds: minted.timestampSeconds,
      ...thumbnailUrl ? { thumbnailUrl } : {},
      ...channelThumbnailUrl ? { channelThumbnailUrl } : {}
    });
  });
  app.get("/api/share-links/resolve", (req, res) => {
    const s = typeof req.query.s === "string" ? req.query.s.trim() : "";
    const auth = typeof req.query.auth === "string" ? req.query.auth.trim() : "";
    const resolved = verifyAndResolveShareToken(s, auth);
    res.setHeader("Cache-Control", "no-store");
    if (!resolved) {
      res.status(403).json({ ok: false, error: "Invalid or tampered share link" });
      return;
    }
    let thumbnailUrl;
    let hasSnapshot = false;
    if (resolved.pageType === "live") {
      const snap = resolved.thumbnailId ? serverShareSnapshots.get(resolved.thumbnailId) : void 0;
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
      ...resolved.thumbnailId ? { thumbnailId: resolved.thumbnailId } : {},
      ...thumbnailUrl ? { thumbnailUrl } : {}
    });
  });
  app.get("/api/video-views", (req, res) => {
    const rawIds = String(req.query.ids || "");
    const ids = rawIds.split(",").map((s) => s.trim()).filter(Boolean);
    const counts = {};
    for (const id of ids) {
      counts[id] = serverVideoViews[id] ?? 0;
    }
    res.json({ counts });
  });
  app.post("/api/video-views", (req, res) => {
    const videoId = typeof req.body?.videoId === "string" ? req.body.videoId.trim() : "";
    if (!videoId || videoId.length > 100) {
      res.status(400).json({ error: "Invalid videoId" });
      return;
    }
    const next = (serverVideoViews[videoId] ?? 0) + 1;
    serverVideoViews[videoId] = next;
    saveServerVideoViews(serverVideoViews);
    res.json({ videoId, views: next });
  });
  app.post("/api/stream-session", async (req, res) => {
    if (!assertInternalPlayerRequest(req)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    cleanupExpiredServerSessions();
    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    const requestedKind = req.body?.kind === "dash" ? "dash" : "hls";
    const isLive = Boolean(req.body?.isLive);
    const resync = Boolean(req.body?.resync);
    if (!isAllowedUpstreamStreamUrl(rawUrl)) {
      res.status(400).json({ error: "Invalid stream URL" });
      return;
    }
    const edgeMatch = rawUrl.match(/^\/api\/edge-fetch\/(1|2|3)\/manifest\.mpd(?:\?.*)?$/);
    const hlsSourceMatch = rawUrl.match(/^\/api\/edge-fetch\/(hls2)\/master\.m3u8(?:\?.*)?$/);
    const camId = edgeMatch ? edgeMatch[1] : void 0;
    const hlsSourceKey = hlsSourceMatch ? hlsSourceMatch[1] : void 0;
    if (camId && resync) {
      LIVE_SPECS[camId].needsResync = true;
      LIVE_SPECS[camId].verifiedAtMs = 0;
    }
    const sid = camId ? `c${camId}_${crypto2.randomBytes(7).toString("hex")}` : hlsSourceKey ? `${hlsSourceKey}_${crypto2.randomBytes(7).toString("hex")}` : crypto2.randomBytes(8).toString("hex");
    const now = Date.now();
    const exp = now + STREAM_SESSION_TTL_MS;
    const rootFile = requestedKind === "dash" ? "manifest.mpd" : "master.m3u8";
    const sig = signServerStreamToken(sid, requestedKind, rootFile, exp);
    serverStreamSessions.set(sid, {
      sid,
      kind: requestedKind,
      originalUrl: rawUrl,
      camId,
      hlsSourceKey,
      isLive: isLive || requestedKind === "dash",
      exp,
      manifestReadCount: 0,
      lastActivityAt: now,
      childUrls: /* @__PURE__ */ new Map()
    });
    let directMasterManifest;
    let isEventPlayback = false;
    if (hlsSourceKey) {
      const hlsResolved = await resolveDynamicHlsSource(hlsSourceKey, resync);
      if (!hlsResolved.ok && hlsResolved.status === 404) {
        res.setHeader("Cache-Control", "no-store");
        res.status(404).json({ error: "Stream is currently offline" });
        return;
      }
      if (hlsResolved.ok && hlsResolved.isEventPlayback && hlsResolved.masterText) {
        isEventPlayback = true;
        directMasterManifest = hlsResolved.masterText.split(/\r?\n/).map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            return trimmed.includes('URI="') ? line.replace(/URI="([^"]+)"/g, (_m, u) => `URI="${resolveUpstreamUri(u, hlsResolved.masterUrl)}"`) : line;
          }
          return resolveUpstreamUri(trimmed, hlsResolved.masterUrl);
        }).join("\n");
      }
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      sid,
      expiresAt: exp,
      manifestUrl: `/api/s/${requestedKind}/${sid}/${rootFile}?exp=${exp}&sig=${sig}`,
      ...directMasterManifest ? { directMasterManifest, isEventPlayback } : {}
    });
  });
  app.get("/api/s/dash/:sid/:file", async (req, res) => {
    if (!assertInternalPlayerRequest(req, true, true)) {
      res.status(403).json({ error: "Direct link access is disabled" });
      return;
    }
    const sid = String(req.params.sid || "");
    const rawFile = String(req.params.file || "");
    let session = serverStreamSessions.get(sid);
    const now = Date.now();
    if ((!session || session.kind !== "dash") && ALLOWED_DASH_FILE_RE.test(rawFile)) {
      const camMatch = sid.match(/^c([123])_[0-9a-f]{10,20}$/);
      if (camMatch) {
        const recoveredCamId = camMatch[1];
        let canRehydrate = rawFile !== "manifest.mpd";
        if (rawFile === "manifest.mpd") {
          const exp = Number(req.query.exp || "0");
          const sig = String(req.query.sig || "");
          const expectedSig = signServerStreamToken(sid, "dash", "manifest.mpd", exp);
          canRehydrate = constantTimeTokenEqual(sig, expectedSig) && now <= exp;
        }
        if (canRehydrate) {
          session = {
            sid,
            kind: "dash",
            originalUrl: `/api/edge-fetch/${recoveredCamId}/manifest.mpd`,
            camId: recoveredCamId,
            isLive: true,
            exp: now + STREAM_SESSION_TTL_MS,
            manifestReadCount: rawFile === "manifest.mpd" ? 0 : 1,
            lastActivityAt: now,
            childUrls: /* @__PURE__ */ new Map()
          };
          serverStreamSessions.set(sid, session);
          if (rawFile !== "manifest.mpd" && !LIVE_SPECS[recoveredCamId].verifiedAtMs) {
            await ensureEdgePeriodSynced(recoveredCamId);
          }
        }
      }
    }
    if (!session || session.kind !== "dash") {
      res.setHeader("X-Stream-Reauth", "1");
      res.status(403).json({ error: "Stream session expired or invalid" });
      return;
    }
    if (rawFile === "manifest.mpd") {
      const exp = Number(req.query.exp || "0");
      const sig = String(req.query.sig || "");
      const expectedSig = signServerStreamToken(sid, "dash", "manifest.mpd", exp);
      if (!constantTimeTokenEqual(sig, expectedSig)) {
        res.status(403).json({ error: "Invalid stream signature" });
        return;
      }
      const isActiveLiveRefresh = session.manifestReadCount > 0 && session.isLive;
      if (!isActiveLiveRefresh && now > exp) {
        res.setHeader("X-Stream-Reauth", "1");
        res.status(403).json({ error: "Manifest link expired" });
        return;
      }
      session.manifestReadCount += 1;
      session.lastActivityAt = now;
      session.exp = now + STREAM_SESSION_TTL_MS;
      try {
        if (session.camId) {
          const forceResync = String(req.query.resync || "") === "1";
          const spec = await ensureEdgePeriodSynced(session.camId, forceResync);
          if (spec.lastUpstreamStatus === 401 || spec.lastUpstreamStatus === 403) {
            res.status(spec.lastUpstreamStatus).json({ error: "Stream token expired or unauthorized" });
            return;
          }
          const xml = buildDecryptedLiveMpdXml(spec);
          res.setHeader("Content-Type", "application/dash+xml; charset=utf-8");
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          res.status(200).send(xml);
          return;
        }
        const upstreamRes = await fetch(session.originalUrl, {
          method: "GET",
          headers: { "User-Agent": DEFAULT_EDGE_UA },
          signal: AbortSignal.timeout(1e4)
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
          "Content-Type",
          upstreamRes.headers.get("content-type") || "application/dash+xml; charset=utf-8"
        );
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.status(200).send(rewrittenXml);
      } catch {
        res.status(502).json({ error: "Stream upstream error" });
      }
      return;
    }
    const maxSegmentIdle = session.manifestReadCount > 0 ? 24 * 60 * 6e4 : Math.max(STREAM_SESSION_TTL_MS * 4, 18e4);
    if (now - session.lastActivityAt > maxSegmentIdle && now > session.exp) {
      res.status(403).json({ error: "Stream session expired" });
      return;
    }
    session.lastActivityAt = now;
    session.exp = now + STREAM_SESSION_TTL_MS;
    if (session.camId) {
      if (!ALLOWED_DASH_FILE_RE.test(rawFile)) {
        res.status(400).json({ error: "Invalid stream asset path" });
        return;
      }
      try {
        const spec = LIVE_SPECS[session.camId];
        const result = await fetchAndDecryptSegment(spec, rawFile);
        if (result.status !== 200 || !result.data) {
          res.status(result.status || 502).end();
          return;
        }
        const isInit = rawFile.endsWith("_init.mp4");
        res.setHeader("Content-Type", result.contentType || "video/mp4");
        res.setHeader(
          "Cache-Control",
          isInit ? "no-cache, must-revalidate" : "public, max-age=300"
        );
        res.status(200).send(result.data);
      } catch {
        res.status(502).json({ error: "Stream upstream error" });
      }
      return;
    }
    res.status(404).end();
  });
  app.get("/api/s/hls/:sid/master.m3u8", async (req, res) => {
    if (!assertInternalPlayerRequest(req, true, true)) {
      res.status(403).json({ error: "Direct link access is disabled" });
      return;
    }
    const sid = String(req.params.sid || "");
    const exp = Number(req.query.exp || "0");
    const sig = String(req.query.sig || "");
    const expectedSig = signServerStreamToken(sid, "hls", "master.m3u8", exp);
    if (!constantTimeTokenEqual(sig, expectedSig)) {
      res.status(403).json({ error: "Invalid stream signature" });
      return;
    }
    const now = Date.now();
    let session = serverStreamSessions.get(sid);
    if ((!session || session.kind !== "hls") && now <= exp) {
      const hlsMatch = sid.match(/^(hls2)_[0-9a-f]{10,20}$/);
      if (hlsMatch) {
        const hlsSourceKey = hlsMatch[1];
        session = {
          sid,
          kind: "hls",
          originalUrl: `/api/edge-fetch/${hlsSourceKey}/master.m3u8`,
          hlsSourceKey,
          isLive: true,
          exp: now + STREAM_SESSION_TTL_MS,
          manifestReadCount: 0,
          lastActivityAt: now,
          childUrls: /* @__PURE__ */ new Map()
        };
        serverStreamSessions.set(sid, session);
      }
    }
    if (!session || session.kind !== "hls") {
      res.setHeader("X-Stream-Reauth", "1");
      res.status(403).json({ error: "Stream session expired or invalid" });
      return;
    }
    const isActiveLiveRefresh = session.manifestReadCount > 0 && session.isLive;
    if (!isActiveLiveRefresh && now > exp) {
      res.setHeader("X-Stream-Reauth", "1");
      res.status(403).json({ error: "Playlist link expired" });
      return;
    }
    session.manifestReadCount += 1;
    session.lastActivityAt = now;
    session.exp = now + STREAM_SESSION_TTL_MS;
    try {
      if (session.hlsSourceKey) {
        const forceRefresh = req.query.refresh === "1";
        const resolved = await resolveDynamicHlsSource(session.hlsSourceKey, forceRefresh);
        if (!resolved.ok) {
          res.setHeader("Cache-Control", "no-store");
          res.status(resolved.status || 404).end();
          return;
        }
        const rewritten2 = rewriteServerHlsManifest(
          resolved.masterText,
          resolved.masterUrl,
          session
        );
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.status(200).send(rewritten2);
        return;
      }
      const upstreamRes = await fetch(session.originalUrl, {
        method: "GET",
        headers: { "User-Agent": DEFAULT_EDGE_UA },
        signal: AbortSignal.timeout(1e4)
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
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.status(200).send(rewritten);
    } catch {
      res.status(502).json({ error: "Upstream playlist error" });
    }
  });
  app.get("/api/s/hls/:sid/p/:childFile", async (req, res) => {
    if (!assertInternalPlayerRequest(req, true, true)) {
      res.status(403).json({ error: "Direct link access is disabled" });
      return;
    }
    const sid = String(req.params.sid || "");
    const childFile = String(req.params.childFile || "");
    const match = childFile.match(/^([a-f0-9]+)\.m3u8$/);
    if (!match) {
      res.status(400).json({ error: "Invalid playlist path" });
      return;
    }
    const childId = match[1];
    const session = serverStreamSessions.get(sid);
    if (!session || session.kind !== "hls") {
      res.setHeader("X-Stream-Reauth", "1");
      res.status(403).json({ error: "Stream session expired or invalid" });
      return;
    }
    const exp = Number(req.query.exp || "0");
    const sig = String(req.query.sig || "");
    const resourceKey = `p/${childId}.m3u8`;
    const expectedSig = signServerStreamToken(sid, "hls", resourceKey, exp);
    if (!constantTimeTokenEqual(sig, expectedSig)) {
      res.status(403).json({ error: "Invalid playlist signature" });
      return;
    }
    const child = session.childUrls.get(childId);
    if (!child) {
      res.setHeader("X-Stream-Reauth", "1");
      res.status(403).json({ error: "Playlist reference revoked" });
      return;
    }
    const now = Date.now();
    if (session.manifestReadCount === 0 && now > exp && now > session.exp) {
      res.setHeader("X-Stream-Reauth", "1");
      res.status(403).json({ error: "Playlist link expired" });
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
          if (freshUrl && freshUrl.includes("stream.kick.com") === child.realUrl.includes("stream.kick.com")) {
            targetUrl = freshUrl;
            child.realUrl = freshUrl;
          }
        }
      }
      const isEventUrl = targetUrl.includes("stream.kick.com");
      const kickOrigin = isEventUrl ? "https://kick.com" : "https://player.kick.com";
      const fetchHeaders = isDynamic ? {
        "User-Agent": DEFAULT_EDGE_UA,
        Origin: kickOrigin,
        Referer: `${kickOrigin}/`
      } : { "User-Agent": DEFAULT_EDGE_UA };
      let upstreamRes = await fetch(targetUrl, {
        method: "GET",
        headers: fetchHeaders,
        signal: AbortSignal.timeout(1e4)
      });
      if (isDynamic && session.hlsSourceKey && child.variantKey && (upstreamRes.status === 401 || upstreamRes.status === 403 || upstreamRes.status === 410)) {
        const refreshed = await resolveDynamicHlsSource(session.hlsSourceKey, true);
        if (refreshed.ok) {
          const refreshedUrl = refreshed.variantsByKey.get(child.variantKey);
          if (refreshedUrl && refreshedUrl.includes("stream.kick.com") === child.realUrl.includes("stream.kick.com")) {
            targetUrl = refreshedUrl;
            child.realUrl = refreshedUrl;
            upstreamRes = await fetch(targetUrl, {
              method: "GET",
              headers: fetchHeaders,
              signal: AbortSignal.timeout(1e4)
            });
          }
        }
      }
      if (!upstreamRes.ok) {
        res.setHeader("Cache-Control", "no-store");
        if (upstreamRes.status === 401 || upstreamRes.status === 403 || upstreamRes.status === 410) {
          res.setHeader("X-Stream-Reauth", "1");
        }
        res.status(upstreamRes.status || 502).end();
        return;
      }
      const rawText = await upstreamRes.text();
      const stripEndList = isEventUrl && session.isLive && Boolean(session.hlsSourceKey) && await isKickChannelStillLive(session.hlsSourceKey);
      const rewritten = rewriteServerHlsManifest(
        rawText,
        upstreamRes.url || targetUrl,
        session,
        { stripEndList }
      );
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.status(200).send(rewritten);
    } catch {
      res.status(502).json({ error: "Upstream playlist error" });
    }
  });
  app.get("/api/edge-fetch/:camId/:file", async (req, res) => {
    if (!assertInternalPlayerRequest(req)) {
      res.status(403).json({ error: "Direct link access is disabled" });
      return;
    }
    const rawCamId = String(req.params.camId || "");
    const rawFile = String(req.params.file || "");
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (rawCamId !== "1" && rawCamId !== "2" && rawCamId !== "3") {
      res.status(404).json({ error: "Unknown camera feed" });
      return;
    }
    if (!ALLOWED_DASH_FILE_RE.test(rawFile)) {
      res.status(400).json({ error: "Invalid stream asset path" });
      return;
    }
    try {
      if (rawFile === "manifest.mpd") {
        const forceResync = String(req.query.resync || "") === "1";
        const spec2 = await ensureEdgePeriodSynced(rawCamId, forceResync);
        if (spec2.lastUpstreamStatus === 401 || spec2.lastUpstreamStatus === 403) {
          res.status(spec2.lastUpstreamStatus).json({ error: "Stream token expired or unauthorized" });
          return;
        }
        const xml = buildDecryptedLiveMpdXml(spec2);
        res.setHeader("Content-Type", "application/dash+xml; charset=utf-8");
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.status(200).send(xml);
        return;
      }
      const spec = LIVE_SPECS[rawCamId];
      const result = await fetchAndDecryptSegment(spec, rawFile);
      if (result.status !== 200 || !result.data) {
        res.status(result.status || 502).end();
        return;
      }
      const isInit = rawFile.endsWith("_init.mp4");
      res.setHeader("Content-Type", result.contentType || "video/mp4");
      res.setHeader(
        "Cache-Control",
        isInit ? "no-cache, must-revalidate" : "public, max-age=300"
      );
      res.status(200).send(result.data);
    } catch {
      res.status(502).json({ error: "Stream upstream error" });
    }
  });
  app.use("/_worker.js", (_req, res) => {
    res.status(404).end();
  });
  app.use("/assets/aistudio", (req, res, next) => {
    if (req.path === "/playerjs_898f977b.js") {
      next();
      return;
    }
    res.status(404).end();
  });
  const distDir = path.resolve(__dirname, "dist");
  const distIndex = path.join(distDir, "index.html");
  const isProd = process.env.NODE_ENV === "production" || fs2.existsSync(distIndex) && process.env.npm_lifecycle_event !== "dev";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.ENABLE_HMR === "true" ? { server: httpServer } : false,
        ws: { server: httpServer }
      },
      appType: "custom"
    });
    app.get(["/", "/index.html"], async (req, res, next) => {
      try {
        const indexPath = path.resolve(__dirname, "index.html");
        const template = fs2.readFileSync(indexPath, "utf-8");
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const html = injectSocialMetaTags(transformed, req);
        res.status(200).set({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, max-age=0"
        }).end(html);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
    app.use(async (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, "index.html");
        const template = fs2.readFileSync(indexPath, "utf-8");
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const html = injectSocialMetaTags(transformed, req);
        res.status(200).set({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, max-age=0"
        }).end(html);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const cachedProdHtml = fs2.existsSync(distIndex) ? fs2.readFileSync(distIndex, "utf-8") : null;
    app.get(["/", "/index.html"], (req, res) => {
      const template = cachedProdHtml ?? fs2.readFileSync(distIndex, "utf-8");
      const html = injectSocialMetaTags(template, req);
      res.status(200).set({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0"
      }).end(html);
    });
    app.use(express2.static(distDir, { index: false }));
    app.use((req, res) => {
      if (req.path.startsWith("/api/")) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const template = cachedProdHtml ?? fs2.readFileSync(distIndex, "utf-8");
      const html = injectSocialMetaTags(template, req);
      res.status(200).set({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0"
      }).end(html);
    });
  }
  httpServer.listen(PORT, HOST, () => {
    console.log(`CollabEXTRA server listening on http://${HOST}:${PORT}`);
    setTimeout(() => {
      void ensureEdgePeriodSynced("1").catch(() => {
      });
      void ensureEdgePeriodSynced("2").catch(() => {
      });
    }, 400);
  });
}
void startServer();
