import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * 判定と HTTP クライアントパネル用の補助（画面には出さない）。
 * リクエストは String[]{メソッド, ターゲット, 本文(null 可), ヘッダー名, 値, ヘッダー名, 値, …} で受け取る。
 * check の結果は、期待値と同じ書式の要約（JS 側の expectedHttp と同じ形）:
 *   HTTP 201
 *   Location: /users/3        ← 期待値に書いたヘッダーだけ
 *   {"id":3,"name":"Ann"}     ← JSON はキーの順番と空白を整えた形
 *   含む: "…" / 含まない: "…"
 */
public final class __Web {
    private __Web() { }

    static HttpRequest request(String[] r) {
        Map<String, String> headers = new LinkedHashMap<>();
        for (int i = 3; i + 1 < r.length; i += 2) headers.put(r[i], r[i + 1]);
        return new HttpRequest(r[0], r[1], headers, r[2] == null ? "" : r[2]);
    }

    public static String check(Handler app, String[][] before, String[] req, String[] show, int bodyMode,
                               String[] contains, String[] notContains) throws Exception {
        for (int i = 0; i < before.length; i++) {
            try {
                app.handle(request(before[i]));
            } catch (Exception e) {
                return "準備のリクエスト " + (i + 1) + "（" + before[i][0] + " " + before[i][1] + "）で例外 " + describe(e);
            }
        }
        HttpResponse res;
        try {
            res = app.handle(request(req));
        } catch (Exception e) {
            return "HTTP (例外 " + describe(e) + ")";
        }
        if (res == null) return "HTTP (レスポンスが null)";
        StringBuilder sb = new StringBuilder("HTTP ").append(res.status());
        for (String h : show) {
            String v = res.header(h);
            sb.append('\n').append(h).append(": ").append(v == null ? "(なし)" : v);
        }
        String body = res.body() == null ? "" : res.body();
        if (bodyMode == 1) sb.append('\n').append(body.isEmpty() ? "(本文なし)" : body);
        if (bodyMode == 2) {
            String c;
            try {
                c = canonical(body);
            } catch (RuntimeException e) {
                c = "(JSON として読めない) " + (body.isEmpty() ? "(本文なし)" : body);
            }
            sb.append('\n').append(c);
        }
        for (String s : contains) sb.append('\n').append(body.contains(s) ? "含む: " : "含まない: ").append(quote(s));
        for (String s : notContains) sb.append('\n').append(body.contains(s) ? "含む: " : "含まない: ").append(quote(s));
        return sb.toString();
    }

    private static String describe(Exception e) {
        Throwable t = e;
        if (t instanceof java.lang.reflect.InvocationTargetException && t.getCause() != null) t = t.getCause();
        return t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
    }

    /** HTTP クライアントパネル: 前のリクエストを順に流してから、最後のリクエストの生のレスポンスを返す */
    public static String raw(Handler app, String[][] requests) {
        StringBuilder log = new StringBuilder();
        HttpResponse res = null;
        for (int i = 0; i < requests.length; i++) {
            boolean last = i == requests.length - 1;
            try {
                res = app.handle(request(requests[i]));
            } catch (Exception e) {
                if (!last) continue;
                java.io.StringWriter w = new java.io.StringWriter();
                e.printStackTrace(new java.io.PrintWriter(w));
                String[] lines = w.toString().split("\n");
                StringBuilder trace = new StringBuilder();
                for (int k = 0; k < Math.min(lines.length, 12); k++) trace.append(lines[k]).append('\n');
                return "HTTP/1.1 500 Internal Server Error\n\n（ハンドラーが例外を投げました。本物のサーバーなら 500 になります）\n" + trace;
            }
        }
        if (res == null) return "（レスポンスが null でした）";
        log.append("HTTP/1.1 ").append(res.status()).append(' ').append(reason(res.status())).append('\n');
        for (Map.Entry<String, String> e : res.headers().entrySet()) log.append(e.getKey()).append(": ").append(e.getValue()).append('\n');
        log.append('\n').append(res.body() == null ? "" : res.body());
        return log.toString();
    }

    static String reason(int s) {
        return switch (s) {
            case 100 -> "Continue";
            case 200 -> "OK";
            case 201 -> "Created";
            case 202 -> "Accepted";
            case 204 -> "No Content";
            case 301 -> "Moved Permanently";
            case 302 -> "Found";
            case 303 -> "See Other";
            case 304 -> "Not Modified";
            case 307 -> "Temporary Redirect";
            case 308 -> "Permanent Redirect";
            case 400 -> "Bad Request";
            case 401 -> "Unauthorized";
            case 403 -> "Forbidden";
            case 404 -> "Not Found";
            case 405 -> "Method Not Allowed";
            case 409 -> "Conflict";
            case 415 -> "Unsupported Media Type";
            case 422 -> "Unprocessable Content";
            case 429 -> "Too Many Requests";
            case 500 -> "Internal Server Error";
            case 503 -> "Service Unavailable";
            default -> "";
        };
    }

    static String quote(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\"";
    }

    // ------------------------------------------------------------ JSON を比べるための正規形（JS の canonicalJson と同じ）

    static String canonical(String text) {
        int[] pos = {0};
        Object v = read(text, pos);
        skip(text, pos);
        if (pos[0] != text.length()) throw new IllegalArgumentException("余分な文字");
        StringBuilder sb = new StringBuilder();
        write(sb, v);
        return sb.toString();
    }

    private static void skip(String s, int[] p) {
        while (p[0] < s.length() && " \t\r\n".indexOf(s.charAt(p[0])) >= 0) p[0]++;
    }

    private static Object read(String s, int[] p) {
        skip(s, p);
        if (p[0] >= s.length()) throw new IllegalArgumentException("途中で終わり");
        char c = s.charAt(p[0]);
        if (c == '{') {
            p[0]++;
            TreeMap<String, Object> m = new TreeMap<>();
            skip(s, p);
            if (s.charAt(p[0]) == '}') { p[0]++; return m; }
            while (true) {
                skip(s, p);
                String k = (String) readString(s, p);
                skip(s, p);
                if (s.charAt(p[0]++) != ':') throw new IllegalArgumentException(":");
                m.put(k, read(s, p));
                skip(s, p);
                char d = s.charAt(p[0]++);
                if (d == '}') return m;
                if (d != ',') throw new IllegalArgumentException(",");
            }
        }
        if (c == '[') {
            p[0]++;
            List<Object> a = new ArrayList<>();
            skip(s, p);
            if (s.charAt(p[0]) == ']') { p[0]++; return a; }
            while (true) {
                a.add(read(s, p));
                skip(s, p);
                char d = s.charAt(p[0]++);
                if (d == ']') return a;
                if (d != ',') throw new IllegalArgumentException(",");
            }
        }
        if (c == '"') return readString(s, p);
        for (String w : new String[] {"true", "false", "null"}) {
            if (s.startsWith(w, p[0])) { p[0] += w.length(); return new Raw(w); }
        }
        int st = p[0];
        while (p[0] < s.length() && "+-0123456789.eE".indexOf(s.charAt(p[0])) >= 0) p[0]++;
        if (st == p[0]) throw new IllegalArgumentException("値がない");
        String num = new BigDecimal(s.substring(st, p[0])).stripTrailingZeros().toPlainString();
        return new Raw(num.equals("-0") ? "0" : num);
    }

    private record Raw(String text) { }

    private static Object readString(String s, int[] p) {
        if (s.charAt(p[0]) != '"') throw new IllegalArgumentException("文字列");
        p[0]++;
        StringBuilder sb = new StringBuilder();
        while (true) {
            char c = s.charAt(p[0]++);
            if (c == '"') return sb.toString();
            if (c != '\\') { sb.append(c); continue; }
            char e = s.charAt(p[0]++);
            switch (e) {
                case 'n' -> sb.append('\n');
                case 'r' -> sb.append('\r');
                case 't' -> sb.append('\t');
                case 'b' -> sb.append('\b');
                case 'f' -> sb.append('\f');
                case 'u' -> { sb.append((char) Integer.parseInt(s.substring(p[0], p[0] + 4), 16)); p[0] += 4; }
                default -> sb.append(e);
            }
        }
    }

    private static void write(StringBuilder sb, Object v) {
        if (v instanceof Raw r) {
            sb.append(r.text());
        } else if (v instanceof String s) {
            sb.append('"');
            for (char c : s.toCharArray()) {
                switch (c) {
                    case '"' -> sb.append("\\\"");
                    case '\\' -> sb.append("\\\\");
                    case '\n' -> sb.append("\\n");
                    case '\r' -> sb.append("\\r");
                    case '\t' -> sb.append("\\t");
                    case '\b' -> sb.append("\\b");
                    case '\f' -> sb.append("\\f");
                    default -> {
                        if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                        else sb.append(c);
                    }
                }
            }
            sb.append('"');
        } else if (v instanceof Map<?, ?> m) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                write(sb, e.getKey());
                sb.append(':');
                write(sb, e.getValue());
            }
            sb.append('}');
        } else {
            sb.append('[');
            boolean first = true;
            for (Object x : (List<?>) v) {
                if (!first) sb.append(',');
                first = false;
                write(sb, x);
            }
            sb.append(']');
        }
    }
}
