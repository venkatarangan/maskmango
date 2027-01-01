// "Add to Home Screen". Chrome and Edge offer an install prompt through an event; Safari (iPhone, iPad, Mac)
// and Firefox have no such API, so for them the button shows the steps instead. Nothing is stored or sent.

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type Platform = 'ios' | 'android' | 'desktop';

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; only the touch screen tells them apart.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/.test(ua) ? 'android' : 'desktop';
}

/** True when the page is already running as the installed app. */
function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export const install = $state({ platform: detectPlatform(), installed: isStandalone(), canPrompt: false });

let offer: InstallPromptEvent | null = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // our own button replaces the browser's banner
  offer = e as InstallPromptEvent;
  install.canPrompt = true;
});

window.addEventListener('appinstalled', () => {
  offer = null;
  install.canPrompt = false;
  install.installed = true;
});

/** Opens the browser's install prompt. False when there is none to open. */
export async function promptInstall(): Promise<boolean> {
  const event = offer;
  if (!event) return false;
  offer = null; // a prompt can be used only once
  install.canPrompt = false;
  await event.prompt();
  await event.userChoice;
  return true;
}
