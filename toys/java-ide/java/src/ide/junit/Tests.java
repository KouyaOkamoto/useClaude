package ide.junit;

import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.engine.JupiterTestEngine;
import org.junit.platform.commons.annotation.Testable;
import org.junit.platform.commons.support.AnnotationSupport;
import org.junit.platform.commons.support.HierarchyTraversalMode;
import org.junit.platform.engine.DiscoverySelector;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.engine.discovery.DiscoverySelectors;
import org.junit.platform.engine.support.descriptor.ClassSource;
import org.junit.platform.engine.support.descriptor.MethodSource;
import org.junit.platform.launcher.Launcher;
import org.junit.platform.launcher.LauncherDiscoveryRequest;
import org.junit.platform.launcher.TestExecutionListener;
import org.junit.platform.launcher.TestIdentifier;
import org.junit.platform.launcher.TestPlan;
import org.junit.platform.launcher.core.LauncherConfig;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;

/**
 * JUnit 5 のテストを動かして、経過を1つずつ知らせる。
 * JUnit の jar と同じクラスローダー（Main.JUnitLoader）に載るので、ide パッケージとは JDK の型だけでやり取りする
 */
public final class Tests {
    private Tests() { }

    /**
     * selection は NUL 区切りで、クラス名・「クラス名#メソッド名」・「@JUnit の番号」（失敗したテストだけの再実行）。
     * 戻り値は失敗とエラーの数
     */
    public static int run(ClassLoader loader, Collection<String> compiled, String selection, Consumer<Map<String, Object>> events, BooleanSupplier stopped) throws Exception {
        Set<DiscoverySelector> selectors = new LinkedHashSet<>();
        for (String s : selection.split("\0")) {
            if (s.isEmpty()) continue;
            if (s.startsWith("@")) {
                selectors.add(DiscoverySelectors.selectUniqueId(s.substring(1)));
                continue;
            }
            int hash = s.indexOf('#');
            String name = hash < 0 ? s : s.substring(0, hash);
            if (hash >= 0) {
                if (!compiled.contains(name)) continue;
                Class<?> c = Class.forName(name, false, loader);
                for (Method m : AnnotationSupport.findAnnotatedMethods(c, Testable.class, HierarchyTraversalMode.TOP_DOWN)) {
                    if (m.getName().equals(s.substring(hash + 1))) selectors.add(DiscoverySelectors.selectMethod(c, m));
                }
                continue;
            }
            for (String n : compiled) {
                if (!n.equals(name) && !n.startsWith(name + "$")) continue;
                Class<?> c = Class.forName(n, false, loader);
                if (hasTests(c)) selectors.add(DiscoverySelectors.selectClass(c));
            }
        }
        // 自動で探させると、クラスパスの上のファイルを全部調べに行って遅いので、使うものを決めて渡す
        Launcher launcher = LauncherFactory.create(LauncherConfig.builder()
            .enableTestEngineAutoRegistration(false).enableLauncherSessionListenerAutoRegistration(false)
            .enableLauncherDiscoveryListenerAutoRegistration(false).enableTestExecutionListenerAutoRegistration(false)
            .enablePostDiscoveryFilterAutoRegistration(false).addTestEngines(new JupiterTestEngine()).build());
        LauncherDiscoveryRequest request = LauncherDiscoveryRequestBuilder.request().selectors(new ArrayList<>(selectors))
            .enableImplicitConfigurationParameters(false).build();
        Listener listener = new Listener(events, stopped);
        launcher.execute(request, listener);
        return listener.bad;
    }

    private static boolean hasTests(Class<?> c) {
        if (c.isInterface() || Modifier.isAbstract(c.getModifiers()) || c.isAnonymousClass() || c.isLocalClass()) return false;
        // @Nested のクラスは、外側のクラスから見つかる
        if (c.isMemberClass() && !Modifier.isStatic(c.getModifiers())) return false;
        if (!AnnotationSupport.findAnnotatedMethods(c, Testable.class, HierarchyTraversalMode.TOP_DOWN).isEmpty()) return true;
        for (Class<?> n : c.getDeclaredClasses()) if (n.isAnnotationPresent(Nested.class)) return true;
        return false;
    }

    private static final class Listener implements TestExecutionListener {
        final Consumer<Map<String, Object>> events;
        final BooleanSupplier stopped;
        final Map<String, Long> times = new java.util.concurrent.ConcurrentHashMap<>();
        TestPlan plan;
        int bad;

        Listener(Consumer<Map<String, Object>> events, BooleanSupplier stopped) {
            this.events = events;
            this.stopped = stopped;
        }

        private void send(String kind, Object... keys) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("kind", kind);
            for (int i = 0; i < keys.length; i += 2) if (keys[i + 1] != null) m.put((String) keys[i], keys[i + 1]);
            events.accept(m);
        }

        private static Map<String, Object> describe(TestIdentifier t) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", t.getUniqueId());
            m.put("parent", t.getParentId().orElse(""));
            m.put("name", t.getDisplayName());
            m.put("test", t.isTest());
            t.getSource().ifPresent(s -> {
                if (s instanceof MethodSource x) {
                    m.put("cls", x.getClassName());
                    m.put("method", x.getMethodName());
                } else if (s instanceof ClassSource x) {
                    m.put("cls", x.getClassName());
                }
            });
            return m;
        }

        @Override public void testPlanExecutionStarted(TestPlan p) {
            plan = p;
            List<Object> list = new ArrayList<>();
            for (TestIdentifier root : p.getRoots()) for (TestIdentifier t : p.getDescendants(root)) list.add(describe(t));
            send("plan", "tests", list);
        }

        @Override public void dynamicTestRegistered(TestIdentifier t) { send("add", "tests", List.of(describe(t))); }

        @Override public void executionSkipped(TestIdentifier t, String reason) { send("end", "id", t.getUniqueId(), "status", "skipped", "message", reason); }

        @Override public void executionStarted(TestIdentifier t) {
            if (stopped.getAsBoolean()) return;
            times.put(t.getUniqueId(), System.nanoTime());
            send("start", "id", t.getUniqueId());
        }

        @Override public void executionFinished(TestIdentifier t, TestExecutionResult r) {
            // 停止したときに途中だったものは、失敗ではない
            if (stopped.getAsBoolean()) return;
            Throwable e = r.getThrowable().orElse(null);
            String status = switch (r.getStatus()) {
                case SUCCESSFUL -> "passed";
                case ABORTED -> "skipped"; // Assumptions
                case FAILED -> e instanceof AssertionError ? "failed" : "error";
            };
            if (r.getStatus() == TestExecutionResult.Status.FAILED) bad++;
            long from = times.getOrDefault(t.getUniqueId(), System.nanoTime());
            send("end", "id", t.getUniqueId(), "status", status, "ms", (System.nanoTime() - from) / 1_000_000, "message", e == null ? null : String.valueOf(e.getMessage()), "trace", e == null ? null : trace(e));
        }
    }

    // ------------------------------------------------------------------ スタックトレース（JUnit の中は省く）

    private static String trace(Throwable e) {
        StringBuilder sb = new StringBuilder();
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable x = e; x != null && seen.add(x); x = x.getCause()) {
            sb.append(x == e ? "" : "Caused by: ").append(x).append('\n');
            append(sb, x.getStackTrace());
        }
        return sb.toString();
    }

    private static void append(StringBuilder sb, StackTraceElement[] a) {
        // 利用者のコードより入口側は、JUnit とリフレクションのしくみなので出さない
        int end = a.length;
        while (end > 0 && inside(a[end - 1])) end--;
        boolean all = end == 0; // 利用者のコードを通っていない（設定の間違いなど）
        for (StackTraceElement x : Arrays.asList(a).subList(0, all ? Math.min(a.length, 40) : end)) {
            if (all || !inside(x) && !x.getClassName().contains("$$Lambda")) sb.append("\tat ").append(x).append('\n');
        }
    }

    private static boolean inside(StackTraceElement x) {
        return x.getClassName().matches("(org\\.junit|java|javax|jdk|sun|ide)\\..*");
    }
}
