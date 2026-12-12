interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  mozCancelFullScreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

interface OrientationLockCapable {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>;
  unlock?: () => void;
}

export function isIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator?.userAgent || '';
  const isIosUa = /iPhone|iPad|iPod/i.test(ua);
  const isIpadOs =
    typeof window.navigator?.maxTouchPoints === 'number' &&
    window.navigator.maxTouchPoints > 1 &&
    /Macintosh/i.test(ua);
  return isIosUa || isIpadOs;
}

export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator?.userAgent || '';
  const isMobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
    ua
  );
  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const isIpadOs =
    typeof window.navigator?.maxTouchPoints === 'number' &&
    window.navigator.maxTouchPoints > 1 &&
    /Macintosh/i.test(ua);
  return isMobileUa || isIpadOs || (isCoarsePointer && window.innerWidth < 1024);
}

export function getFullscreenElement(): Element | null {
  const doc = document as FullscreenDocument;
  return (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement ||
    null
  );
}

export async function requestElementFullscreen(element: HTMLElement | null): Promise<boolean> {
  if (!element) return false;
  const target = element as FullscreenElement;
  try {
    if (typeof target.requestFullscreen === 'function') {
      await target.requestFullscreen({ navigationUI: 'hide' });
      return true;
    }
    if (typeof target.webkitRequestFullscreen === 'function') {
      await target.webkitRequestFullscreen();
      return true;
    }
    if (typeof target.mozRequestFullScreen === 'function') {
      await target.mozRequestFullScreen();
      return true;
    }
    if (typeof target.msRequestFullscreen === 'function') {
      await target.msRequestFullscreen();
      return true;
    }
  } catch {
    // Fullscreen may be blocked on unsupported browsers (e.g. iOS Safari) or sandboxed frames
  }
  return false;
}

export async function exitDocumentFullscreen(): Promise<void> {
  if (!getFullscreenElement()) return;
  const doc = document as FullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    } else if (typeof doc.mozCancelFullScreen === 'function') {
      await doc.mozCancelFullScreen();
    } else if (typeof doc.msExitFullscreen === 'function') {
      await doc.msExitFullscreen();
    }
  } catch {
    // Ignore exit fullscreen errors
  }
}

export async function lockLandscapeOrientation(): Promise<void> {
  try {
    const orientation = window.screen?.orientation as unknown as OrientationLockCapable | undefined;
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
    }
  } catch {
    // Screen Orientation lock requires fullscreen or supported mobile browser
  }
}

export function unlockOrientation(): void {
  try {
    const orientation = window.screen?.orientation as unknown as OrientationLockCapable | undefined;
    if (orientation && typeof orientation.unlock === 'function') {
      orientation.unlock();
    }
  } catch {
    // Ignore unlock errors
  }
}
