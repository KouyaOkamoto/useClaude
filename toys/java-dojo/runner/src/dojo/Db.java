package dojo;

import dojo.pg.PgConnection;
import dojo.pg.PgDriver;
import dojo.pg.Native;

/**
 * 判定（隠しテスト）から DB を扱うための補助。ユーザーのコードからは使わない。
 * - reset: DB をまっさらにして問題の初期データを入れる（テストごとに呼ぶ）
 * - table: SQL の結果を正規形の文字列にする（判定後の DB の中身を比べる。js/pg.js の canonTable）
 * - exec: テストの準備の SQL を流す（数に入れない）
 * - queries: ドライバ経由で送られた SQL の数（N+1 の確認）
 * - openResources: close されていない Connection / Statement / ResultSet の数（try-with-resources の確認）
 */
public final class Db {
    private Db() { }

    static {
        PgDriver.register();
    }

    public static void reset(String setup) {
        PgConnection.forgetSessions();
        call("{\"op\":\"reset\",\"setup\":" + quote(setup) + "}");
    }

    public static String table(String sql) {
        String res = call("{\"op\":\"table\",\"sql\":" + quote(sql) + ",\"ordered\":true,\"rollback\":true}");
        return field(res, "text");
    }

    public static void exec(String sql) {
        call("{\"op\":\"exec\",\"sql\":" + quote(sql) + "}");
    }

    /** close されていないリソース（例: "Connection 0 / Statement 0 / ResultSet 0"） */
    public static String openResources() {
        return PgConnection.openResources();
    }

    public static int queries() {
        return Integer.parseInt(field(call("{\"op\":\"count\"}"), "count"));
    }

    private static String call(String req) {
        String res = Native.call(req);
        if (res.startsWith("{\"error\"")) throw new IllegalStateException("DB の準備に失敗しました: " + field(res.substring(9), "message"));
        return res;
    }

    /** {"name":値} から値を取り出す（ここで使う形だけ読む） */
    private static String field(String json, String name) {
        int k = json.indexOf("\"" + name + "\":");
        if (k < 0) return "";
        int i = k + name.length() + 3;
        if (json.charAt(i) != '"') {
            int j = i;
            while (j < json.length() && "-0123456789.".indexOf(json.charAt(j)) >= 0) j++;
            return json.substring(i, j);
        }
        StringBuilder sb = new StringBuilder();
        for (i++; i < json.length(); i++) {
            char c = json.charAt(i);
            if (c == '"') break;
            if (c == '\\') {
                char e = json.charAt(++i);
                switch (e) {
                    case 'n' -> sb.append('\n');
                    case 't' -> sb.append('\t');
                    case 'r' -> sb.append('\r');
                    case 'u' -> { sb.append((char) Integer.parseInt(json.substring(i + 1, i + 5), 16)); i += 4; }
                    default -> sb.append(e);
                }
            } else {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String quote(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        return sb.append('"').toString();
    }
}
