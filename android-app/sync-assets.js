// android-app/sync-assets.js
// Copies local UI assets, icons, clan images, and vendor libraries into android-app/www/
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const WWW_DIR = path.join(__dirname, 'www');

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyFileSafe(src, dest) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

console.log('[SyncAssets] Bundling local UI assets into android-app/www ...');

// 1. Static CSS, icons, clan & avatar images
copyDirRecursive(path.join(PUBLIC_DIR, 'css'), path.join(WWW_DIR, 'assets', 'css'));
copyDirRecursive(path.join(PUBLIC_DIR, 'icons'), path.join(WWW_DIR, 'assets', 'icons'));
copyDirRecursive(path.join(PUBLIC_DIR, 'images', 'clan'), path.join(WWW_DIR, 'assets', 'images', 'clan'));
copyDirRecursive(path.join(PUBLIC_DIR, 'images', 'avatars'), path.join(WWW_DIR, 'assets', 'images', 'avatars'));

// 2. Shared frontend utilities (dropdown, image compressor)
copyFileSafe(path.join(PUBLIC_DIR, 'js', 'dropdown.js'), path.join(WWW_DIR, 'assets', 'js', 'dropdown.js'));
copyFileSafe(path.join(PUBLIC_DIR, 'js', 'utils', 'imageCompressor.js'), path.join(WWW_DIR, 'assets', 'js', 'imageCompressor.js'));

// 3. Local vendor bundles (Dexie.js + Bootstrap Icons) so UI works 100% offline
copyFileSafe(
  path.join(__dirname, 'node_modules', 'dexie', 'dist', 'dexie.min.js'),
  path.join(WWW_DIR, 'vendor', 'dexie.min.js')
);
copyFileSafe(
  path.join(__dirname, 'node_modules', 'bootstrap-icons', 'font', 'bootstrap-icons.min.css'),
  path.join(WWW_DIR, 'vendor', 'bootstrap-icons', 'bootstrap-icons.min.css')
);
copyDirRecursive(
  path.join(__dirname, 'node_modules', 'bootstrap-icons', 'font', 'fonts'),
  path.join(WWW_DIR, 'vendor', 'bootstrap-icons', 'fonts')
);

console.log('[SyncAssets] Done.');
