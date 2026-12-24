package ide;

import java.lang.reflect.Array;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * デバッガ。デバッグ実行では、文ごとに l(…)、いまの変数の値も渡すようにコンパイルする（Build.instrument）。
 * 止まっている間は Native.suspend で画面からの指示を待つ。
 */
public final class Dbg {
    private Dbg() { }

    private static Set<Long> breakpoints = new HashSet<>();
    /** ソースのパス。番号はコンパイルしたコードに入るので、増やすだけで減らさない */
    private static final List<String> files = new ArrayList<>();
    private static final Map<String, Integer> fileIds = new java.util.HashMap<>();
    private static boolean skipAll;

    private enum Step { NONE, INTO, OVER, OUT }
    private static Step step = Step.NONE;
    private static int stepDepth;
    private static Thread stepThread;

    private static Map<Object, Integer> ids = new IdentityHashMap<>();
    private static List<Object> objects = new ArrayList<>();

    static synchronized int fileId(String path) {
        return fileIds.computeIfAbsent(path, p -> {
            files.add(p);
            return files.size() - 1;
        });
    }

    /** points が "-"（変数の記録）か "+"（カバレッジ）なら、デバッグではない。ブレークポイントは変えない */
    static void begin(String points) {
        if (points.equals("-") || points.equals("+")) return;
        step = Step.NONE;
        ids = new IdentityHashMap<>();
        objects = new ArrayList<>();
        setBreakpoints(points);
    }

    /** "ファイル:行\n…" */
    static void setBreakpoints(String points) {
        Set<Long> s = new HashSet<>();
        for (String p : points.split("\n")) {
            int c = p.lastIndexOf(':');
            if (c < 0) continue;
            int f = fileId(p.substring(0, c));
            s.add(key(f, Integer.parseInt(p.substring(c + 1))));
        }
        breakpoints = s;
    }

    static void skipAll(boolean skip) { skipAll = skip; }

    private static long key(int file, int line) { return (long) file << 32 | line; }

    /** 文の前。f はいまのメソッド（初期化子の中では null） */
    public static void l(Frame f, int file, int line, String names, Object... values) {
        Rt.t();
        boolean temporary = f == null;
        if (temporary) {
            f = Rt.in("\0\0<初期化>\0\0");
        }
        f.file = file;
        f.l = line;
        f.names = names;
        f.values = values;
        try {
            Rt.Stack s = Rt.stack();
            if (recording) passed(f, s);
            if (stepHere(s.size) || !skipAll && !breakpoints.isEmpty() && breakpoints.contains(key(file, line))) pause(s);
        } finally {
            if (temporary) Rt.out();
        }
    }

    private static boolean stepHere(int depth) {
        if (step == Step.NONE || Thread.currentThread() != stepThread) return false;
        return switch (step) {
            case INTO -> true;
            case OVER -> depth <= stepDepth;
            case OUT -> depth < stepDepth;
            case NONE -> false;
        };
    }

    private static void pause(Rt.Stack stack) {
        step = Step.NONE;
        List<Object> list = new ArrayList<>();
        for (int i = stack.size - 1; i >= 0; i--) {
            Frame f = stack.frames[i];
            List<Object> vars = new ArrayList<>();
            String[] names = f.names.isEmpty() ? new String[0] : f.names.split(",");
            for (int k = 0; k < names.length; k++) vars.add(value(names[k], f.values[k]));
            list.add(Json.map("method", f.part(1).isEmpty() ? f.part(2) : f.part(1) + "." + f.part(2) + "(" + f.part(3) + ")", "file", f.file < 0 ? "" : files.get(f.file), "line", f.l, "vars", vars));
        }
        RunGroup g = RunGroup.current();
        String message = Json.of(Json.map("console", g == null ? 0 : g.id, "thread", Thread.currentThread().getName(), "frames", list));
        for (;;) {
            String command = Native.suspend(message);
            switch (command.charAt(0)) {
                case 'x' -> {
                    message = Json.of(Json.map("children", children(objects.get(Integer.parseInt(command.substring(1))))));
                    continue;
                }
                case 'i' -> step = Step.INTO;
                case 'o' -> step = Step.OVER;
                case 'u' -> step = Step.OUT;
                default -> { }
            }
            stepDepth = stack.size;
            stepThread = Thread.currentThread();
            Rt.check();
            return;
        }
    }

    // ------------------------------------------------------------------ 止めずに記録する

    /** 場所。method が空でなければ、行の代わりにメソッド名で選ぶ */
    private record Place(int file, int from, int to, String method) { }

    static volatile boolean recording;
    private static List<Place> places = List.of();
    private static int left;
    private static int skipped;

    /** "ファイル\t最初の行\t最後の行\tメソッド\n…"。デバッグ用にコンパイルしたコードだけが行を記録する。例外と SQL の場所は、いつも記録する */
    static int record(String text, int limit) {
        int n = skipped;
        List<Place> list = new ArrayList<>();
        for (String p : text.split("\n")) {
            String[] x = p.split("\t", -1);
            if (x.length == 4) list.add(new Place(fileId(x[0]), Integer.parseInt(x[1]), Integer.parseInt(x[2]), x[3]));
        }
        places = list;
        left = limit;
        skipped = 0;
        recording = limit > 0;
        return n;
    }

    private static boolean full() {
        if (left > 0) {
            left--;
            return false;
        }
        skipped++;
        return true;
    }

    private static void passed(Frame f, Rt.Stack s) {
        boolean here = false;
        for (Place p : places) {
            if (p.file == f.file && (p.method.isEmpty() ? f.l >= p.from && f.l <= p.to : p.method.equals(f.part(2)) || f.part(2).startsWith("lambda$" + p.method + "$"))) {
                here = true;
                break;
            }
        }
        boolean after = f.after && !here;
        f.after = here;
        if ((here || after) && !full()) send(after ? "after" : "line", f, s, null);
    }

    static void thrown(Throwable e, Rt.Stack s) {
        if (s.size > 0 && !full()) send("throw", s.frames[s.size - 1], s, e);
    }

    /** SQL を送る直前。いちばん近い、利用者のコードの場所 */
    static void sql(int connection) {
        Rt.Stack s = Rt.stack();
        if (s.size == 0) return;
        Frame f = s.frames[s.size - 1];
        Native.event(Json.of(Json.map("type", "db", "connection", connection, "source", f.part(4), "line", f.l)));
    }

    private static void send(String kind, Frame f, Rt.Stack s, Throwable e) {
        Map<String, Object> vars = new LinkedHashMap<>();
        String[] names = f.names.isEmpty() ? new String[0] : f.names.split(",");
        for (int i = 0; i < names.length && i < f.values.length; i++) {
            if (names[i].equals("this") && !hasFields(f.values[i])) continue;
            vars.put(names[i], brief(names[i], f.values[i], 2));
        }
        Map<String, Object> m = Json.map("type", "trace", "kind", kind, "call", f.call, "depth", s.size, "class", f.part(1), "method", f.part(2), "source", f.part(4),
            "file", f.file < 0 ? "" : files.get(f.file), "line", f.l, "vars", vars);
        if (e != null) {
            m.put("exception", e.getClass().getName());
            m.put("message", message(e));
            Throwable c = e.getCause();
            if (c != null && c != e) m.put("cause", c.getClass().getName() + ": " + message(c));
        }
        Native.event(Json.of(m));
    }

    private static String message(Throwable e) {
        try {
            return String.valueOf(e.getMessage());
        } catch (Throwable x) {
            return "";
        }
    }

    private static boolean mine(Class<?> c) {
        String n = c.getName();
        int d = n.indexOf('$');
        return Rt.SOURCES.containsKey(d < 0 ? n : n.substring(0, d));
    }

    private static List<Field> fields(Object v) {
        List<Field> list = new ArrayList<>();
        for (Class<?> c = v.getClass(); c != null && mine(c); c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) if (!Modifier.isStatic(f.getModifiers()) && !f.isSynthetic()) list.add(f);
        }
        return list;
    }

    private static boolean hasFields(Object v) { return v != null && !fields(v).isEmpty(); }

    /** 1行で見せる値。利用者の toString や getter は、動きを変えることがあるので呼ばない */
    private static String brief(String name, Object v, int depth) {
        try {
            if (v == null) return "null";
            if (name.toLowerCase(java.util.Locale.ROOT).matches(".*(passw|passwd|pwd|secret|token).*") || name.equalsIgnoreCase("pass") || name.equalsIgnoreCase("pw")) return "＊＊＊";
            if (v instanceof Number || v instanceof Boolean) return v instanceof Number && mine(v.getClass()) ? type(v) : v.toString();
            if (v instanceof Character c) return "'" + c + "'";
            if (v instanceof CharSequence s && v.getClass().getName().startsWith("java.")) return Json.of(cut(s.toString()));
            if (v instanceof Enum<?> e) return type(v) + "." + e.name();
            if (v.getClass().isArray()) {
                int n = Array.getLength(v);
                List<String> l = new ArrayList<>();
                for (int i = 0; i < Math.min(n, 5) && depth > 0; i++) l.add(brief("", Array.get(v, i), depth - 1));
                return type(v).replaceFirst("\\[]", "[" + n + "]") + items(l, n, depth);
            }
            boolean library = v.getClass().getName().startsWith("java.");
            if (library && v instanceof Collection<?> c) {
                List<String> l = new ArrayList<>();
                if (depth > 0) for (Object o : c) {
                    if (l.size() >= 5) break;
                    l.add(brief("", o, depth - 1));
                }
                return type(v) + "(" + c.size() + ")" + items(l, c.size(), depth);
            }
            if (library && v instanceof Map<?, ?> map) {
                List<String> l = new ArrayList<>();
                if (depth > 0) for (Map.Entry<?, ?> e : map.entrySet()) {
                    if (l.size() >= 8) break;
                    l.add(brief("", e.getKey(), 0) + ": " + brief(e.getKey() instanceof String k ? k : "", e.getValue(), depth - 1));
                }
                return type(v) + "(" + map.size() + ")" + items(l, map.size(), depth);
            }
            if (v instanceof java.util.Optional<?> o) return o.isPresent() ? "Optional[" + brief(name, o.get(), depth) + "]" : "Optional.empty";
            if (mine(v.getClass())) {
                if (depth == 0) return type(v);
                List<String> l = new ArrayList<>();
                for (Field f : fields(v)) {
                    f.setAccessible(true);
                    l.add(f.getName() + "=" + brief(f.getName(), f.get(v), depth - 1));
                }
                return type(v) + "{" + String.join(", ", l) + "}";
            }
            // 日時や UUID など、値として使うもの
            if (v.getClass().getName().matches("java\\.(time|sql|math)\\..*|java\\.util\\.(Date|UUID|Locale)")) return type(v) + " " + cut(v.toString());
            return type(v);
        } catch (Throwable e) {
            return "（読めません: " + e.getClass().getSimpleName() + "）";
        }
    }

    private static String type(Object v) {
        String n = v.getClass().getSimpleName();
        return n.isEmpty() ? v.getClass().getName().replaceFirst(".*\\.", "") : n;
    }

    private static String cut(String s) { return s.length() > 300 ? s.substring(0, 300) + "…" : s; }

    private static String items(List<String> l, int all, int depth) {
        return depth == 0 || all == 0 ? "" : "[" + String.join(", ", l) + (l.size() < all ? ", …" : "") + "]";
    }

    private static Map<String, Object> value(String name, Object v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", name);
        if (v == null) {
            m.put("value", "null");
        } else if (v instanceof Number || v instanceof Boolean) {
            m.put("value", v.toString());
        } else if (v instanceof Character c) {
            m.put("value", c < ' ' ? String.valueOf((int) c) : c.toString());
        } else {
            Integer id = ids.get(v);
            if (id == null) {
                id = objects.size();
                ids.put(v, id);
                objects.add(v);
            }
            String type = v.getClass().getSimpleName();
            if (type.isEmpty()) type = v.getClass().getName().replaceFirst(".*\\.", "");
            if (v instanceof String s) {
                m.put("value", "\"" + (s.length() > 500 ? s.substring(0, 500) + "…" : s) + "\"");
            } else if (v.getClass().isArray()) {
                m.put("value", type.replaceFirst("\\[]", "[" + Array.getLength(v) + "]") + " (id=" + id + ")");
                if (Array.getLength(v) > 0) m.put("id", id);
            } else if (v instanceof Enum<?> e) {
                m.put("value", type + "." + e.name());
            } else {
                String size = v instanceof Collection<?> c ? " (サイズ=" + c.size() + ")" : v instanceof Map<?, ?> c ? " (サイズ=" + c.size() + ")" : "";
                boolean library = v.getClass().getName().startsWith("java.") && size.isEmpty();
                m.put("value", type + size + (library ? " " + text(v) : "") + " (id=" + id + ")");
                m.put("id", id);
            }
        }
        return m;
    }

    private static String text(Object v) {
        try {
            String s = String.valueOf(v);
            return s.length() > 200 ? s.substring(0, 200) + "…" : s;
        } catch (Throwable e) {
            return "";
        }
    }

    private static List<Object> children(Object v) {
        List<Object> list = new ArrayList<>();
        final int limit = 200;
        if (v.getClass().isArray()) {
            for (int i = 0; i < Math.min(limit, Array.getLength(v)); i++) list.add(value("[" + i + "]", Array.get(v, i)));
        } else if (v instanceof Collection<?> c) {
            int i = 0;
            for (Object o : c) {
                if (i >= limit) break;
                list.add(value("[" + i++ + "]", o));
            }
        } else if (v instanceof Map<?, ?> map) {
            int i = 0;
            for (Map.Entry<?, ?> e : map.entrySet()) {
                if (i++ >= limit) break;
                list.add(value(text(e.getKey()), e.getValue()));
            }
        } else {
            for (Class<?> c = v.getClass(); c != null && c != Object.class; c = c.getSuperclass()) {
                for (Field f : c.getDeclaredFields()) {
                    if (Modifier.isStatic(f.getModifiers()) || f.isSynthetic()) continue;
                    try {
                        f.setAccessible(true);
                        list.add(value(f.getName(), f.get(v)));
                    } catch (Throwable e) {
                        // java.base の中のフィールドは見せない
                    }
                }
            }
        }
        return list;
    }
}
