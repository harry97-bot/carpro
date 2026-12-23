package com.carpro.wrap;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.widget.EditText;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Looks at the newest GitHub release, downloads it when it is newer than this build, checks its SHA-256 and installs it.
 * Android refuses an update that is not signed with this app's own key, so only builds from the same key can get in.
 * While the repository is private GitHub needs a read-only token, which the owner enters once; it stays on this phone.
 */
class Updater {
    private static final String API = "https://api.github.com/repos/" + BuildConfig.UPDATE_REPO + "/releases/latest";
    private final Activity act;
    private final SharedPreferences prefs;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private File waiting;                                         // downloaded, waiting for the "install unknown apps" switch
    private boolean busy;

    Updater(Activity a) {
        act = a;
        prefs = a.getSharedPreferences("update", Context.MODE_PRIVATE);
    }

    void close() { io.shutdownNow(); }

    void check(boolean asked) {
        if (busy) { if (asked) toast("업데이트를 확인하는 중입니다."); return; }
        busy = true;
        io.execute(() -> {
            try {
                HttpURLConnection c = open(API, "application/vnd.github+json");
                int code = c.getResponseCode();
                if (code == 404 || code == 401 || code == 403) { done(); if (asked) ui(() -> askToken(code)); return; }
                if (code != 200) throw new IOException("서버 응답 " + code);
                JSONObject rel = new JSONObject(new String(all(c.getInputStream()), "UTF-8"));
                int build = Integer.parseInt(rel.getString("tag_name").replaceAll("^.*[.v]", ""));
                if (build <= BuildConfig.VERSION_CODE) { done(); if (asked) toast("최신 버전입니다. (" + BuildConfig.VERSION_NAME + ")"); return; }
                JSONArray as = rel.getJSONArray("assets");
                for (int i = 0; i < as.length(); i++) {
                    JSONObject a = as.getJSONObject(i);
                    if (!a.getString("name").endsWith(".apk")) continue;
                    String digest = a.optString("digest", "");
                    done();
                    ui(() -> offer(rel.optString("name"), a.optString("url"), a.optLong("size"), digest));
                    return;
                }
                throw new IOException("설치 파일이 없는 버전입니다");
            } catch (Exception e) {
                done();
                if (asked) toast("업데이트를 확인하지 못했습니다: " + e.getMessage());
            }
        });
    }

    private void offer(String name, String url, long size, String digest) {
        if (act.isFinishing()) return;
        new AlertDialog.Builder(act).setTitle("새 버전이 있습니다")
            .setMessage(name + "\n현재 " + BuildConfig.VERSION_NAME + " · 내려받을 크기 " + (size / 1048576) + "MB")
            .setPositiveButton("업데이트", (d, w) -> download(url, digest))
            .setNegativeButton("나중에", null).show();
    }

    private void download(String url, String digest) {
        busy = true;
        toast("새 버전을 내려받는 중입니다. 다 받으면 설치를 시작합니다.");
        io.execute(() -> {
            File f = new File(act.getCacheDir(), "update.apk");
            try {
                HttpURLConnection c = open(url, "application/octet-stream");
                c.setReadTimeout(60000);
                if (c.getResponseCode() != 200) throw new IOException("서버 응답 " + c.getResponseCode());
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                    byte[] b = new byte[65536];
                    for (int n; (n = in.read(b)) > 0; ) { md.update(b, 0, n); out.write(b, 0, n); }
                }
                StringBuilder hex = new StringBuilder("sha256:");
                for (byte x : md.digest()) hex.append(String.format("%02x", x));
                if (digest.startsWith("sha256:") && !digest.equalsIgnoreCase(hex.toString())) throw new IOException("받은 파일이 원본과 다릅니다");
                done();
                ui(() -> install(f));
            } catch (Exception e) {
                f.delete();
                done();
                toast("업데이트를 받지 못했습니다: " + e.getMessage());
            }
        });
    }

    private void install(File f) {
        if (!act.getPackageManager().canRequestPackageInstalls()) {
            waiting = f;
            new AlertDialog.Builder(act).setTitle("설치 권한이 필요합니다")
                .setMessage("다음 화면에서 이 앱의 설치를 허용하면 업데이트를 이어서 진행합니다. 한 번만 하면 됩니다.")
                .setPositiveButton("설정 열기", (d, w) -> act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName()))))
                .setNegativeButton("취소", (d, w) -> waiting = null).show();
            return;
        }
        io.execute(() -> {
            try {
                PackageInstaller pi = act.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(act.getPackageName());
                // from Android 12, an app that installed itself may update itself without asking again
                if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                int id = pi.createSession(p);
                try (PackageInstaller.Session s = pi.openSession(id)) {
                    try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("carpro", 0, f.length())) {
                        byte[] b = new byte[65536];
                        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                        s.fsync(out);
                    }
                    Intent i = new Intent(act, InstallReceiver.class).setPackage(act.getPackageName());
                    int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    s.commit(PendingIntent.getBroadcast(act, id, i, fl).getIntentSender());
                }
            } catch (Exception e) {
                toast("설치를 시작하지 못했습니다: " + e.getMessage());
            }
        });
    }

    void resume() {
        if (waiting != null && act.getPackageManager().canRequestPackageInstalls()) { File f = waiting; waiting = null; install(f); }
    }

    private void askToken(int code) {
        EditText t = new EditText(act);
        t.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        t.setHint("github_pat_...");
        new AlertDialog.Builder(act).setTitle("업데이트 연결")
            .setMessage(code == 401 ? "저장된 토큰이 만료됐거나 올바르지 않습니다. 새 토큰을 넣어 주세요."
                : "저장소가 비공개라 읽기 전용 토큰이 필요합니다. GitHub에서 carpro 저장소의 Contents 읽기 권한만 준 토큰을 넣어 주세요. 이 휴대폰에만 저장됩니다.")
            .setView(t)
            .setPositiveButton("저장하고 확인", (d, w) -> { prefs.edit().putString("token", t.getText().toString().trim()).apply(); check(true); })
            .setNegativeButton("닫기", null).show();
    }

    /** GitHub hands private downloads to a storage host; the token must not follow the redirect there. */
    private HttpURLConnection open(String url, String accept) throws IOException {
        String token = prefs.getString("token", "");
        for (int hop = 0; hop < 5; hop++) {
            URL u = new URL(url);
            if (!"https".equals(u.getProtocol())) throw new IOException("안전하지 않은 주소입니다");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(12000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Accept", accept);
            c.setRequestProperty("User-Agent", "carpro-android");
            if (!token.isEmpty() && "api.github.com".equals(u.getHost())) c.setRequestProperty("Authorization", "Bearer " + token);
            int code = c.getResponseCode();
            if (code < 300 || code > 399) return c;
            url = new URL(u, c.getHeaderField("Location")).toString();
            c.disconnect();
        }
        throw new IOException("주소 이동이 너무 많습니다");
    }

    private static byte[] all(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
        return o.toByteArray();
    }

    private void done() { ui(() -> busy = false); }
    private void ui(Runnable r) { act.runOnUiThread(() -> { if (!act.isDestroyed()) r.run(); }); }
    private void toast(String s) { ui(() -> Toast.makeText(act, s, Toast.LENGTH_LONG).show()); }
}
