// Registers the service worker, shows an "update available" banner and exposes the install prompt.
const BANNER_ID = 'pwa-update-banner';

function showUpdateBanner(worker) {
  if (document.getElementById(BANNER_ID)) return;
  const banner = document.createElement('div');
  banner.id = BANNER_ID;
  banner.className = 'demo-banner';
  banner.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = 'Yeni sürüm hazır.';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.textContent = 'Yenile';
  button.addEventListener('click', () => worker.postMessage({ type: 'SKIP_WAITING' }));
  banner.append(text, button);
  document.body.prepend(banner);
}

function watchForUpdates(registration) {
  if (registration.waiting && navigator.serviceWorker.controller) showUpdateBanner(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(installing);
    });
  });
}

let deferredInstallPrompt = null;
const installListeners = new Set();

/** Subscribe to install availability; callback receives a function that shows the native prompt. */
export function onInstallAvailable(callback) {
  installListeners.add(callback);
  if (deferredInstallPrompt) callback(promptInstall);
  return () => installListeners.delete(callback);
}

export async function promptInstall() {
  if (!deferredInstallPrompt) return null;
  const event = deferredInstallPrompt;
  deferredInstallPrompt = null;
  await event.prompt();
  return (await event.userChoice).outcome;
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installListeners.forEach((cb) => cb(promptInstall));
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  try {
    const registration = await navigator.serviceWorker.register('sw.js', { type: 'module', scope: './' });
    watchForUpdates(registration);
    return registration;
  } catch (error) {
    console.warn('Service worker kaydı başarısız:', error);
    return null;
  }
}

registerServiceWorker();
