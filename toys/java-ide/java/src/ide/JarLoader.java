package ide;

import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.security.CodeSource;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.jar.Manifest;

/** jar のクラスを、Reflect.adapt を通して読むクラスローダー。フォルダーと、クラスでないファイルは URLClassLoader に任せる */
class JarLoader extends URLClassLoader {
    private static final class Jar {
        final URL url;
        final JarFile file;
        final Manifest manifest;
        Jar(File f) throws IOException {
            url = f.toURI().toURL();
            file = new JarFile(f, false, java.util.zip.ZipFile.OPEN_READ, Runtime.version());
            manifest = file.getManifest();
        }
    }

    private final List<Jar> jars = new ArrayList<>();
    /** クラスのファイル → はじめに見つかった jar */
    private final Map<String, Jar> index = new HashMap<>();

    JarLoader(String name, List<File> path, ClassLoader parent) throws IOException {
        super(name, urls(path), parent);
        for (File f : path) {
            if (!f.getName().endsWith(".jar") || !f.isFile()) continue;
            Jar jar = new Jar(f);
            jars.add(jar);
            for (Enumeration<JarEntry> e = jar.file.entries(); e.hasMoreElements();) {
                String n = e.nextElement().getName();
                if (n.endsWith(".class")) index.putIfAbsent(n, jar);
                else entry(f, n);
            }
        }
    }

    /** jar の中の、クラスでないもの */
    protected void entry(File jar, String name) { }

    private static URL[] urls(List<File> path) throws IOException {
        URL[] u = new URL[path.size()];
        for (int i = 0; i < u.length; i++) u[i] = path.get(i).toURI().toURL();
        return u;
    }

    @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
        String path = name.replace('.', '/') + ".class";
        Jar jar = index.get(path);
        if (jar == null) return super.findClass(name);
        byte[] b;
        try (java.io.InputStream in = jar.file.getInputStream(jar.file.getJarEntry(path))) {
            b = Reflect.adapt(in.readAllBytes());
        } catch (IOException e) {
            throw new ClassNotFoundException(name, e);
        }
        int dot = name.lastIndexOf('.');
        if (dot > 0 && getDefinedPackage(name.substring(0, dot)) == null) {
            try {
                definePackage(name.substring(0, dot), jar.manifest == null ? new Manifest() : jar.manifest, jar.url);
            } catch (IllegalArgumentException e) {
                // ほかのスレッドが先に作った
            }
        }
        return defineClass(name, b, 0, b.length, new CodeSource(jar.url, (java.security.cert.Certificate[]) null));
    }

    @Override public void close() throws IOException {
        for (Jar j : jars) j.file.close();
        super.close();
    }
}
