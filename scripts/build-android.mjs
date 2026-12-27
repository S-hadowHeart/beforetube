#!/usr/bin/env node
// Builds the self-contained BeforeTube Android APK without Gradle or Android
// Studio: a WebView shell + JNI bridge + bundled Node.js runtime (nodejs-mobile)
// + the exact same zero-dependency web app from this repository.
//
// Requirements (all command-line, no Android Studio needed):
//   - JDK 17+                      set JAVA_HOME (keytool, javac, apksigner, d8)
//   - Android SDK                  set ANDROID_HOME (or ANDROID_SDK_ROOT) with:
//       platforms;android-35
//       build-tools;35.0.1
//       ndk;27.2.12479018          (any recent NDK r27+ works via BT_NDK)
//   - `zip` and `unzip` on PATH
//
// Usage:
//   JAVA_HOME=... ANDROID_HOME=... npm run android:build
//
// Output:
//   dist/beforetube-android.apk
//   dist/beforetube-android.apk.sha256
//
// Environment overrides:
//   ANDROID_HOME / ANDROID_SDK_ROOT   Android SDK root
//   JAVA_HOME                         JDK 17+ root
//   BT_BUILD_TOOLS                    build-tools directory (default: newest under SDK)
//   BT_PLATFORM_JAR                   android.jar (default: SDK platforms/android-35)
//   BT_NDK                            NDK directory (default: newest under SDK/ndk)
//   BT_NODE_RUNTIME_DIR               extracted nodejs-mobile dir with bin/arm64-v8a/libnode.so
//                                     and include/node/ (default: .cache/nodejs-mobile/<ver>)
//   BT_CACHE_DIR                      cache directory (default: .cache)
//   BT_KEYSTORE, BT_KEYSTORE_PASS,    release signing key. When unset, a key is created
//   BT_KEY_ALIAS, BT_KEY_PASS,        once at android/keystore/release.keystore together
//   BT_KEY_DN                         with android/keystore/keystore.properties (gitignored).
//                                     Back it up: updates must be signed with the same key.
//   BT_SKIP_STRIP=1                   keep debug symbols in the bundled libnode.so
//   BT_ABI=arm64-v8a|x86_64           native ABI (default arm64-v8a; x86_64 is for
//                                     emulator testing only — phones need arm64-v8a)
//   BT_OUTPUT                         APK output path (default dist/beforetube-android.apk)

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const APP_DIR = path.join(ANDROID_DIR, 'app');
const BUILD_DIR = path.join(ANDROID_DIR, 'build');
const DIST_DIR = path.join(ROOT, 'dist');

const APP_VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const APP_MANIFEST = readFileSync(path.join(APP_DIR, 'AndroidManifest.xml'), 'utf8');
const APP_VERSION_CODE = Number(APP_MANIFEST.match(/android:versionCode="(\d+)"/)?.[1] || 0);
const MANIFEST_VERSION_NAME = APP_MANIFEST.match(/android:versionName="([^"]+)"/)?.[1];
const NODE_MOBILE_VERSION = '24.24.0-0';
const NODE_MOBILE_ZIP = `nodejs-mobile-android-${NODE_MOBILE_VERSION}.zip`;
const NODE_MOBILE_URL = `https://github.com/digidem/nodejs-mobile/releases/download/v${NODE_MOBILE_VERSION}/${NODE_MOBILE_ZIP}`;
// SHA-256 of the downloaded nodejs-mobile-android-24.24.0-0.zip (Node.js 24.24.0).
const NODE_MOBILE_SHA256 = '8d563b4b51c3308a5ae97553294c890725b0bd71d7a2d24a2ba77d74115dbbc7';
const DEFAULT_ABI = 'arm64-v8a';
// ABI → NDK clang target triple and STL directory. arm64-v8a is what releases
// ship; x86_64 is handy for testing inside an Android emulator on a computer.
const ABI_TARGETS = {
  'arm64-v8a': { clang: 'aarch64-linux-android24', stlDir: 'aarch64-linux-android' },
  x86_64: { clang: 'x86_64-linux-android24', stlDir: 'x86_64-linux-android' },
};
const ABI = process.env.BT_ABI || DEFAULT_ABI;
const MIN_SDK = 24;

const C = {
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
};

class BuildError extends Error {}

function fail(message) {
  throw new BuildError(message);
}

function step(message) {
  console.log(`\n${C.bold('▸')} ${message}`);
}

function info(message) {
  console.log(`  ${C.dim(message)}`);
}

function run(label, command, args, { cwd = ROOT, env = {}, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    if (allowFailure) return result;
    fail(`${label} could not run: ${result.error.message}`);
  }
  if (result.status !== 0 && !allowFailure) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    fail(`${label} failed (exit ${result.status}).\n$ ${command} ${args.join(' ')}\n${output}`);
  }
  return result;
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function isDirectory(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function versionParts(name) {
  return name
    .split(/[.\-]/)
    .map((part) => parseInt(part.replace(/[^\d].*$/, ''), 10) || 0);
}

function newestDirectory(parent, filter = () => true) {
  if (!isDirectory(parent)) return null;
  const dirs = readdirSync(parent)
    .filter((name) => isDirectory(path.join(parent, name)) && filter(name))
    .sort((a, b) => {
      const pa = versionParts(a);
      const pb = versionParts(b);
      for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
        const diff = (pb[i] || 0) - (pa[i] || 0);
        if (diff) return diff;
      }
      return a.localeCompare(b);
    });
  return dirs.length ? path.join(parent, dirs[0]) : null;
}

function locateToolchain() {
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (process.env.HOME ? path.join(process.env.HOME, 'Library/Android/sdk') : '');
  if (!sdk || !isDirectory(sdk)) {
    fail(
      'Android SDK not found.\n' +
        'Install the command-line tools and packages, then set ANDROID_HOME:\n' +
        '  sdkmanager "platforms;android-35" "build-tools;35.0.1" "ndk;27.2.12479018"\n' +
        '  export ANDROID_HOME=/path/to/android-sdk',
    );
  }

  const buildTools = process.env.BT_BUILD_TOOLS || newestDirectory(path.join(sdk, 'build-tools'));
  if (!buildTools || !isDirectory(buildTools)) {
    fail(`Android build-tools not found under ${path.join(sdk, 'build-tools')}.`);
  }
  for (const tool of ['aapt2', 'd8', 'apksigner', 'zipalign']) {
    if (!existsSync(path.join(buildTools, tool))) {
      fail(`Required build-tool "${tool}" is missing from ${buildTools}. Install build-tools;35.0.1 or newer.`);
    }
  }

  const platformJar =
    process.env.BT_PLATFORM_JAR || path.join(sdk, 'platforms', 'android-35', 'android.jar');
  if (!existsSync(platformJar)) {
    fail(`android.jar not found at ${platformJar}. Install platforms;android-35 or set BT_PLATFORM_JAR.`);
  }

  const ndk = process.env.BT_NDK || newestDirectory(path.join(sdk, 'ndk'));
  if (!ndk || !isDirectory(ndk)) {
    fail(
      `Android NDK not found under ${path.join(sdk, 'ndk')}.\n` +
        'Install one with: sdkmanager "ndk;27.2.12479018" (or set BT_NDK).',
    );
  }

  const hostTag = process.platform === 'darwin' ? 'darwin-x86_64' : 'linux-x86_64';
  const toolchainBin = path.join(ndk, 'toolchains', 'llvm', 'prebuilt', hostTag, 'bin');
  if (!isDirectory(toolchainBin)) {
    fail(`No LLVM toolchain for this host (${hostTag}) in ${ndk}.`);
  }

  let javaHome = process.env.JAVA_HOME;
  if (!javaHome || !existsSync(path.join(javaHome, 'bin', 'javac'))) {
    const javac = run('locate javac', 'which', ['javac'], { allowFailure: true });
    if (javac.status !== 0) {
      fail('JDK 17+ not found. Set JAVA_HOME to a JDK installation (javac, keytool, java are required).');
    }
    javaHome = path.resolve(path.dirname(javac.stdout.trim()), '..');
  }
  const javaBin = path.join(javaHome, 'bin');
  const env = { JAVA_HOME: javaHome, PATH: `${javaBin}:${process.env.PATH}` };

  if (!existsSync(path.join(buildTools, 'aapt2'))) fail(`aapt2 missing from ${buildTools}`);
  const agpRequired = 35;
  const btMajor = versionParts(path.basename(buildTools))[0] || 0;
  if (btMajor < agpRequired) {
    info(`Warning: build-tools ${path.basename(buildTools)} is older than 35; continuing anyway.`);
  }

  return { sdk, buildTools, platformJar, ndk, hostTag, toolchainBin, env, javaHome };
}

async function ensureNodeRuntime(cacheDir) {
  if (process.env.BT_NODE_RUNTIME_DIR) {
    const dir = path.resolve(process.env.BT_NODE_RUNTIME_DIR);
    if (!existsSync(path.join(dir, 'bin', ABI, 'libnode.so')) || !existsSync(path.join(dir, 'include', 'node', 'node.h'))) {
      fail(`BT_NODE_RUNTIME_DIR=${dir} does not contain bin/${ABI}/libnode.so and include/node/node.h`);
    }
    return dir;
  }

  const runtimeDir = path.join(cacheDir, 'nodejs-mobile', NODE_MOBILE_VERSION);
  const marker = path.join(runtimeDir, '.complete');
  const libnode = path.join(runtimeDir, 'bin', ABI, 'libnode.so');
  if (existsSync(marker) && existsSync(libnode) && existsSync(path.join(runtimeDir, 'include', 'node', 'node.h'))) {
    return runtimeDir;
  }

  mkdirSync(cacheDir, { recursive: true });
  const zipPath = path.join(cacheDir, NODE_MOBILE_ZIP);

  if (!existsSync(zipPath) || sha256File(zipPath) !== NODE_MOBILE_SHA256) {
    info(`Downloading ${NODE_MOBILE_ZIP} (~75 MB, Node.js 24.24.0 for Android)…`);
    let response;
    try {
      response = await fetch(NODE_MOBILE_URL, { redirect: 'follow' });
    } catch (error) {
      fail(`Could not download nodejs-mobile runtime: ${error.message}\n${NODE_MOBILE_URL}`);
    }
    if (!response.ok) fail(`Download failed (HTTP ${response.status}): ${NODE_MOBILE_URL}`);
    const buf = Buffer.from(await response.arrayBuffer());
    const temporary = `${zipPath}.part`;
    writeFileSync(temporary, buf);
    renameSync(temporary, zipPath);
  }

  const digest = sha256File(zipPath);
  if (digest !== NODE_MOBILE_SHA256) {
    rmSync(zipPath, { force: true });
    fail(
      `nodejs-mobile zip checksum mismatch.\n  expected ${NODE_MOBILE_SHA256}\n  got      ${digest}\n` +
        'The corrupted download was removed; run the build again.',
    );
  }

  rmSync(runtimeDir, { recursive: true, force: true });
  mkdirSync(runtimeDir, { recursive: true });
  run('unzip nodejs-mobile runtime', 'unzip', [
    '-q',
    '-o',
    zipPath,
    `bin/${ABI}/libnode.so`,
    'include/*',
    '-d',
    runtimeDir,
  ]);
  if (!existsSync(libnode) || !existsSync(path.join(runtimeDir, 'include', 'node', 'node.h'))) {
    fail('The nodejs-mobile archive did not contain the expected libnode.so / headers.');
  }
  writeFileSync(marker, `${NODE_MOBILE_SHA256}\n`);
  return runtimeDir;
}

function copyTree(sourceDir, targetDir) {
  cpSync(sourceDir, targetDir, {
    recursive: true,
    filter: (src) => !path.basename(src).startsWith('.') && !path.basename(src).endsWith('.tmp'),
  });
}

function stageWebAssets() {
  const assetsRoot = path.join(APP_DIR, 'src', 'main', 'assets');
  const dest = path.join(assetsRoot, 'beforetube');
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });

  for (const file of ['server.js', 'package.json', 'LICENSE']) {
    copyFileSync(path.join(ROOT, file), path.join(dest, file));
  }
  copyTree(path.join(ROOT, 'src'), path.join(dest, 'src'));
  copyTree(path.join(ROOT, 'public'), path.join(dest, 'public'));

  // Seed the home feed captured at build time (if present) so the very first
  // launch has content while the on-device server refreshes from YouTube.
  const homeSrc = path.join(ROOT, 'data', 'home.json');
  if (existsSync(homeSrc)) {
    try {
      const home = JSON.parse(readFileSync(homeSrc, 'utf8'));
      if (home.cutoffDate === '2022-11-30' && Array.isArray(home.all) && home.all.length) {
        mkdirSync(path.join(dest, 'data-seed'), { recursive: true });
        copyFileSync(homeSrc, path.join(dest, 'data-seed', 'home.json'));
        info('Bundled data/home.json as the first-run home feed seed.');
      }
    } catch (error) {
      info(`Skipped home feed seed (${error.message}).`);
    }
  }

  return assetsRoot;
}

function walkFiles(dir, predicate, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

function readProperties(file) {
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index > 0) out[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return out;
}

function signingConfig(toolchain) {
  const keyDir = path.join(ANDROID_DIR, 'keystore');
  const propFile = path.join(keyDir, 'keystore.properties');
  let storeFile = process.env.BT_KEYSTORE || '';
  let storePass = process.env.BT_KEYSTORE_PASS || '';
  let alias = process.env.BT_KEY_ALIAS || 'beforetube';
  let keyPass = process.env.BT_KEY_PASS || storePass;

  if (!storeFile && existsSync(propFile)) {
    const props = readProperties(propFile);
    storeFile = props.storeFile ? path.resolve(keyDir, props.storeFile) : '';
    storePass = storePass || props.storePassword || '';
    alias = process.env.BT_KEY_ALIAS || props.keyAlias || alias;
    keyPass = process.env.BT_KEY_PASS || props.keyPassword || storePass;
  }

  if (!storeFile) {
    mkdirSync(keyDir, { recursive: true });
    storeFile = path.join(keyDir, 'release.keystore');
    if (existsSync(storeFile)) {
      fail(
        `Found ${storeFile} but no android/keystore/keystore.properties.\n` +
          'Delete the keystore to generate a new one, or set BT_KEYSTORE and BT_KEYSTORE_PASS.',
      );
    }
    storePass = randomBytes(24).toString('base64url');
    keyPass = storePass;
    alias = 'beforetube';
    const dname =
      process.env.BT_KEY_DN || 'CN=BeforeTube Release, OU=BeforeTube, O=BeforeTube contributors, C=US';
    run(
      'keytool generate release key',
      path.join(toolchain.javaHome, 'bin', 'keytool'),
      [
        '-genkeypair',
        '-keystore',
        storeFile,
        '-storetype',
        'PKCS12',
        '-alias',
        alias,
        '-keyalg',
        'RSA',
        '-keysize',
        '3072',
        '-validity',
        '10000',
        '-storepass',
        storePass,
        '-keypass',
        keyPass,
        '-dname',
        dname,
      ],
      { env: toolchain.env },
    );
    writeFileSync(
      propFile,
      `# Generated by scripts/build-android.mjs — never commit this file.\n` +
        `storeFile=release.keystore\nstorePassword=${storePass}\nkeyAlias=${alias}\nkeyPassword=${keyPass}\n`,
    );
    console.log(
      C.yellow(
        '  Created a new release signing key: android/keystore/release.keystore\n' +
          '  Back it up and keep it private. Android only accepts updates to BeforeTube\n' +
          '  that are signed with this same key (and IzzyOnDroid/F-Droid builds expect it).',
      ),
    );
  }

  if (!existsSync(storeFile)) fail(`Signing keystore not found: ${storeFile}`);
  if (!storePass) fail('No keystore password. Set BT_KEYSTORE_PASS or add android/keystore/keystore.properties.');
  return { storeFile, storePass, alias, keyPass };
}

async function main() {
  const started = Date.now();
  if (!Number.isInteger(APP_VERSION_CODE) || APP_VERSION_CODE <= 0) {
    fail('android/app/AndroidManifest.xml is missing a numeric android:versionCode.');
  }
  if (MANIFEST_VERSION_NAME !== APP_VERSION) {
    fail(
      `Version mismatch: package.json says ${APP_VERSION} but AndroidManifest.xml says ${MANIFEST_VERSION_NAME || '(missing)'}.`,
    );
  }
  const abiConfig = ABI_TARGETS[ABI];
  if (!abiConfig) fail(`Unsupported BT_ABI="${ABI}". Use one of: ${Object.keys(ABI_TARGETS).join(', ')}.`);
  step('Checking toolchain');
  const toolchain = locateToolchain();
  const { buildTools, platformJar, ndk, hostTag, toolchainBin, env } = toolchain;
  info(`JDK:          ${toolchain.javaHome}`);
  info(`Build-tools:  ${buildTools}`);
  info(`Platform jar: ${platformJar}`);
  info(`NDK:          ${ndk}`);

  const cacheDir = process.env.BT_CACHE_DIR
    ? path.resolve(process.env.BT_CACHE_DIR)
    : path.join(ROOT, '.cache');
  step(`Preparing Node.js runtime (nodejs-mobile ${NODE_MOBILE_VERSION})`);
  const runtimeDir = await ensureNodeRuntime(cacheDir);
  info(`Runtime: ${runtimeDir}`);

  step('Staging the web app assets');
  const assetsRoot = stageWebAssets();
  const assetFiles = walkFiles(path.join(assetsRoot, 'beforetube'), () => true).length;
  info(`Copied server.js, package.json, src/ and public/ (${assetFiles} files) into assets/beforetube.`);

  step('Building the Android app');
  rmSync(BUILD_DIR, { recursive: true, force: true });
  mkdirSync(BUILD_DIR, { recursive: true });
  const buildEnv = env;

  // 1. Compile resources.
  const resZip = path.join(BUILD_DIR, 'res.zip');
  run(
    'aapt2 compile',
    path.join(buildTools, 'aapt2'),
    ['compile', '--dir', path.join(APP_DIR, 'res'), '-o', resZip],
    { env: buildEnv },
  );

  // 2. Link resources + manifest + assets into a base APK and generate R.java.
  const genDir = path.join(BUILD_DIR, 'gen');
  mkdirSync(genDir, { recursive: true });
  const baseApk = path.join(BUILD_DIR, 'base.apk');
  run(
    'aapt2 link',
    path.join(buildTools, 'aapt2'),
    [
      'link',
      '-o',
      baseApk,
      '-I',
      platformJar,
      '--manifest',
      path.join(APP_DIR, 'AndroidManifest.xml'),
      '-A',
      assetsRoot,
      '--java',
      genDir,
      '--auto-add-overlay',
      resZip,
    ],
    { env: buildEnv },
  );

  // 3. Compile Java.
  const classesDir = path.join(BUILD_DIR, 'classes');
  mkdirSync(classesDir, { recursive: true });
  const javaSources = [
    ...walkFiles(genDir, (file) => file.endsWith('.java')),
    ...walkFiles(path.join(APP_DIR, 'java'), (file) => file.endsWith('.java')),
  ];
  run(
    'javac',
    path.join(toolchain.javaHome, 'bin', 'javac'),
    [
      '--release',
      '8',
      '-encoding',
      'UTF-8',
      '-Xlint:-options',
      '-classpath',
      platformJar,
      '-d',
      classesDir,
      ...javaSources,
    ],
    { env: buildEnv },
  );

  // 4. Dex with d8.
  const dexDir = path.join(BUILD_DIR, 'dex');
  mkdirSync(dexDir, { recursive: true });
  const classFiles = walkFiles(classesDir, (file) => file.endsWith('.class'));
  run(
    'd8',
    path.join(buildTools, 'd8'),
    ['--release', '--min-api', String(MIN_SDK), '--lib', platformJar, '--output', dexDir, ...classFiles],
    { env: buildEnv },
  );
  if (!existsSync(path.join(dexDir, 'classes.dex'))) fail('d8 did not produce classes.dex.');

  // 5. Compile the JNI bridge against the bundled libnode.so.
  const libDir = path.join(BUILD_DIR, 'lib', ABI);
  mkdirSync(libDir, { recursive: true });
  const clangxx = path.join(toolchainBin, `${abiConfig.clang}-clang++`);
  run(
    'clang++ JNI bridge',
    clangxx,
    [
      '-shared',
      '-fPIC',
      '-O2',
      '-std=c++20',
      '-Wall',
      '-Wextra',
      '-DNDEBUG',
      '-isystem',
      path.join(runtimeDir, 'include', 'node'),
      '-o',
      path.join(libDir, 'libnative.so'),
      path.join(APP_DIR, 'cpp', 'native-lib.cpp'),
      '-L',
      path.join(runtimeDir, 'bin', ABI),
      '-lnode',
      '-llog',
      '-Wl,--no-undefined',
      '-Wl,-z,max-page-size=16384',
    ],
    { env: buildEnv },
  );

  // 6. Package the Node runtime and its STL dependency.
  copyFileSync(path.join(runtimeDir, 'bin', ABI, 'libnode.so'), path.join(libDir, 'libnode.so'));
  const stl = path.join(ndk, 'toolchains', 'llvm', 'prebuilt', hostTag, 'sysroot', 'usr', 'lib', abiConfig.stlDir, 'libc++_shared.so');
  if (!existsSync(stl)) fail(`libc++_shared.so not found in the NDK at ${stl}`);
  copyFileSync(stl, path.join(libDir, 'libc++_shared.so'));

  // Stripping debug info shrinks the 88 MB libnode.so considerably. Dynamic
  // symbols (node::Start, JNI entry points) are preserved.
  if (!process.env.BT_SKIP_STRIP) {
    const strip = path.join(toolchainBin, 'llvm-strip');
    if (existsSync(strip)) {
      const before = statSync(path.join(libDir, 'libnode.so')).size;
      const result = run('llvm-strip libnode.so', strip, ['--strip-unneeded', path.join(libDir, 'libnode.so')], {
        allowFailure: true,
      });
      const after = existsSync(path.join(libDir, 'libnode.so')) ? statSync(path.join(libDir, 'libnode.so')).size : before;
      if (result.status === 0) info(`Stripped libnode.so: ${(before / 1048576).toFixed(1)} MB → ${(after / 1048576).toFixed(1)} MB`);
      else info('llvm-strip failed; keeping unstripped libnode.so.');
    }
  }

  // 7. Add classes.dex and native libraries to the APK.
  const stageDir = path.join(BUILD_DIR, 'apk');
  mkdirSync(path.join(stageDir, 'lib', ABI), { recursive: true });
  copyFileSync(path.join(dexDir, 'classes.dex'), path.join(stageDir, 'classes.dex'));
  for (const lib of ['libnative.so', 'libnode.so', 'libc++_shared.so']) {
    copyFileSync(path.join(libDir, lib), path.join(stageDir, 'lib', ABI, lib));
  }
  const unaligned = path.join(BUILD_DIR, 'unaligned.apk');
  copyFileSync(baseApk, unaligned);
  run(
    'zip dex + native libs',
    'zip',
    [
      '-q',
      '-X',
      unaligned,
      'classes.dex',
      `lib/${ABI}/libnative.so`,
      `lib/${ABI}/libnode.so`,
      `lib/${ABI}/libc++_shared.so`,
    ],
    { cwd: stageDir },
  );

  // 8. Align and sign.
  step('Aligning and signing the APK');
  const aligned = path.join(BUILD_DIR, 'aligned.apk');
  run(
    'zipalign',
    path.join(buildTools, 'zipalign'),
    ['-P', '16', '-f', '4', unaligned, aligned],
    { env: buildEnv },
  );
  const signing = signingConfig(toolchain);
  const outApk = process.env.BT_OUTPUT
    ? path.resolve(process.env.BT_OUTPUT)
    : path.join(DIST_DIR, 'beforetube-android.apk');
  mkdirSync(path.dirname(outApk), { recursive: true });
  run(
    'apksigner sign',
    path.join(buildTools, 'apksigner'),
    [
      'sign',
      '--ks',
      signing.storeFile,
      '--ks-key-alias',
      signing.alias,
      '--ks-pass',
      'env:BT_APKSIGNER_STORE_PASS',
      '--key-pass',
      'env:BT_APKSIGNER_KEY_PASS',
      '--out',
      outApk,
      aligned,
    ],
    {
      env: {
        ...buildEnv,
        BT_APKSIGNER_STORE_PASS: signing.storePass,
        BT_APKSIGNER_KEY_PASS: signing.keyPass,
      },
    },
  );

  const verify = run(
    'apksigner verify',
    path.join(buildTools, 'apksigner'),
    ['verify', '--verbose', '--print-certs', outApk],
    { env: buildEnv },
  );

  const sha256 = sha256File(outApk);
  // Same text as GET /download/beforetube-android.apk.sha256, so the checksum
  // verifies the file name browsers save from /download (Content-Disposition).
  writeFileSync(`${outApk}.sha256`, `${sha256}  BeforeTube-Android.apk\n`);
  const sizeMb = (statSync(outApk).size / 1048576).toFixed(1);
  const certLine = `${verify.stdout}\n${verify.stderr}`.split('\n').find((line) => line.includes('SHA-256 digest'));
  const seconds = ((Date.now() - started) / 1000).toFixed(0);

  console.log(`\n${C.green('✔ APK built')} in ${seconds}s`);
  info(`File:      ${path.relative(ROOT, outApk)} (${sizeMb} MB)`);
  info(`Version:   ${APP_VERSION} (versionCode ${APP_VERSION_CODE}) · minSdk ${MIN_SDK} · ${ABI}` + (ABI === DEFAULT_ABI ? '' : ' · test build'));
  info(`SHA-256:   ${sha256}`);
  if (certLine) info(`Signer:    ${certLine.trim()}`);
  info(`Checksum:  ${path.relative(ROOT, `${outApk}.sha256`)}`);
  console.log(
    `\nNext: install with ${C.bold('adb install -r dist/beforetube-android.apk')} or copy it to a phone.`,
  );
  console.log('The web server serves it at /download/beforetube-android.apk while dist/ exists.');
}

main().catch((error) => {
  if (error instanceof BuildError) {
    console.error(`\n${C.red('✖ Build failed:')} ${error.message}`);
  } else {
    console.error(`\n${C.red('✖ Unexpected error:')}`, error);
  }
  process.exit(1);
});
