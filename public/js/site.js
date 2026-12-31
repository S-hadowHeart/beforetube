// Tiny progressive enhancement for the standalone /about, /android, /privacy
// pages: register the service worker and wire the "Install web app" button.
// Everything here degrades gracefully when the browser has no install prompt.

let deferredPrompt = null;
const buttons = () => Array.from(document.querySelectorAll('[data-pwa-install]'));

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    window.navigator.standalone === true
  );
}

function refreshInstallButtons() {
  const standalone = isStandalone();
  for (const button of buttons()) {
    if (standalone) {
      button.hidden = true;
      continue;
    }
    if (deferredPrompt) {
      button.hidden = false;
      button.disabled = false;
      button.textContent = button.dataset.labelReady || 'Install web app';
    }
  }
  for (const note of document.querySelectorAll('[data-pwa-waiting]')) {
    note.hidden = Boolean(deferredPrompt) || standalone;
  }
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event;
  refreshInstallButtons();
});

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  refreshInstallButtons();
});

for (const button of buttons()) {
  button.hidden = true;
  button.addEventListener('click', async () => {
    if (!deferredPrompt) {
      refreshInstallButtons();
      return;
    }
    const prompt = deferredPrompt;
    deferredPrompt = null;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      // Ignore a dismissed or failed prompt; the browser menu still works.
    }
    refreshInstallButtons();
  });
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

refreshInstallButtons();

// In-app APK update card on /android when this page is shown inside the
// BeforeTube Android app. The main app shell has its own update modal; this
// gives the Android page inside the APK the same native updater.
async function setupInAppUpdate() {
  const panel = document.getElementById('in-app-update');
  const body = document.getElementById('in-app-update-body');
  if (!panel || !body || !/ BeforeTubeAndroid\//.test(navigator.userAgent || '')) return;
  let update;
  try {
    update = await import('./android-update.js');
  } catch {
    return;
  }
  if (!update.hasNativeUpdater()) return;
  const updater = update.createAndroidUpdater({
    onUpdate(next, prev) {
      const changed =
        !prev ||
        prev.state !== next.state ||
        prev.message !== next.message ||
        prev.updateAvailable !== next.updateAvailable ||
        prev.latestVersion !== next.latestVersion ||
        prev.currentVersion !== next.currentVersion ||
        prev.canInstall !== next.canInstall ||
        prev.releaseUrl !== next.releaseUrl;
      if (changed) body.innerHTML = update.appUpdateBodyHtml(next);
      else if (next.state === 'downloading') update.patchAppUpdateProgress(body, next);
    },
  });
  if (!updater.setup()) return;
  update.bindUpdateActions(body, updater);
  panel.hidden = false;
  updater.autoCheck();
}

void setupInAppUpdate();
