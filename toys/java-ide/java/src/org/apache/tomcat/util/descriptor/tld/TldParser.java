// Apache Tomcat 11.0.30 の同じ名前のクラス（Apache License 2.0）に手を入れたもの。Digester を使い回す（理由は ../web/WebXmlParser.java）。
package org.apache.tomcat.util.descriptor.tld;

import java.io.IOException;
import java.io.InputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.apache.juli.logging.Log;
import org.apache.juli.logging.LogFactory;
import org.apache.tomcat.util.descriptor.DigesterFactory;
import org.apache.tomcat.util.descriptor.XmlErrorHandler;
import org.apache.tomcat.util.digester.Digester;
import org.apache.tomcat.util.digester.RuleSet;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;

public class TldParser {
    private static final Map<String, Digester> KEPT = new ConcurrentHashMap<>();

    private final Log log = LogFactory.getLog(TldParser.class);
    private final Digester digester;
    private ClassLoader loader;

    public TldParser(boolean namespaceAware, boolean validation, boolean blockExternal) {
        this(namespaceAware, validation, new TldRuleSet(), blockExternal);
    }

    public TldParser(boolean namespaceAware, boolean validation, RuleSet ruleSet, boolean blockExternal) {
        String key = namespaceAware + " " + validation + " " + blockExternal + " " + ruleSet.getClass().getName();
        Digester d = KEPT.get(key);
        if (d == null) KEPT.put(key, d = DigesterFactory.newDigester(validation, namespaceAware, ruleSet, blockExternal));
        digester = d;
    }

    public TaglibXml parse(TldResourcePath path) throws IOException, SAXException {
        ClassLoader original = Thread.currentThread().getContextClassLoader();
        synchronized (digester) {
            try (InputStream in = path.openStream()) {
                Thread.currentThread().setContextClassLoader(TldParser.class.getClassLoader());
                XmlErrorHandler handler = new XmlErrorHandler();
                digester.setClassLoader(loader);
                digester.setErrorHandler(handler);
                TaglibXml xml = new TaglibXml();
                digester.push(xml);
                InputSource source = new InputSource(path.toExternalForm());
                source.setByteStream(in);
                digester.parse(source);
                if (!handler.getWarnings().isEmpty() || !handler.getErrors().isEmpty()) {
                    handler.logFindings(log, source.getSystemId());
                    if (!handler.getErrors().isEmpty()) throw handler.getErrors().iterator().next();
                }
                return xml;
            } finally {
                digester.reset();
                Thread.currentThread().setContextClassLoader(original);
            }
        }
    }

    public void setClassLoader(ClassLoader loader) { this.loader = loader; }
}
