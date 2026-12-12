import { INITIAL_LIVE_STREAMS, INITIAL_VIDEOS } from '../data/mediaCatalog';
import { AppView, VideoItem } from '../types/media';

export const DEFAULT_SITE_NAME = 'CollabEXTRA';
export const DEFAULT_SITE_TITLE = 'CollabEXTRA – PBB EXTRA VODs & Live Streams';
export const DEFAULT_SITE_DESCRIPTION =
  'Watch PBB EXTRA full episode VOD replays and live streams in one place on CollabEXTRA, with fast playback and instant sharing.';
export const DEFAULT_SOCIAL_IMAGE = '/og/collabextra-default.png';

export interface ResolvedPageMetadata {
  title: string;
  description: string;
  siteName: string;
  type: 'website' | 'video.other';
  url: string;
  twitterCard: 'summary_large_image' | 'summary';
  image?: string;
  imageAlt?: string;
  imageType?: string;
  structuredData: Record<string, unknown>;
}

export function resolveSocialShareImageUrl(rawThumbnailUrl: string, origin?: string): string {
  const trimmed = (rawThumbnailUrl || '').trim();
  const baseUrl = trimmed || DEFAULT_SOCIAL_IMAGE;

  let resolved = baseUrl;
  if (resolved.startsWith('/') && origin) {
    const cleanOrigin = origin.replace(/\/+$/, '');
    resolved = `${cleanOrigin}${resolved}`;
  }

  // Convert Cloudinary AVIF/WebP thumbnails to high-resolution JPEG for universal social crawler support
  if (
    resolved.includes('res.cloudinary.com/') &&
    resolved.includes('/image/upload/') &&
    !resolved.includes('/f_jpg')
  ) {
    resolved = resolved.replace('/image/upload/', '/image/upload/w_1200,f_jpg/');
  }

  return resolved;
}

export function inferImageMimeType(imageUrl: string): string | undefined {
  if (imageUrl.startsWith('data:image/jpeg') || imageUrl.startsWith('data:image/jpg')) {
    return 'image/jpeg';
  }
  if (imageUrl.startsWith('data:image/png')) return 'image/png';
  if (imageUrl.startsWith('data:image/webp')) return 'image/webp';
  const clean = imageUrl.split('#')[0].split('?')[0].toLowerCase();
  if (imageUrl.includes('/f_jpg') || clean.endsWith('.jpg') || clean.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  return undefined;
}

export function formatIsoDuration(durationSeconds: number): string | undefined {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return undefined;
  const total = Math.floor(durationSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  let iso = 'PT';
  if (hours > 0) iso += `${hours}H`;
  if (minutes > 0) iso += `${minutes}M`;
  if (seconds > 0 || iso === 'PT') iso += `${seconds}S`;
  return iso;
}

function buildCanonicalUrl(origin: string, requestUrl?: string): string {
  const cleanOrigin = (origin || 'https://collabextra.dpdns.org').replace(/\/+$/, '');
  if (!requestUrl) return `${cleanOrigin}/`;
  try {
    const parsed = new URL(requestUrl, cleanOrigin);
    return `${cleanOrigin}${parsed.pathname}${parsed.search}`;
  } catch {
    return `${cleanOrigin}/`;
  }
}

export function buildPageMetadata(options: {
  page?: AppView;
  video?: VideoItem | null;
  origin?: string;
  requestUrl?: string;
  startSeconds?: number;
  liveThumbnails?: Record<string, string>;
  shareThumbnailUrl?: string;
}): ResolvedPageMetadata {
  const origin = (options.origin || 'https://collabextra.dpdns.org').replace(/\/+$/, '');
  const url = buildCanonicalUrl(origin, options.requestUrl);
  const video = options.video ?? null;

  if (video) {
    const rawThumbnail = video.isLive
      ? options.shareThumbnailUrl?.trim() ||
        options.liveThumbnails?.[video.id]?.trim() ||
        video.thumbnailSrc?.trim() ||
        DEFAULT_SOCIAL_IMAGE
      : video.thumbnailSrc?.trim() || '';
    const image = rawThumbnail ? resolveSocialShareImageUrl(rawThumbnail, origin) : undefined;
    const imageType = image ? inferImageMimeType(image) : undefined;
    const title = `${video.title} | ${DEFAULT_SITE_NAME}`;
    const description = video.isLive
      ? `Watch ${video.title} live stream on ${DEFAULT_SITE_NAME}. Tune in now for real-time PBB EXTRA coverage and viewer updates.`
      : `Watch ${video.title} (${video.durationLabel}, ${video.resolution}) on ${DEFAULT_SITE_NAME}. ${video.description}`;
    const isoDuration = formatIsoDuration(video.durationSeconds);

    const videoSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: video.title,
      description,
      ...(image ? { thumbnailUrl: [image] } : {}),
      url,
      author: {
        '@type': 'Organization',
        name: video.creator || DEFAULT_SITE_NAME,
      },
      publisher: {
        '@type': 'Organization',
        name: DEFAULT_SITE_NAME,
      },
      ...(isoDuration ? { duration: isoDuration } : {}),
      ...(video.isLive
        ? {
            publication: {
              '@type': 'BroadcastEvent',
              isLiveBroadcast: true,
            },
          }
        : {}),
    };

    return {
      title,
      description,
      siteName: DEFAULT_SITE_NAME,
      type: 'video.other',
      url,
      twitterCard: image ? 'summary_large_image' : 'summary',
      image,
      imageAlt: image ? video.title : undefined,
      imageType,
      structuredData: videoSchema,
    };
  }

  if (options.page === 'video') {
    const image = resolveSocialShareImageUrl(DEFAULT_SOCIAL_IMAGE, origin);
    const title = `Videos – PBB EXTRA VOD Replays | ${DEFAULT_SITE_NAME}`;
    const description =
      'Browse and watch all PBB EXTRA full episode VOD replays on CollabEXTRA with instant thumbnails, viewer stats, and timestamp sharing.';

    return {
      title,
      description,
      siteName: DEFAULT_SITE_NAME,
      type: 'website',
      url,
      twitterCard: 'summary_large_image',
      image,
      imageAlt: title,
      imageType: inferImageMimeType(image),
      structuredData: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url,
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: INITIAL_VIDEOS.map((item, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            item: {
              '@type': 'VideoObject',
              name: item.title,
              description: item.description,
              thumbnailUrl: resolveSocialShareImageUrl(item.thumbnailSrc, origin),
              url: `${origin}/?page=video&id=${encodeURIComponent(item.id)}`,
              ...(formatIsoDuration(item.durationSeconds)
                ? { duration: formatIsoDuration(item.durationSeconds) }
                : {}),
            },
          })),
        },
      },
    };
  }

  if (options.page === 'live') {
    const title = `Live Streams – PBB EXTRA Channels | ${DEFAULT_SITE_NAME}`;
    const description =
      'Watch PBB EXTRA live streams in real time on CollabEXTRA with multi-camera feeds and live viewer counts.';

    const onlineWithThumb = INITIAL_LIVE_STREAMS.find(
      (stream) => !stream.isOffline && Boolean(options.liveThumbnails?.[stream.id]?.trim())
    );
    const rawPageImage =
      (onlineWithThumb && options.liveThumbnails?.[onlineWithThumb.id]?.trim()) ||
      DEFAULT_SOCIAL_IMAGE;
    const image = resolveSocialShareImageUrl(rawPageImage, origin);

    return {
      title,
      description,
      siteName: DEFAULT_SITE_NAME,
      type: 'website',
      url,
      twitterCard: 'summary_large_image',
      image,
      imageAlt: title,
      imageType: inferImageMimeType(image),
      structuredData: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url,
        image,
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: INITIAL_LIVE_STREAMS.map((stream, idx) => {
            const perStreamRawThumb =
              (!stream.isOffline && options.liveThumbnails?.[stream.id]?.trim()) ||
              stream.thumbnailSrc?.trim() ||
              DEFAULT_SOCIAL_IMAGE;
            return {
              '@type': 'ListItem',
              position: idx + 1,
              item: {
                '@type': 'VideoObject',
                name: stream.title,
                description: stream.description,
                thumbnailUrl: resolveSocialShareImageUrl(perStreamRawThumb, origin),
                url: `${origin}/?page=live&id=${encodeURIComponent(stream.id)}`,
                publication: {
                  '@type': 'BroadcastEvent',
                  isLiveBroadcast: true,
                },
              },
            };
          }),
        },
      },
    };
  }

  const image = resolveSocialShareImageUrl(DEFAULT_SOCIAL_IMAGE, origin);
  return {
    title: DEFAULT_SITE_TITLE,
    description: DEFAULT_SITE_DESCRIPTION,
    siteName: DEFAULT_SITE_NAME,
    type: 'website',
    url,
    twitterCard: 'summary_large_image',
    image,
    imageAlt: DEFAULT_SITE_NAME,
    imageType: inferImageMimeType(image),
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: DEFAULT_SITE_NAME,
      applicationCategory: 'EntertainmentApplication',
      operatingSystem: 'All',
      description: DEFAULT_SITE_DESCRIPTION,
      url,
      image,
    },
  };
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderMetaTagsHtml(meta: ResolvedPageMetadata): string {
  const titleEsc = escapeHtmlAttr(meta.title);
  const descEsc = escapeHtmlAttr(meta.description);
  const siteEsc = escapeHtmlAttr(meta.siteName);
  const typeEsc = escapeHtmlAttr(meta.type);
  const urlEsc = escapeHtmlAttr(meta.url);
  const jsonLd = JSON.stringify(meta.structuredData).replace(/</g, '\\u003c');

  let ogImageTags = '';
  let twitterImageTags = '';
  if (meta.image) {
    const imageEsc = escapeHtmlAttr(meta.image);
    const imageAltEsc = escapeHtmlAttr(meta.imageAlt || meta.title);
    const secureImageTag = meta.image.startsWith('https://')
      ? `\n    <meta property="og:image:secure_url" content="${imageEsc}" />`
      : '';
    const imageTypeTag = meta.imageType
      ? `\n    <meta property="og:image:type" content="${escapeHtmlAttr(meta.imageType)}" />`
      : '';
    ogImageTags = `\n    <meta property="og:image" content="${imageEsc}" />${secureImageTag}\n    <meta property="og:image:alt" content="${imageAltEsc}" />${imageTypeTag}`;
    twitterImageTags = `\n    <meta name="twitter:image" content="${imageEsc}" />\n    <meta name="twitter:image:alt" content="${imageAltEsc}" />`;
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

function upsertMetaTag(
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLMetaElement>(
    `meta[${attrName}="${attrValue}"]`
  );
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function removeMetaTag(attrName: 'name' | 'property', attrValue: string): void {
  if (typeof document === 'undefined') return;
  const el = document.head.querySelector<HTMLMetaElement>(
    `meta[${attrName}="${attrValue}"]`
  );
  if (el) {
    el.remove();
  }
}

export function applyClientDocumentMetadata(meta: ResolvedPageMetadata): void {
  if (typeof document === 'undefined') return;

  document.title = meta.title;
  upsertMetaTag('name', 'description', meta.description);
  upsertMetaTag('property', 'og:type', meta.type);
  upsertMetaTag('property', 'og:site_name', meta.siteName);
  upsertMetaTag('property', 'og:title', meta.title);
  upsertMetaTag('property', 'og:description', meta.description);
  upsertMetaTag('property', 'og:url', meta.url);

  if (meta.image) {
    upsertMetaTag('property', 'og:image', meta.image);
    if (meta.image.startsWith('https://')) {
      upsertMetaTag('property', 'og:image:secure_url', meta.image);
    } else {
      removeMetaTag('property', 'og:image:secure_url');
    }
    upsertMetaTag('property', 'og:image:alt', meta.imageAlt || meta.title);
    if (meta.imageType) {
      upsertMetaTag('property', 'og:image:type', meta.imageType);
    } else {
      removeMetaTag('property', 'og:image:type');
    }
  } else {
    removeMetaTag('property', 'og:image');
    removeMetaTag('property', 'og:image:secure_url');
    removeMetaTag('property', 'og:image:alt');
    removeMetaTag('property', 'og:image:type');
  }

  upsertMetaTag('name', 'twitter:card', meta.twitterCard);
  upsertMetaTag('name', 'twitter:title', meta.title);
  upsertMetaTag('name', 'twitter:description', meta.description);

  if (meta.image) {
    upsertMetaTag('name', 'twitter:image', meta.image);
    upsertMetaTag('name', 'twitter:image:alt', meta.imageAlt || meta.title);
  } else {
    removeMetaTag('name', 'twitter:image');
    removeMetaTag('name', 'twitter:image:alt');
  }

  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.appendChild(canonical);
  }
  canonical.setAttribute('href', meta.url);

  let ldJson = document.head.querySelector<HTMLScriptElement>(
    'script[type="application/ld+json"]'
  );
  if (!ldJson) {
    ldJson = document.createElement('script');
    ldJson.setAttribute('type', 'application/ld+json');
    document.head.appendChild(ldJson);
  }
  ldJson.textContent = JSON.stringify(meta.structuredData);
}
