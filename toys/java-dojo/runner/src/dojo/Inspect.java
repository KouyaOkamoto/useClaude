package dojo;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.List;

/** 隠しテスト用の、クラスの形を調べる道具（リフレクション） */
public final class Inspect {
    private Inspect() { }

    /**
     * 不変クラスの条件を満たしているか。満たしていれば "ok"、そうでなければ足りない点を並べる。
     * 条件: クラスが final、インスタンスのフィールドがすべて private final、set で始まる public メソッドがない
     */
    public static String immutable(Class<?> c) {
        List<String> problems = new ArrayList<>();
        if (!Modifier.isFinal(c.getModifiers())) problems.add("クラスが final ではない");
        for (Field f : c.getDeclaredFields()) {
            int m = f.getModifiers();
            if (Modifier.isStatic(m) || f.isSynthetic()) continue;
            if (!Modifier.isFinal(m)) problems.add("フィールド " + f.getName() + " が final ではない");
            if (!Modifier.isPrivate(m)) problems.add("フィールド " + f.getName() + " が private ではない");
        }
        for (Method mt : c.getDeclaredMethods()) {
            if (Modifier.isPublic(mt.getModifiers()) && !Modifier.isStatic(mt.getModifiers()) && mt.getName().startsWith("set")) {
                problems.add("setter " + mt.getName() + " がある");
            }
        }
        return problems.isEmpty() ? "ok" : String.join(" / ", problems);
    }

    /** そのクラスで equals と hashCode の両方を定義しているか（"both" / "equals only" / "hashCode only" / "none"） */
    public static String equalsHashCode(Class<?> c) {
        boolean eq = declares(c, "equals", Object.class);
        boolean hc = declares(c, "hashCode");
        return eq && hc ? "both" : eq ? "equals only" : hc ? "hashCode only" : "none";
    }

    private static boolean declares(Class<?> c, String name, Class<?>... params) {
        try {
            c.getDeclaredMethod(name, params);
            return true;
        } catch (NoSuchMethodException e) {
            return false;
        }
    }

    /** 継承しているクラスの名前（Object なら "Object"） */
    public static String superName(Class<?> c) {
        return c.getSuperclass() == null ? "" : c.getSuperclass().getSimpleName();
    }
}
