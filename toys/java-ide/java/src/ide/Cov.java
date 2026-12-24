package ide;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/** カバレッジ。文ごとに h(番号) を呼ぶようにコンパイルし（Build.Mode.COVER）、通った文を覚える */
public final class Cov {
    private Cov() { }

    /** 番号は増やすだけ。前の実行のクラスが残っていても、いまの記録には混ざらない */
    private static boolean[] hits = new boolean[4096];
    private static int next;
    private static final Map<String, Unit> units = new LinkedHashMap<>();
    /** 差し込めなかったファイル */
    private static final TreeSet<String> failed = new TreeSet<>();

    /** 1 つのソースの、文の一覧。中身が同じなら、配備し直しても同じ番号を使う（それまでの記録が消えない） */
    static final class Unit {
        final String code;
        final int base = next;
        final List<List<Object>> points = new ArrayList<>();
        private int at;

        Unit(String code) { this.code = code; }

        /** kind は s（文）、t（else のない if が成り立ったとき）、e（成り立たなかったとき）。t と e は、of（t の番号）で組にする */
        String point(long line, String kind) { return point(line, kind, at); }
        int now() { return at; }

        String point(long line, String kind, int of) {
            if (at == points.size()) {
                points.add(List.of(line, kind, of));
                next++;
                if (next >= hits.length) hits = Arrays.copyOf(hits, hits.length * 2);
            }
            return "ide.Cov.h(" + (base + at++) + ");";
        }
    }

    public static void h(int id) { hits[id] = true; }

    static void start() {
        units.clear();
        failed.clear();
    }

    static Unit unit(String path, String code) {
        Unit u = units.get(path);
        if (u == null || !u.code.equals(code)) units.put(path, u = new Unit(code));
        u.at = 0;
        failed.remove(path);
        return u;
    }

    /** コンパイルできず、差し込まずに動かすことになった */
    static void drop(String path) {
        if (units.remove(path) != null) failed.add(path);
    }

    /** {"files": [{path, points: [[行, 種類, 通ったか, 組の番号]]}], "failed": [パス]} */
    static String report() {
        List<Object> files = new ArrayList<>();
        units.forEach((path, u) -> {
            List<Object> points = new ArrayList<>();
            for (int i = 0; i < u.points.size(); i++) points.add(List.of(u.points.get(i).get(0), u.points.get(i).get(1), hits[u.base + i], u.points.get(i).get(2)));
            files.add(Json.map("path", path, "code", u.code, "points", points));
        });
        return Json.of(Json.map("files", files, "failed", new ArrayList<>(failed)));
    }
}
