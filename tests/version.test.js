import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFile(path.join(ROOT, ...parts), 'utf8');

test('release version stays consistent across package, Android shell, PWA and docs', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  const versionCode = major * 10000 + minor * 100 + patch;

  const manifest = await read('android', 'app', 'AndroidManifest.xml');
  assert.equal(manifest.match(/android:versionName="([^"]+)"/)?.[1], pkg.version);
  assert.equal(Number(manifest.match(/android:versionCode="(\d+)"/)?.[1]), versionCode);

  const mainActivity = await read(
    'android',
    'app',
    'java',
    'com',
    'beforetube',
    'app',
    'MainActivity.java',
  );
  assert.ok(mainActivity.includes(`private String appVersion = "${pkg.version}";`));
  assert.ok(mainActivity.includes(`return "${pkg.version}";`));

  const sw = await read('public', 'sw.js');
  assert.ok(sw.includes(`const VERSION = '${pkg.version}';`));

  for (const file of ['public/index.html', 'public/android.html', 'site/index.html']) {
    const html = await read(file);
    assert.ok(html.includes(`"softwareVersion": "${pkg.version}"`), `${file} JSON-LD version`);
  }
  assert.ok((await read('public', 'android.html')).includes(`<strong>${pkg.version}</strong>`));
  assert.ok((await read('site', 'index.html')).includes(`Version ${pkg.version}`));

  const changelog = await read(
    'fastlane',
    'metadata',
    'android',
    'en-US',
    'changelogs',
    `${versionCode}.txt`,
  );
  assert.ok(changelog.trim().length > 20);
});

test('in-app updater wiring stays locked to the official repo, assets and non-exported receiver', async () => {
  const manifest = await read('android', 'app', 'AndroidManifest.xml');
  assert.ok(manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
  assert.match(
    manifest,
    /<receiver\s+android:name="\.UpdateInstallReceiver"\s+android:exported="false"\s*\/>/,
  );

  const updater = await read(
    'android',
    'app',
    'java',
    'com',
    'beforetube',
    'app',
    'AppUpdater.java',
  );
  assert.ok(updater.includes('"https://api.github.com/repos/" + REPO + "/releases/latest"'));
  assert.ok(updater.includes('static final String REPO = "S-hadowHeart/beforetube";'));
  assert.ok(updater.includes('private static final String APK_ASSET = "beforetube-android.apk";'));
  assert.ok(
    updater.includes(
      'private static final String SHA_ASSET = "beforetube-android.apk.sha256";',
    ),
  );
  assert.ok(updater.includes('String expected = "/" + REPO + "/releases/download/";'));
  assert.ok(updater.includes('MessageDigest.getInstance("SHA-256")'));
  assert.ok(updater.includes('installer.createSession(params)'));
  assert.ok(updater.includes('session.commit(statusIntent.getIntentSender())'));

  const main = await read(
    'android',
    'app',
    'java',
    'com',
    'beforetube',
    'app',
    'MainActivity.java',
  );
  for (const method of [
    'getUpdateState',
    'checkForAppUpdate',
    'downloadAppUpdate',
    'cancelAppUpdate',
    'openInstallPermission',
  ]) {
    assert.ok(main.includes(`public ${method === 'getUpdateState' ? 'String' : 'void'} ${method}()`));
  }
  assert.ok(main.includes('window.__beforetubeUpdateEvent'));
});
