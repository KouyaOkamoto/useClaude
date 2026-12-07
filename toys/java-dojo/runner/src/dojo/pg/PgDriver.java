package dojo.pg;

import java.sql.Connection;
import java.sql.Driver;
import java.sql.DriverManager;
import java.sql.DriverPropertyInfo;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.util.Properties;
import java.util.logging.Logger;

/**
 * 学習用の JDBC ドライバ。URL は jdbc:pglite:mem（jdbc:pglite: で始まれば名前は問わない。データベースは1つ）。
 * DriverManager.getConnection("jdbc:pglite:mem") で使う。ユーザー名とパスワードは見ない。
 */
public final class PgDriver implements Driver {
    public static final String PREFIX = "jdbc:pglite:";
    private static final PgDriver INSTANCE = new PgDriver();

    static {
        register();
    }

    /** DriverManager に登録する（何度呼んでもよい） */
    public static synchronized void register() {
        try {
            if (DriverManager.drivers().noneMatch(d -> d instanceof PgDriver)) DriverManager.registerDriver(INSTANCE);
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override public Connection connect(String url, Properties info) throws SQLException {
        if (!acceptsURL(url)) return null;
        return new PgConnection(url);
    }

    @Override public boolean acceptsURL(String url) {
        return url != null && url.startsWith(PREFIX);
    }

    @Override public DriverPropertyInfo[] getPropertyInfo(String url, Properties info) {
        return new DriverPropertyInfo[0];
    }

    @Override public int getMajorVersion() {
        return 1;
    }

    @Override public int getMinorVersion() {
        return 0;
    }

    @Override public boolean jdbcCompliant() {
        return false;
    }

    @Override public Logger getParentLogger() throws SQLFeatureNotSupportedException {
        throw new SQLFeatureNotSupportedException("getParentLogger");
    }
}
