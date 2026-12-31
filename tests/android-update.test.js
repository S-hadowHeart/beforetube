import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeUpdateState,
  formatBytes,
  appUpdateBodyHtml,
  appUpdateModalHtml,
} from '../public/js/android-update.js';

test('normalizeUpdateState rejects malformed updater payloads and clamps progress', () => {
  const fallback = normalizeUpdateState({
    state: 'available',
    currentVersion: '2.0.3',
    latestVersion: 'v2.0.4',
    updateAvailable: true,
    releaseUrl: 'https://github.com/S-hadowHeart/beforetube/releases/tag/v2.0.4',
    sizeBytes: 26000000,
    progress: 42,
    canInstall: true,
  });
  assert.equal(fallback.state, 'available');
  assert.equal(fallback.latestVersion, '2.0.4');
  assert.equal(fallback.progress, 42);

  const repaired = normalizeUpdateState(
    {
      state: 'evil-state',
      progress: 999,
      currentVersion: '<script>',
      latestVersion: '2.0.4; drop table',
      releaseUrl: 'http://evil.example/release',
      sizeBytes: -5,
      bytesDownloaded: 'NaN',
    },
    fallback,
  );
  assert.equal(repaired.state, 'idle');
  assert.equal(repaired.progress, 100);
  assert.equal(repaired.currentVersion, '');
  assert.equal(repaired.latestVersion, '');
  assert.equal(repaired.releaseUrl, '');
  assert.equal(repaired.sizeBytes, 0);
  assert.equal(repaired.bytesDownloaded, 0);
  // Fields omitted from malformed input keep the previous snapshot.
  assert.equal(repaired.canInstall, true);

  // Fields omitted on a partial event inherit the previous snapshot.
  const partial = normalizeUpdateState({ state: 'downloading', progress: 10 }, fallback);
  assert.equal(partial.state, 'downloading');
  assert.equal(partial.latestVersion, '2.0.4');
  assert.equal(partial.updateAvailable, true);
  assert.equal(partial.sizeBytes, 26000000);
  assert.equal(partial.progress, 10);
});

test('formatBytes produces human-readable download sizes', () => {
  assert.equal(formatBytes(0), '');
  assert.equal(formatBytes(1536), '2 KB');
  assert.equal(formatBytes(26293707), '25.1 MB');
  assert.equal(formatBytes(-10), '');
});

test('appUpdateBodyHtml renders every updater state with safe actions', () => {
  const available = appUpdateBodyHtml({
    state: 'available',
    currentVersion: '2.0.3',
    latestVersion: '2.0.4',
    sizeBytes: 26293707,
    releaseUrl: 'https://github.com/S-hadowHeart/beforetube/releases/tag/v2.0.4',
  });
  assert.match(available, /Installed<\/small><strong>v2\.0\.3/);
  assert.match(available, /Latest release<\/small><strong>v2\.0\.4/);
  assert.match(available, /25\.1 MB download/);
  assert.match(available, /data-update-action="download"/);
  assert.match(available, /releases\/tag\/v2\.0\.4/);

  const upToDate = appUpdateBodyHtml({
    state: 'up-to-date',
    currentVersion: '2.0.3',
    latestVersion: '2.0.3',
  });
  assert.match(upToDate, /up to date/i);
  assert.doesNotMatch(upToDate, /Latest release/);
  assert.match(upToDate, /data-update-action="check"/);

  const downloading = appUpdateBodyHtml({
    state: 'downloading',
    currentVersion: '2.0.3',
    latestVersion: '2.0.4',
    sizeBytes: 1000,
    bytesDownloaded: 500,
    progress: 50,
  });
  assert.match(downloading, /role="progressbar"/);
  assert.match(downloading, /aria-valuenow="50"/);
  assert.match(downloading, /width:50%/);
  assert.match(downloading, /data-update-action="cancel"/);

  const permission = appUpdateBodyHtml({
    state: 'permission-required',
    currentVersion: '2.0.3',
    latestVersion: '2.0.4',
    message: 'Allow <b>BeforeTube</b> then come back.',
  });
  assert.match(permission, /Allow &lt;b&gt;BeforeTube&lt;\/b&gt; then come back\./);
  assert.match(permission, /data-update-action="permission"/);

  const failed = appUpdateBodyHtml({
    state: 'error',
    currentVersion: '2.0.3',
    message: '<img src=x onerror=alert(1)>',
  });
  assert.doesNotMatch(failed, /<img/);
  assert.match(failed, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(failed, /data-update-action="download"/);
});

test('appUpdateBodyHtml hides a latest release that is not newer than the installed build', () => {
  const dev = appUpdateBodyHtml({
    state: 'up-to-date',
    currentVersion: '2.0.3',
    latestVersion: '2.0.2',
  });
  assert.match(dev, /Installed<\/small><strong>v2\.0\.3/);
  assert.doesNotMatch(dev, /Latest release/);
  assert.match(dev, /No newer release than v2\.0\.3 is available\./);

  const same = appUpdateBodyHtml({
    state: 'up-to-date',
    currentVersion: '2.0.3',
    latestVersion: '2.0.3',
  });
  assert.doesNotMatch(same, /Latest release/);
});

test('appUpdateModalHtml wraps the body with an accessible dialog', () => {
  const html = appUpdateModalHtml({ state: 'checking', currentVersion: '2.0.3' });
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="app-update-title"/);
  assert.match(html, /id="app-update-body"/);
  assert.match(html, /Checking GitHub Releases/);
  assert.match(html, /data-action="close-modal"/);
});
