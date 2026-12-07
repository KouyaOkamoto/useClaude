package dojo.pg;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;

/**
 * PGlite（JavaScript）との橋渡し。依頼と返事は JSON の文字列（js/pg.js の PgBridge.handle）。
 * ブラウザでは CheerpJ の native メソッド call0 を JavaScript で実装している（js/java.js の natives）。
 * JavaScript 側は Promise を返す async 関数で、CheerpJ が結果を待ってから Java に戻すので、Java からは普通の同期呼び出しに見える。
 * 手元の JDK での検証では、システムプロパティ dojo.pg に書いた URL（tools/pg-server.mjs）へ HTTP で送る。
 */
public final class Native {
    private Native() { }

    private static native String call0(String request);

    public static String call(String request) {
        String url = System.getProperty("dojo.pg");
        if (url == null || url.isEmpty()) return call0(request);
        try {
            HttpURLConnection c = (HttpURLConnection) URI.create(url).toURL().openConnection(java.net.Proxy.NO_PROXY);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            byte[] body = request.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream o = c.getOutputStream()) {
                o.write(body);
            }
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                in.transferTo(buf);
                return buf.toString(StandardCharsets.UTF_8);
            }
        } catch (java.io.IOException e) {
            throw new IllegalStateException("PGlite のサーバー（" + url + "）につながりません: " + e, e);
        }
    }
}
