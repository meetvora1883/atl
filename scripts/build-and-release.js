#!/usr/bin/env node
// scripts/build-and-release.js
// One-Click White-Label APK Builder, Version Bumper & GitHub Release Publisher
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { execSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ANDROID_APP_DIR = path.join(ROOT, 'android-app');
const ANDROID_DIR = path.join(ANDROID_APP_DIR, 'android');
const CAP_CONFIG_PATH = path.join(ANDROID_APP_DIR, 'capacitor.config.json');
const STRINGS_XML_PATH = path.join(ANDROID_DIR, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
const BUILD_GRADLE_PATH = path.join(ANDROID_DIR, 'app', 'build.gradle');
const DIST_RELEASES_DIR = path.join(ROOT, 'dist', 'releases');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[k] = 'true';
      } else {
        args[k] = next;
        i++;
      }
    }
  }
  return args;
}

function ask(rl, q, defVal = '') {
  return new Promise((resolve) => {
    const suffix = defVal ? ` [${defVal}]` : '';
    rl.question(`${q}${suffix}: `, (ans) => {
      const trimmed = ans.trim();
      resolve(trimmed || defVal);
    });
  });
}

function bumpSemver(ver, mode = 'patch') {
  const parts = String(ver || '1.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  if (mode === 'major') return `${parts[0] + 1}.0.0`;
  if (mode === 'minor') return `${parts[0]}.${parts[1] + 1}.0`;
  if (mode === 'none') return `${parts[0]}.${parts[1]}.${parts[2]}`;
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

function readCurrentGradleVersion() {
  const content = fs.readFileSync(BUILD_GRADLE_PATH, 'utf8');
  const vcMatch = content.match(/versionCode\s+(\d+)/);
  const vnMatch = content.match(/versionName\s+"([^"]+)"/);
  return {
    versionCode: vcMatch ? parseInt(vcMatch[1], 10) : 1,
    versionName: vnMatch ? vnMatch[1] : '1.0.0',
  };
}

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, "\\'");
}

function updateEnvServerName(newName) {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  let txt = fs.readFileSync(envPath, 'utf8');
  if (/^SERVER_NAME=/m.test(txt)) {
    txt = txt.replace(/^SERVER_NAME=.*$/m, `SERVER_NAME=${newName}`);
  } else {
    txt = `SERVER_NAME=${newName}\n` + txt;
  }
  fs.writeFileSync(envPath, txt);
}

function ensureAndroidHomeEnv() {
  const env = { ...process.env };
  if (!env.ANDROID_HOME && process.env.LOCALAPPDATA) {
    const candidate = path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
    if (fs.existsSync(candidate)) env.ANDROID_HOME = candidate;
  }
  if (!env.ANDROID_SDK_ROOT && env.ANDROID_HOME) {
    env.ANDROID_SDK_ROOT = env.ANDROID_HOME;
  }
  return env;
}

function run(cmd, cwd, env) {
  console.log(`\n> ${cmd}`);
  const res = spawnSync(cmd, { cwd, env, stdio: 'inherit', shell: true });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const nonInteractive = Boolean(args.yes || args.version || args.bump);
  const rl = nonInteractive ? null : readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    const cur = readCurrentGradleVersion();
    const defaultName = process.env.SERVER_NAME || 'Castle Hunt';
    const suggestedVer = args.bump ? bumpSemver(cur.versionName, args.bump) : (args.version || cur.versionName);

    const appName = args.name || (rl ? await ask(rl, 'App Display Name', defaultName) : defaultName);
    const nextVersion = args.version || (rl ? await ask(rl, `New Version (current ${cur.versionName})`, bumpSemver(cur.versionName, 'patch')) : suggestedVer);
    const nextVersionCode = nextVersion === cur.versionName ? cur.versionCode : cur.versionCode + 1;
    const notes = args.notes || (rl ? await ask(rl, 'Release Notes', `Release v${nextVersion} for ${appName}`) : `Release v${nextVersion} for ${appName}`);
    const publishChoice = args.release || (rl ? await ask(rl, 'Commit, push to Git & publish GitHub Release? (y/n)', 'y') : 'y');
    const shouldRelease = String(publishChoice).toLowerCase().startsWith('y');

    if (rl) rl.close();

    // 1. Verify persistent release keystore exists
    const ksProps = path.join(ANDROID_DIR, 'keystore.properties');
    const ksFile = path.join(ANDROID_DIR, 'castlehunt-release.jks');
    if (!fs.existsSync(ksFile) && !process.env.ANDROID_KEYSTORE_PATH) {
      throw new Error(`Missing permanent keystore: ${ksFile}. Generate it before releasing.`);
    }
    if (!fs.existsSync(ksProps) && !process.env.ANDROID_STORE_PASS) {
      throw new Error(`Missing ${ksProps} (and ANDROID_STORE_PASS env not set).`);
    }

    // 2. Update capacitor.config.json
    const capCfg = JSON.parse(fs.readFileSync(CAP_CONFIG_PATH, 'utf8'));
    capCfg.appName = appName;
    fs.writeFileSync(CAP_CONFIG_PATH, JSON.stringify(capCfg, null, 2) + '\n');

    // 3. Update strings.xml
    let stringsXml = fs.readFileSync(STRINGS_XML_PATH, 'utf8');
    stringsXml = stringsXml
      .replace(/<string name="app_name">.*?<\/string>/, `<string name="app_name">${xmlEscape(appName)}</string>`)
      .replace(/<string name="title_activity_main">.*?<\/string>/, `<string name="title_activity_main">${xmlEscape(appName)}</string>`);
    fs.writeFileSync(STRINGS_XML_PATH, stringsXml);

    // 4. Update build.gradle versionCode & versionName
    let gradle = fs.readFileSync(BUILD_GRADLE_PATH, 'utf8');
    gradle = gradle
      .replace(/versionCode\s+\d+/, `versionCode ${nextVersionCode}`)
      .replace(/versionName\s+"[^"]+"/, `versionName "${nextVersion}"`);
    fs.writeFileSync(BUILD_GRADLE_PATH, gradle);

    // 5. Sync package versions & .env SERVER_NAME
    for (const pkgPath of [path.join(ROOT, 'package.json'), path.join(ANDROID_APP_DIR, 'package.json')]) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      pkg.version = nextVersion;
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
    }
    updateEnvServerName(appName);

    // 6. Bundle local assets & sync Capacitor Android
    const env = ensureAndroidHomeEnv();
    run('node sync-assets.js', ANDROID_APP_DIR, env);
    run(process.platform === 'win32' ? 'npx.cmd cap sync android' : 'npx cap sync android', ANDROID_APP_DIR, env);

    // 7. Compile Signed Release APK
    const gradleCmd = process.platform === 'win32' ? 'gradlew.bat assembleRelease --no-daemon' : './gradlew assembleRelease --no-daemon';
    run(gradleCmd, ANDROID_DIR, env);

    const builtApk = path.join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
    if (!fs.existsSync(builtApk)) {
      throw new Error(`Signed release APK not found at ${builtApk}`);
    }

    // 8. Copy to dist/releases/<AppName>-v<VERSION>.apk & compute SHA-256
    fs.mkdirSync(DIST_RELEASES_DIR, { recursive: true });
    const cleanName = appName.replace(/[^a-zA-Z0-9]+/g, '') || 'CastleHunt';
    const outApkName = `${cleanName}-v${nextVersion}.apk`;
    const outApkPath = path.join(DIST_RELEASES_DIR, outApkName);
    fs.copyFileSync(builtApk, outApkPath);

    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outApkPath)).digest('hex');
    const sizeMB = (fs.statSync(outApkPath).size / (1024 * 1024)).toFixed(2);

    console.log('\n========================================================');
    console.log(`APK Built: ${outApkPath} (${sizeMB} MB)`);
    console.log(`Version  : v${nextVersion} (versionCode ${nextVersionCode})`);
    console.log(`SHA-256  : ${sha256}`);
    console.log('========================================================');

    if (shouldRelease) {
      if (!args['skip-git']) {
        run('git add -A', ROOT, env);
        const st = execSync('git status --porcelain', { cwd: ROOT }).toString().trim();
        if (st) {
          run(`git commit -m "Release v${nextVersion} (${appName})"`, ROOT, env);
        }
        run(`git tag -f v${nextVersion}`, ROOT, env);
        run('git push origin main', ROOT, env);
        run(`git push origin v${nextVersion} --force`, ROOT, env);
      }

      const body = `${notes}\n\n- **App:** ${appName}\n- **Version:** v${nextVersion} (Build ${nextVersionCode})\n- **SHA256:** ${sha256}`;
      const bodyFile = path.join(DIST_RELEASES_DIR, `release-notes-v${nextVersion}.md`);
      fs.writeFileSync(bodyFile, body);

      // Create or update GitHub Release
      const checkRel = spawnSync(`gh release view v${nextVersion}`, { cwd: ROOT, env, shell: true, stdio: 'ignore' });
      if (checkRel.status === 0) {
        run(`gh release upload v${nextVersion} "${outApkPath}" --clobber`, ROOT, env);
        run(`gh release edit v${nextVersion} --notes-file "${bodyFile}" --title "${appName} v${nextVersion}"`, ROOT, env);
      } else {
        run(`gh release create v${nextVersion} "${outApkPath}" --title "${appName} v${nextVersion}" --notes-file "${bodyFile}" --latest`, ROOT, env);
      }
      console.log(`\n✅ Published GitHub Release v${nextVersion} with ${outApkName}!`);
    }
  } finally {
    if (rl) rl.close();
  }
}

main().catch((err) => {
  console.error('\n❌ Build/Release failed:', err.message);
  process.exit(1);
});
