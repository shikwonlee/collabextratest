export type AppView = 'welcome' | 'home' | 'video' | 'live' | 'watch';

export interface PlayerjsInstance {
  api: (command: string, value?: unknown, button?: string) => unknown;
}

export interface PlayerjsConfig {
  id: string;
  file?: string;
  poster?: string;
  title?: string;
  autoplay?: number;
  eventstracker?: number;
  eventlisteners?: number;
  cstmfs?: number;
  fsid?: string;
  nativefulldroid?: number;
  nativefullios?: number;
  landfullmobile?: number;
  [key: string]: unknown;
}

declare global {
  interface Window {
    Playerjs?: new (config: PlayerjsConfig) => PlayerjsInstance;
  }
}

export type VideoCategory = 'All' | 'Studio' | 'Architecture' | 'Nature';

export type ImageCategory = 'All' | 'Architecture' | 'Still Life' | 'Landscape';

export interface HomeSlide {
  id: string;
  title: string;
  category: string;
  imageSrc: string;
  addedAt: string;
  isCustom?: boolean;
}

export interface SkipSegment {
  startSeconds: number;
  endSeconds: number;
  label?: string;
}

export interface StorylinePart {
  id: string;
  title: string;
  startSeconds: number;
  endSeconds: number;
  description?: string;
}

export interface VideoItem {
  id: string;
  title: string;
  creator: string;
  category: Exclude<VideoCategory, 'All'>;
  durationLabel: string;
  durationSeconds: number;
  resolution: string;
  publishedAt: string;
  description: string;
  thumbnailSrc: string;
  sequenceFrames?: string[];
  videoUrl?: string;
  streamType?: 'hls' | 'dash-shaka';
  isLive?: boolean;
  isOffline?: boolean;
  skipSegment?: SkipSegment;
  storyline?: StorylinePart[];
}

export interface ImageItem {
  id: string;
  title: string;
  photographer: string;
  category: Exclude<ImageCategory, 'All'>;
  cameraSpec: string;
  capturedAt: string;
  description: string;
  src: string;
}
