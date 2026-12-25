package ide;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executor;
import java.util.concurrent.ScheduledExecutorService;

import org.apache.catalina.Context;
import org.apache.catalina.Lifecycle;
import org.apache.catalina.Wrapper;
import org.apache.catalina.connector.Connector;
import org.apache.catalina.startup.Tomcat;
import org.apache.coyote.ActionCode;
import org.apache.coyote.ActionHook;
import org.apache.coyote.Adapter;
import org.apache.coyote.InputBuffer;
import org.apache.coyote.OutputBuffer;
import org.apache.coyote.ProtocolHandler;
import org.apache.coyote.Request;
import org.apache.coyote.Response;
import org.apache.coyote.UpgradeProtocol;
import org.apache.tomcat.util.net.ApplicationBufferHandler;
import org.apache.tomcat.util.net.SSLHostConfig;

/** 本物の Tomcat 11 を、ソケットを使わずに動かす。リクエストは Service Worker → JavaScript → request() と届く */
final class Web {
    private Web() { }

    private static Tomcat tomcat;
    private static MemoryProtocol protocol;
    private static int worker;
    private static org.apache.tomcat.util.digester.Digester contextDigester;
    static volatile String classPath = "";

    static synchronized int nextWorker() { return worker++ % 10 + 1; }

    static void start(String home) throws Exception {
        // ログは Eclipse のコンソールと同じ1行の書式で
        System.setProperty("java.util.logging.SimpleFormatter.format", "%4$s: %5$s%6$s%n");
        System.setProperty("org.apache.catalina.startup.EXIT_ON_INIT_FAILURE", "false");
        File base = new File(home);
        new File(base, "webapps").mkdirs();
        tomcat = new Tomcat();
        tomcat.setBaseDir(home);
        tomcat.setPort(8080);
        protocol = new MemoryProtocol();
        Connector c = new Connector(protocol);
        c.setPort(8080);
        c.setURIEncoding("UTF-8");
        tomcat.setConnector(c);
        tomcat.getHost();
        tomcat.enableNaming();
        tomcat.getEngine().setBackgroundProcessorDelay(-1);
        tomcat.getServer().setUtilityThreads(1);
        tomcat.start();
    }

    static void stop() throws Exception {
        if (tomcat == null) return;
        try {
            tomcat.stop();
            tomcat.destroy();
        } finally {
            tomcat = null;
            protocol = null;
            Libs.clear();
        }
    }

    private static final class StrongMap extends org.apache.tomcat.util.collections.ManagedConcurrentWeakHashMap<Object, Object> {
        private final java.util.Map<Object, Object> map = new java.util.concurrent.ConcurrentHashMap<>();
        @Override public Object get(Object key) { return map.get(key); }
        @Override public Object put(Object key, Object value) { return map.put(key, value); }
        @Override public void maintain() { }
    }

    /** クラスの注釈の控えは弱参照の表にあり、CheerpJ では入れた直後に消えることがある（NullPointerException になる）。普通の表に替える */
    private static org.apache.tomcat.InstanceManager keepAnnotations(org.apache.tomcat.InstanceManager m) {
        try {
            java.lang.reflect.Field f = org.apache.catalina.core.DefaultInstanceManager.class.getDeclaredField("annotationCache");
            f.setAccessible(true);
            f.set(m, new StrongMap());
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
        return m;
    }

    static void deploy(String context, String folder, String cp) throws Exception {
        classPath = cp;
        JspCompiler.FRESH.clear();
        Context old = (Context) tomcat.getHost().findChild(context);
        if (old != null) {
            tomcat.getHost().removeChild(old);
            old.destroy();
        }
        Libs libs = Libs.of(folder, cp);
        // Tomcat.addWebapp は追加と同時に開始してしまうので、同じ準備を自分でして、設定してから追加する
        org.apache.catalina.core.StandardContext ctx = new org.apache.catalina.core.StandardContext() {
            @Override public org.apache.tomcat.InstanceManager createInstanceManager() { return keepAnnotations(super.createInstanceManager()); }
        };
        ctx.setPath(context);
        ctx.setName(context);
        ctx.setDocBase(folder);
        ctx.setParentClassLoader(libs == null ? Web.class.getClassLoader() : libs.loader);
        ctx.addLifecycleListener(new Tomcat.DefaultWebXmlListener());
        ctx.addLifecycleListener(event -> {
            if (!event.getType().equals(Lifecycle.CONFIGURE_START_EVENT)) return;
            useJavac(event.getLifecycle());
            // jar のクラス。Spring のアプリでは JarLoader が、利用者のクラスでは Build が、もう済ませている
            if (libs == null && ctx.getLoader().getClassLoader() instanceof org.apache.catalina.loader.WebappClassLoaderBase l) {
                l.addTransformer(new java.lang.instrument.ClassFileTransformer() {
                    @Override public byte[] transform(ClassLoader loader, String name, Class<?> c, java.security.ProtectionDomain d, byte[] code) {
                        byte[] b = Reflect.adapt(code);
                        return b == code ? null : b;
                    }
                });
            }
        });
        org.apache.catalina.startup.ContextConfig config = new org.apache.catalina.startup.ContextConfig() {
            // 使い回す理由は、org/apache/tomcat/util/descriptor/web/WebXmlParser.java
            @Override protected org.apache.tomcat.util.digester.Digester createContextDigester() {
                if (contextDigester == null) contextDigester = super.createContextDigester();
                contextDigester.reset();
                return contextDigester;
            }
            // jar の全部のクラスから @WebServlet などを探すと、Spring では 20 秒かかる。Spring Boot を main から動かすときも、jar の中は探さない
            @Override protected void processAnnotationsJar(java.net.URL url, org.apache.tomcat.util.descriptor.web.WebXml fragment, boolean handlesTypesOnly, java.util.Map<String, JavaClassCacheEntry> cache) {
                if (libs == null) super.processAnnotationsJar(url, fragment, handlesTypesOnly, cache);
            }
        };
        config.setDefaultWebXml(tomcat.noDefaultWebXmlPath());
        ctx.addLifecycleListener(config);
        ctx.setSessionTimeout(30);
        // 配備し直しても、セッションを引き継ぐ（Serializable でない値は、本物の再読み込みと同じく消える）。
        // 置き場所が既定の作業フォルダーだと、古いほうを捨てるときに一緒に消えてしまう
        File sessions = new File(tomcat.getServer().getCatalinaBase(), "sessions");
        sessions.mkdirs();
        org.apache.catalina.session.StandardManager manager = new org.apache.catalina.session.StandardManager();
        manager.setPathname(new File(sessions, context.replace('/', '#') + ".ser").getPath());
        ctx.setManager(manager);
        // 停止のときのメモリリークの検査は、ここでは調べられずに警告が出るだけなのでしない
        ctx.setClearReferencesRmiTargets(false);
        ctx.setClearReferencesThreadLocals(false);
        // 既定では5秒のあいだ古い中身を返すので、直した JSP がすぐに反映されない
        org.apache.catalina.webresources.StandardRoot resources = new org.apache.catalina.webresources.StandardRoot(ctx) {
            // CheerpJ では、いくつものスレッドが同時にファイルを探すと、あるのに「ない」（404）になることがある。
            // 起動して最初の同時アクセスでは1つずつにしても起きるので、なかったときは探し直す
            @Override protected synchronized org.apache.catalina.WebResource getResource(String path, boolean validate, boolean useClassLoaderResources) {
                org.apache.catalina.WebResource r = super.getResource(path, validate, useClassLoaderResources);
                for (int i = 0; i < 2 && !r.exists(); i++) r = super.getResource(path, validate, useClassLoaderResources);
                return r;
            }
            // 使い回すときは、親のクラスローダーが読む
            @Override protected void processWebInfLib() throws org.apache.catalina.LifecycleException {
                if (libs == null) super.processWebInfLib();
            }
        };
        resources.setCachingAllowed(false);
        ctx.setResources(resources);
        // Tomcat 10 以降の conf/web.xml の既定値
        ctx.setRequestCharacterEncoding("UTF-8");
        ctx.setResponseCharacterEncoding("UTF-8");
        org.apache.tomcat.util.scan.StandardJarScanner scanner = new org.apache.tomcat.util.scan.StandardJarScanner();
        scanner.setScanClassPath(false);
        scanner.setScanManifest(false);
        if (libs != null) scanner.setJarScanFilter((type, jar) -> libs.scans(type, jar));
        ctx.setJarScanner(scanner);
        File xml = new File(folder, "META-INF/context.xml");
        if (xml.isFile()) ctx.setConfigFile(xml.toURI().toURL());
        tomcat.getHost().addChild(ctx);
        if (ctx.getState() == org.apache.catalina.LifecycleState.FAILED || !ctx.getState().isAvailable()) {
            throw new IllegalStateException("Web アプリケーション " + context + " を開始できませんでした。コンソールのログを見てください");
        }
    }

    /** 待ち受けの代わり。Adapter（Tomcat の中身への入口）を受け取って持っておくだけ */
    static final class MemoryProtocol implements ProtocolHandler {
        private Adapter adapter;
        private Executor executor;
        private ScheduledExecutorService utility;
        @Override public Adapter getAdapter() { return adapter; }
        @Override public void setAdapter(Adapter a) { adapter = a; }
        @Override public Executor getExecutor() { return executor; }
        @Override public void setExecutor(Executor e) { executor = e; }
        @Override public ScheduledExecutorService getUtilityExecutor() { return utility; }
        @Override public void setUtilityExecutor(ScheduledExecutorService e) { utility = e; }
        @Override public void init() { }
        @Override public void start() { }
        @Override public void pause() { }
        @Override public void resume() { }
        @Override public void stop() { }
        @Override public void destroy() { }
        @Override public void closeServerSocketGraceful() { }
        @Override public long awaitConnectionsClose(long waitMillis) { return 0; }
        @Override public boolean isSendfileSupported() { return false; }
        @Override public void addSslHostConfig(SSLHostConfig c) { }
        @Override public void addSslHostConfig(SSLHostConfig c, boolean replace) { }
        @Override public SSLHostConfig[] findSslHostConfigs() { return new SSLHostConfig[0]; }
        @Override public void addUpgradeProtocol(UpgradeProtocol p) { }
        @Override public UpgradeProtocol[] findUpgradeProtocols() { return new UpgradeProtocol[0]; }
        @Override public String getId() { return "http-nio-8080"; }
    }

    static void request(int id, String method, String uri, String query, String headers, byte[] body) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Response res = new Response();
        try {
            Request req = new Request();
            req.setResponse(res);
            ActionHook hook = (code, arg) -> {
                switch (code) {
                    case REQ_HOST_ADDR_ATTRIBUTE -> req.remoteAddr().setString("127.0.0.1");
                    case REQ_PEER_ADDR_ATTRIBUTE -> req.peerAddr().setString("127.0.0.1");
                    case REQ_HOST_ATTRIBUTE -> req.remoteHost().setString("localhost");
                    case REQ_LOCAL_ADDR_ATTRIBUTE -> req.localAddr().setString("127.0.0.1");
                    case REQ_LOCAL_NAME_ATTRIBUTE -> req.localName().setString("localhost");
                    case REQ_LOCALPORT_ATTRIBUTE -> req.setLocalPort(8080);
                    case REQ_REMOTEPORT_ATTRIBUTE -> req.setRemotePort(50000);
                    case COMMIT -> res.setCommitted(true);
                    case IS_IO_ALLOWED, IS_ERROR, ASYNC_IS_ASYNC, ASYNC_IS_STARTED, ASYNC_IS_COMPLETING, ASYNC_IS_DISPATCHING, ASYNC_IS_TIMINGOUT, ASYNC_IS_ERROR,
                         ASYNC_DISPATCHED, IS_TRAILER_FIELDS_READY, IS_TRAILER_FIELDS_SUPPORTED, REQUEST_BODY_FULLY_READ ->
                        ((java.util.concurrent.atomic.AtomicBoolean) arg).set(code == ActionCode.IS_IO_ALLOWED);
                    case ASYNC_START -> throw new UnsupportedOperationException("非同期サーブレットには対応していません");
                    default -> { }
                }
            };
            org.apache.coyote.MemoryHook.set(req, res, hook);
            req.setInputBuffer(new InputBuffer() {
                private boolean done = body.length == 0;
                @Override public int doRead(ApplicationBufferHandler handler) {
                    if (done) return -1;
                    done = true;
                    handler.setByteBuffer(ByteBuffer.wrap(body));
                    return body.length;
                }
                @Override public int available() { return done ? 0 : body.length; }
            });
            res.setOutputBuffer(new OutputBuffer() {
                @Override public int doWrite(ByteBuffer chunk) {
                    byte[] b = new byte[chunk.remaining()];
                    chunk.get(b);
                    out.writeBytes(b);
                    return b.length;
                }
                @Override public long getBytesWritten() { return out.size(); }
            });
            req.scheme().setString("http");
            req.setMethod(method);
            byte[] u = uri.getBytes(StandardCharsets.UTF_8);
            req.requestURI().setBytes(u, 0, u.length);
            if (!query.isEmpty()) {
                byte[] q = query.getBytes(StandardCharsets.UTF_8);
                req.queryString().setBytes(q, 0, q.length);
            }
            req.protocol().setString("HTTP/1.1");
            req.serverName().setString("localhost");
            req.setServerPort(8080);
            String[] h = headers.split("\0", -1);
            for (int i = 0; i + 1 < h.length; i += 2) {
                byte[] v = h[i + 1].getBytes(StandardCharsets.UTF_8);
                req.getMimeHeaders().addValue(h[i]).setBytes(v, 0, v.length);
            }
            if (body.length > 0) req.setContentLength(body.length);
            req.markStartTime();
            protocol.adapter.service(req, res);
            StringBuilder sb = new StringBuilder();
            if (res.getContentType() != null) sb.append("Content-Type\0").append(res.getContentType()).append('\0');
            for (int i = 0; i < res.getMimeHeaders().size(); i++) {
                sb.append(res.getMimeHeaders().getName(i)).append('\0').append(res.getMimeHeaders().getValue(i)).append('\0');
            }
            Native.response(id, res.getStatus(), sb.toString(), out.toByteArray());
        } catch (Throwable e) {
            if (!(e instanceof Rt.Stopped)) e.printStackTrace();
            Native.response(id, 500, "Content-Type\0text/plain;charset=UTF-8\0", Main.trace(e).getBytes(StandardCharsets.UTF_8));
        }
    }

    /** JSP を、いつもの javac でコンパイルさせる設定 */
    static void useJavac(Lifecycle context) {
        if (((Context) context).findChild("jsp") instanceof Wrapper w) {
            w.addInitParameter("compilerClassName", JspCompiler.class.getName());
            w.addInitParameter("development", "true");
            w.addInitParameter("modificationTestInterval", "0");
        }
    }
}
