package ide;

import java.io.File;
import java.io.IOException;
import java.net.URLClassLoader;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import org.apache.tomcat.JarScanType;

/**
 * Spring を使うアプリの WEB-INF/lib。jar のクラスを配備のたびに読み直すと、直すたびに何十秒も待つので、jar が同じあいだは読み込んだものを使い回す
 * （Spring Boot DevTools と同じ考え方。プロジェクトのクラスは毎回読み直す）。jar の中の static の値も残るので、サーバーを止めたら捨てる。
 * Spring を使わないアプリは、これまでどおり Tomcat に任せる。
 * pom.xml の jar（js/maven.js）は、WEB-INF/lib に写さず、メモリーの上のもの（/str）をここで読む。/files を同時に読むと、CheerpJ はあるファイルを「ない」と答えたり、何 GB も使って落ちたりする。
 */
final class Libs {
    private static final Map<String, Libs> KEPT = new HashMap<>();

    private final String key;
    final URLClassLoader loader;
    /** web-fragment.xml か META-INF/resources のある jar と、TLD のある jar。ほかは Tomcat に調べさせない */
    private final Set<String> fragments = new HashSet<>(), tlds = new HashSet<>();

    private Libs(String key, File[] jars) throws IOException {
        this.key = key;
        loader = new JarLoader("WEB-INF/lib", Arrays.asList(jars), Libs.class.getClassLoader()) {
            @Override protected void entry(File jar, String n) {
                if (!n.startsWith("META-INF/")) return;
                if (n.endsWith(".tld")) tlds.add(jar.getName());
                if (n.equals("META-INF/web-fragment.xml") || n.startsWith("META-INF/resources/")) fragments.add(jar.getName());
            }
        };
    }

    /** 使い回す jar。Spring も pom.xml も使わないアプリなら null。classPath は、コンパイルに使ったもの */
    static synchronized Libs of(String folder, String classPath) throws IOException {
        File[] placed = new File(folder, "WEB-INF/lib").listFiles((d, n) -> n.endsWith(".jar"));
        File[] maven = Arrays.stream(classPath.split(File.pathSeparator)).filter(p -> p.startsWith("/str/")).map(File::new).toArray(File[]::new);
        File[] jars = java.util.stream.Stream.concat(placed == null ? java.util.stream.Stream.empty() : Arrays.stream(placed), Arrays.stream(maven)).toArray(File[]::new);
        if (maven.length == 0 && Arrays.stream(jars).noneMatch(f -> f.getName().startsWith("spring-core-"))) {
            drop(KEPT.remove(folder));
            return null;
        }
        Arrays.sort(jars);
        StringBuilder key = new StringBuilder();
        for (File f : jars) key.append(f.getName()).append(' ').append(f.length()).append(' ').append(f.getPath().startsWith("/str/") ? 0 : f.lastModified()).append('\n');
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
