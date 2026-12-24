// Apache Tomcat 11.0.30 の同じ名前のクラス（Apache License 2.0）に手を入れたもの。
// もとは配備のたびに Digester（決まり数百個）を 2 組作る。CheerpJ では Digester.addRule が 2 万回ほど呼ばれると壊れ、
// ページを読み込み直すまで ArrayIndexOutOfBoundsException で配備できなくなるので、1 度作った Digester を使い回す。
package org.apache.tomcat.util.descriptor.web;

import java.io.IOException;
import java.net.URL;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.apache.juli.logging.Log;
import org.apache.juli.logging.LogFactory;
import org.apache.tomcat.util.descriptor.DigesterFactory;
import org.apache.tomcat.util.descriptor.InputSourceUtil;
import org.apache.tomcat.util.descriptor.XmlErrorHandler;
import org.apache.tomcat.util.digester.Digester;
import org.apache.tomcat.util.res.StringManager;
import org.xml.sax.InputSource;
import org.xml.sax.SAXParseException;

public class WebXmlParser {
    private static final StringManager sm = StringManager.getManager("org.apache.tomcat.util.descriptor.web");

    private record Kept(Digester digester, WebRuleSet rules) { }
    private static final Map<String, Kept> KEPT = new ConcurrentHashMap<>();

    private final Log log = LogFactory.getLog(WebXmlParser.class);
    private final Kept web;
    private final Kept fragment;
    private final boolean decoded;
    private ClassLoader loader;

    public WebXmlParser(boolean namespaceAware, boolean validation, boolean blockExternal) {
        this(namespaceAware, validation, blockExternal, false);
    }

    public WebXmlParser(boolean namespaceAware, boolean validation, boolean blockExternal, boolean urlPatternsProvidedInDecodedForm) {
        decoded = urlPatternsProvidedInDecodedForm;
        web = keep(namespaceAware, validation, blockExternal, false);
        fragment = keep(namespaceAware, validation, blockExternal, true);
    }

    private Kept keep(boolean namespaceAware, boolean validation, boolean blockExternal, boolean isFragment) {
        String key = namespaceAware + " " + validation + " " + blockExternal + " " + decoded + " " + isFragment;
        Kept k = KEPT.get(key);
        if (k == null) {
            WebRuleSet rules = new WebRuleSet("", isFragment, decoded);
            k = new Kept(DigesterFactory.newDigester(validation, namespaceAware, rules, blockExternal), rules);
            k.digester.getParser();
            KEPT.put(key, k);
        }
        return k;
    }

    public boolean parseWebXml(URL url, WebXml dest, boolean isFragment) throws IOException {
        if (url == null) return true;
        InputSource source = new InputSource(url.toExternalForm());
        source.setByteStream(url.openStream());
        return parseWebXml(source, dest, isFragment);
    }

    public boolean parseWebXml(InputSource source, WebXml dest, boolean isFragment) {
        if (source == null) return true;
        Kept k = isFragment ? fragment : web;
        synchronized (k) {
            XmlErrorHandler handler = new XmlErrorHandler();
            k.digester.setClassLoader(loader);
            k.digester.push(dest);
            k.digester.setErrorHandler(handler);
            if (log.isDebugEnabled()) log.debug(sm.getString("webXmlParser.applicationStart", source.getSystemId()));
            try {
                k.digester.parse(source);
                if (handler.getWarnings().isEmpty() && handler.getErrors().isEmpty()) return true;
                handler.logFindings(log, source.getSystemId());
            } catch (SAXParseException e) {
                log.error(sm.getString("webXmlParser.applicationParse", source.getSystemId()), e);
                log.error(sm.getString("webXmlParser.applicationPosition", "" + e.getLineNumber(), "" + e.getColumnNumber()));
            } catch (Exception e) {
                log.error(sm.getString("webXmlParser.applicationParse", source.getSystemId()), e);
            } finally {
                InputSourceUtil.close(source);
                k.digester.reset();
                k.rules.recycle();
            }
            return false;
        }
    }

    public void setClassLoader(ClassLoader loader) { this.loader = loader; }

    public boolean getUrlPatternsProvidedInDecodedForm() { return decoded; }
}
