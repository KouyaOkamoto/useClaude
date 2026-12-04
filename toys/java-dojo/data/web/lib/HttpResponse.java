import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * HTTP レスポンス（学習用の最小版）。header(...) と body(...) は自分を返すので、つなげて書ける。
 *   return HttpResponse.json(201, "{\"id\":3}").header("Location", "/users/3");
 * ヘッダー名は大文字小文字を区別せずに上書き・取得する（並びは最初に入れた順）。
 */
public class HttpResponse {
    private final int status;
    private final Map<String, String> headers = new LinkedHashMap<>();
    private String body = "";

    public HttpResponse(int status) {
        this.status = status;
    }

    /** 本文なしのレスポンス（204 など） */
    public static HttpResponse status(int status) {
        return new HttpResponse(status);
    }

    /** 200 のテキスト */
    public static HttpResponse ok(String text) {
        return text(200, text);
    }

    public static HttpResponse text(int status, String text) {
        return new HttpResponse(status).header("Content-Type", "text/plain; charset=utf-8").body(text);
    }

    public static HttpResponse json(int status, String json) {
        return new HttpResponse(status).header("Content-Type", "application/json").body(json);
    }

    public static HttpResponse html(int status, String html) {
        return new HttpResponse(status).header("Content-Type", "text/html; charset=utf-8").body(html);
    }

    /** ヘッダーを入れる（同じ名前があれば、大文字小文字を問わず置き換える） */
    public HttpResponse header(String name, String value) {
        headers.keySet().removeIf(k -> k.equalsIgnoreCase(name));
        headers.put(name, value);
        return this;
    }

    public HttpResponse body(String body) {
        this.body = body == null ? "" : body;
        return this;
    }

    public int status() {
        return status;
    }

    /** ヘッダー（大文字小文字を区別しない）。なければ null */
    public String header(String name) {
        for (Map.Entry<String, String> e : headers.entrySet()) {
            if (e.getKey().equalsIgnoreCase(name)) return e.getValue();
        }
        return null;
    }

    public Map<String, String> headers() {
        return Collections.unmodifiableMap(headers);
    }

    public String body() {
        return body;
    }

    @Override
    public String toString() {
        return "HttpResponse[" + status + " " + headers + " " + body + "]";
    }
}
