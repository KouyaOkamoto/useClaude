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
    static List<String> files = List.of();
    private static boolean skipAll;

    private enum Step { NONE, INTO, OVER, OUT }
    private static Step step = Step.NONE;
    private static int stepDepth;
    private static Thread stepThread;

    private static Map<Object, Integer> ids = new IdentityHashMap<>();
    private static List<Object> objects = new ArrayList<>();

    static void begin(List<String> fileNames, String points) {
        files = fileNames;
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
            int f = c < 0 ? -1 : files.indexOf(p.substring(0, c));
            if (f >= 0) s.add(key(f, Integer.parseInt(p.substring(c + 1))));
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
