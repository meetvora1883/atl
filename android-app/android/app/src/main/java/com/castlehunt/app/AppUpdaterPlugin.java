package com.castlehunt.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled = false;

    private File getUpdateDir(Context ctx) {
        File ext = ctx.getExternalCacheDir();
        return ext != null ? ext : ctx.getCacheDir();
    }

    private void deleteApksInDir(File dir) {
        if (dir == null || !dir.exists() || !dir.isDirectory()) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && f.getName().toLowerCase(Locale.US).endsWith(".apk")) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        Context ctx = getContext();
        JSObject res = new JSObject();
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            res.put("packageName", ctx.getPackageName());
            res.put("versionName", pi.versionName != null ? pi.versionName : "1.0.0");
            long vc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            res.put("versionCode", vc);
        } catch (Exception e) {
            res.put("packageName", ctx.getPackageName());
            res.put("versionName", "1.0.0");
            res.put("versionCode", 1);
        }
        res.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        res.put("model", Build.MODEL != null ? Build.MODEL : "");
        res.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "");
        call.resolve(res);
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        boolean allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getContext().getPackageManager().canRequestPackageInstalls();
        JSObject res = new JSObject();
        res.put("allowed", allowed);
        call.resolve(res);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void cleanupOldUpdates(PluginCall call) {
        Context ctx = getContext();
        deleteApksInDir(ctx.getExternalCacheDir());
        deleteApksInDir(ctx.getCacheDir());
        JSObject res = new JSObject();
        res.put("cleaned", true);
        call.resolve(res);
    }

    private HttpURLConnection openWithRedirects(String urlStr) throws Exception {
        String current = urlStr;
        for (int hops = 0; hops < 6; hops++) {
            URL url = new URL(current);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "CastleHunt-Android-Updater");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new Exception("Redirect without Location header");
                }
                current = new URL(url, loc).toString();
                continue;
            }
            return conn;
        }
        throw new Exception("Too many HTTP redirects");
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String urlStr = call.getString("url", "");
        final String expectedSha = call.getString("sha256", "").trim().toLowerCase(Locale.US);
        if (urlStr.isEmpty()) {
            call.reject("Missing APK download URL");
            return;
        }
        cancelled = false;

        executor.execute(() -> {
            Context ctx = getContext();
            File updateDir = getUpdateDir(ctx);
            deleteApksInDir(ctx.getExternalCacheDir());
            deleteApksInDir(ctx.getCacheDir());

            File outFile = new File(updateDir, "castlehunt-update.apk");
            HttpURLConnection conn = null;
            try {
                conn = openWithRedirects(urlStr);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("HTTP error " + status);
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream fos = new FileOutputStream(outFile)) {

                    byte[] buf = new byte[16384];
                    long downloaded = 0;
                    long startMs = System.currentTimeMillis();
                    long lastEmitMs = 0;
                    int read;

                    while ((read = in.read(buf)) != -1) {
                        if (cancelled) {
                            //noinspection ResultOfMethodCallIgnored
                            outFile.delete();
                            call.reject("Download cancelled");
                            return;
                        }
                        fos.write(buf, 0, read);
                        digest.update(buf, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmitMs >= 120 || (totalBytes > 0 && downloaded >= totalBytes)) {
                            lastEmitMs = now;
                            long elapsedMs = Math.max(1, now - startMs);
                            double kbps = (downloaded / 1024.0) / (elapsedMs / 1000.0);
                            int pct = totalBytes > 0 ? (int) Math.min(100, (downloaded * 100L) / totalBytes) : 0;
                            String speedText = kbps >= 1024.0
                                    ? String.format(Locale.US, "%.2f MB/s", kbps / 1024.0)
                                    : String.format(Locale.US, "%.0f KB/s", kbps);

                            JSObject ev = new JSObject();
                            ev.put("percent", pct);
                            ev.put("downloadedBytes", downloaded);
                            ev.put("totalBytes", Math.max(totalBytes, 0));
                            ev.put("kbps", Math.round(kbps));
                            ev.put("speedText", speedText);
                            notifyListeners("updateProgress", ev);
                        }
                    }
                    fos.flush();
                }

                if (!outFile.exists() || outFile.length() < 1024) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                    call.reject("Downloaded APK file is invalid or empty");
                    return;
                }

                if (!expectedSha.isEmpty()) {
                    byte[] hashBytes = digest.digest();
                    StringBuilder hex = new StringBuilder();
                    for (byte b : hashBytes) hex.append(String.format("%02x", b));
                    String actualSha = hex.toString();
                    if (!actualSha.equalsIgnoreCase(expectedSha)) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                        call.reject("SHA-256 verification failed");
                        return;
                    }
                }

                Uri apkUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("path", outFile.getAbsolutePath());
                call.resolve(res);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                if (outFile.exists()) outFile.delete();
                call.reject(e.getMessage() != null ? e.getMessage() : "Update failed");
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
