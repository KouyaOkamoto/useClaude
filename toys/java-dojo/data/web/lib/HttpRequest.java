import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;

/**
 * HTTP リクエスト（学習用の最小版）。
 * - path() はクエリを除いたパス（"/users/1"）。パーセントエンコードは元のまま
 * - クエリ（?a=1&b=x%20y）はコンストラクタで読み取り、デコードして query(name) で返す
 * - ヘッダー名は大文字小文字を区別しない（header("content-type") でも取れる）
 * - pathParam / attribute は、ルーターやフィルターが後から書き込む入れ物
 */
public class HttpRequest {
    private final String method;
    private final String target;
    private final String path;
    private final Map<String, String> query = new LinkedHashMap<>();
    private final Map<String, String> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
    private final String body;
    private final Map<String, String> pathParams = new HashMap<>();
    private final Map<String, Object> attributes = new HashMap<>();

    /**
     * @param method  "GET" など
     * @param target  リクエスト行の2番目（"/users?page=2" のようにクエリを含んでよい）
     * @param headers ヘッダー（null なら空）
     * @param body    本文（null なら ""）
     */
    public HttpRequest(String method, String target, Map<String, String> headers, String body) {
        this.method = method;
        this.target = target;
        int q = target.indexOf('?');
        this.path = q < 0 ? target : target.substring(0, q);
        if (q >= 0) {
            for (String pair : target.substring(q + 1).split("&")) {
                if (pair.isEmpty()) continue;
                int eq = pair.indexOf('=');
                String k = decode(eq < 0 ? pair : pair.substring(0, eq));
                String v = eq < 0 ? "" : decode(pair.substring(eq + 1));
                query.putIfAbsent(k, v);
            }
        }
        if (headers != null) this.headers.putAll(headers);
        this.body = body == null ? "" : body;
    }

    /** ヘッダーも本文もないリクエスト */
    public static HttpRequest of(String method, String target) {
        return new HttpRequest(method, target, null, "");
    }

    /** 本文つきのリクエスト */
    public static HttpRequest of(String method, String target, String body) {
        return new HttpRequest(method, target, null, body);
    }

    private static String decode(String s) {
        return URLDecoder.decode(s, StandardCharsets.UTF_8);
    }

    public String method() {
        return method;
    }

    /** リクエスト行のターゲット（クエリつき） */
    public String target() {
        return target;
    }

    public String path() {
        return path;
    }

    /** クエリパラメーター。なければ null */
    public String query(String name) {
        return query.get(name);
    }

    public Map<String, String> queryParams() {
        return Collections.unmodifiableMap(query);
    }

    /** ヘッダー（大文字小文字を区別しない）。なければ null */
    public String header(String name) {
        return headers.get(name);
    }

    public Map<String, String> headers() {
        return Collections.unmodifiableMap(headers);
    }

    public String body() {
        return body;
    }

    /** Cookie ヘッダー（"a=1; b=2"）から1つ取り出す。なければ null */
    public String cookie(String name) {
        String all = header("Cookie");
        if (all == null) return null;
        for (String part : all.split(";")) {
            int eq = part.indexOf('=');
            if (eq > 0 && part.substring(0, eq).trim().equals(name)) return part.substring(eq + 1).trim();
        }
        return null;
    }

    /** パスパラメーター（/users/{id} の id）。ルーターが setPathParam で入れる */
    public String pathParam(String name) {
        return pathParams.get(name);
    }

    public void setPathParam(String name, String value) {
        pathParams.put(name, value);
    }

    /** フィルターからハンドラーへ値を渡す入れ物（ログイン中のユーザーなど） */
    public Object attribute(String name) {
        return attributes.get(name);
    }

    public void setAttribute(String name, Object value) {
        attributes.put(name, value);
    }

    @Override
    public String toString() {
        return method + " " + target;
    }
}
