import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;

/**
 * メソッドとパスでハンドラーを選ぶルーター（W2 で自作したものの完成版）。
 *   Router r = new Router();
 *   r.get("/users/{id}", req -> HttpResponse.ok(req.pathParam("id")));
 * - {name} の部分は1区切り分にマッチし、req.pathParam("name") で取れる
 * - 固定の区切りが多いルートほど優先（"/users/me" は "/users/{id}" より先）
 * - パスに合うルートがなければ 404、パスは合うがメソッドが違えば 405（Allow ヘッダーつき）
 */
public class Router implements Handler {
    private record Route(String method, String[] parts, Handler handler) { }

    private final List<Route> routes = new ArrayList<>();

    public Router add(String method, String pattern, Handler handler) {
        routes.add(new Route(method, split(pattern), handler));
        return this;
    }

    public Router get(String pattern, Handler h) { return add("GET", pattern, h); }

    public Router post(String pattern, Handler h) { return add("POST", pattern, h); }

    public Router put(String pattern, Handler h) { return add("PUT", pattern, h); }

    public Router patch(String pattern, Handler h) { return add("PATCH", pattern, h); }

    public Router delete(String pattern, Handler h) { return add("DELETE", pattern, h); }

    @Override
    public HttpResponse handle(HttpRequest request) throws Exception {
        String[] path = split(request.path());
        Route best = null;
        int bestScore = -1;
        TreeSet<String> allowed = new TreeSet<>();
        for (Route r : routes) {
            int score = score(r.parts(), path);
            if (score < 0) continue;
            allowed.add(r.method());
            if (r.method().equals(request.method()) && score > bestScore) {
                best = r;
                bestScore = score;
            }
        }
        if (best == null) {
            if (allowed.isEmpty()) return HttpResponse.text(404, "Not Found");
            return HttpResponse.text(405, "Method Not Allowed").header("Allow", String.join(", ", allowed));
        }
        for (int i = 0; i < path.length; i++) {
            String p = best.parts()[i];
            if (isParam(p)) request.setPathParam(p.substring(1, p.length() - 1), path[i]);
        }
        return best.handler().handle(request);
    }

    /** 合わなければ -1。合えば固定の区切りの数 */
    private static int score(String[] pattern, String[] path) {
        if (pattern.length != path.length) return -1;
        int fixed = 0;
        for (int i = 0; i < path.length; i++) {
            if (isParam(pattern[i])) {
                if (path[i].isEmpty()) return -1;
            } else if (pattern[i].equals(path[i])) {
                fixed++;
            } else {
                return -1;
            }
        }
        return fixed;
    }

    private static boolean isParam(String part) {
        return part.startsWith("{") && part.endsWith("}");
    }

    private static String[] split(String path) {
        String p = path.startsWith("/") ? path.substring(1) : path;
        return p.isEmpty() ? new String[0] : p.split("/", -1);
    }

    /** 登録済みのルートの一覧（"GET /users/{id}" の形） */
    public List<String> routes() {
        List<String> out = new ArrayList<>();
        for (Route r : routes) out.add(r.method() + " /" + String.join("/", r.parts()));
        return out;
    }

}
