package ide;

import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

import org.apache.tomcat.JarScanType;

/**
 * Spring を使うアプリの WEB-INF/lib。jar のクラスを配備のたびに読み直すと、直すたびに何十秒も待つので、jar が同じあいだは読み込んだものを使い回す
 * （Spring Boot DevTools と同じ考え方。プロジェクトのクラスは毎回読み直す）。jar の中の static の値も残るので、サーバーを止めたら捨てる。
 * Spring を使わないアプリは、これまでどおり Tomcat に任せる。
 */
final class Libs {
    private static final Map<String, Libs> KEPT = new HashMap<>();

    private final String key;
    final URLClassLoader loader;
    /** web-fragment.xml か META-INF/resources のある jar と、TLD のある jar。ほかは Tomcat に調べさせない */
    private final Set<String> fragments = new HashSet<>(), tlds = new HashSet<>();

    private Libs(String key, File[] jars) throws IOException {
        this.key = key;
        List<URL> urls = new ArrayList<>();
        for (File f : jars) {
            urls.add(f.toURI().toURL());
            try (JarFile jar = new JarFile(f)) {
                for (Enumeration<JarEntry> e = jar.entries(); e.hasMoreElements();) {
                    String n = e.nextElement().getName();
                    if (!n.startsWith("META-INF/")) continue;
                    if (n.endsWith(".tld")) tlds.add(f.getName());
                    if (n.equals("META-INF/web-fragment.xml") || n.startsWith("META-INF/resources/")) fragments.add(f.getName());
                }
            }
        }
        loader = new URLClassLoader("WEB-INF/lib", urls.toArray(new URL[0]), Libs.class.getClassLoader());
    }

    /** 使い回す jar。Spring を使わないアプリなら null */
    static synchronized Libs of(String folder) throws IOException {
        File[] jars = new File(folder, "WEB-INF/lib").listFiles((d, n) -> n.endsWith(".jar"));
        if (jars == null || Arrays.stream(jars).noneMatch(f -> f.getName().startsWith("spring-core-"))) {
            drop(KEPT.remove(folder));
            return null;
        }
        Arrays.sort(jars);
        StringBuilder key = new StringBuilder();
        for (File f : jars) key.append(f.getName()).append(' ').append(f.length()).append(' ').append(f.lastModified()).append('\n');
        Libs l = KEPT.get(folder);
        if (l == null || !l.key.contentEquals(key)) {
            drop(KEPT.remove(folder));
            KEPT.put(folder, l = new Libs(key.toString(), jars));
        }
        return l;
    }

    boolean scans(JarScanType type, String jar) { return (type == JarScanType.TLD ? tlds : fragments).contains(jar); }

    static synchronized void clear() {
        KEPT.values().forEach(Libs::drop);
        KEPT.clear();
    }

    private static void drop(Libs l) {
        if (l == null) return;
        try {
            l.loader.close();
        } catch (IOException e) {
            // 閉じられなくても、もう使わない
        }
    }
}
