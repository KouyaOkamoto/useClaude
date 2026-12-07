package dojo.pg;

import java.sql.SQLException;
import java.sql.Types;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** ドライバの共通部分: PGlite への依頼、エラーの変換、型（OID）の対応表 */
final class Pg {
    private Pg() { }

    static final int BOOL = 16, INT8 = 20, INT2 = 21, INT4 = 23, TEXT = 25, OID = 26, JSON = 114, FLOAT4 = 700, FLOAT8 = 701,
            BPCHAR = 1042, VARCHAR = 1043, DATE = 1082, TIME = 1083, TIMESTAMP = 1114, TIMESTAMPTZ = 1184, INTERVAL = 1186,
            NUMERIC = 1700, UUID = 2950, JSONB = 3802;

    /** 1つの文の結果 */
    static final class Result {
        final String[] names;
        final int[] oids;
        final List<String[]> rows;
        final String command;
        final int count;
        final boolean hasRows;

        Result(String[] names, int[] oids, List<String[]> rows, String command, int count, boolean hasRows) {
            this.names = names;
            this.oids = oids;
            this.rows = rows;
            this.command = command;
            this.count = count;
            this.hasRows = hasRows;
        }
    }

    /** SQL を送る。simple は単純問い合わせ（; で区切った複数の文を実行できる。パラメータなし） */
    static List<Result> query(String sql, List<String> params, boolean simple, boolean counted) throws SQLException {
        StringBuilder req = new StringBuilder("{\"op\":\"query\",\"sql\":").append(Json.quote(sql))
                .append(",\"simple\":").append(simple).append(",\"count\":").append(counted);
        if (params != null) {
            req.append(",\"params\":[");
            for (int i = 0; i < params.size(); i++) {
                if (i > 0) req.append(',');
                req.append(Json.quote(params.get(i)));
            }
            req.append(']');
        }
        Map<String, Object> res = call(req.append('}').toString());
        List<Result> out = new ArrayList<>();
        for (Object o : (List<?>) res.get("results")) {
            Map<?, ?> r = (Map<?, ?>) o;
            List<?> cols = (List<?>) r.get("columns");
            String[] names = new String[cols.size()];
            int[] oids = new int[cols.size()];
            for (int i = 0; i < cols.size(); i++) {
                List<?> c = (List<?>) cols.get(i);
                names[i] = (String) c.get(0);
                oids[i] = ((Number) c.get(1)).intValue();
            }
            List<String[]> rows = new ArrayList<>();
            for (Object row : (List<?>) r.get("rows")) {
                List<?> l = (List<?>) row;
                String[] a = new String[l.size()];
                for (int i = 0; i < a.length; i++) a[i] = (String) l.get(i);
                rows.add(a);
            }
            out.add(new Result(names, oids, rows, String.valueOf(r.get("command")),
                    ((Number) r.get("count")).intValue(), Boolean.TRUE.equals(r.get("hasRows"))));
        }
        return out;
    }

    /** 依頼を送り、エラーなら SQLException にする */
    @SuppressWarnings("unchecked")
    static Map<String, Object> call(String request) throws SQLException {
        Map<String, Object> res = (Map<String, Object>) Json.parse(Native.call(request));
        Object err = res.get("error");
        if (err != null) throw toException((Map<String, Object>) err);
        return res;
    }

    /** PostgreSQL のエラーを、PostgreSQL の JDBC ドライバ（pgjdbc）に近い形の SQLException にする */
    static SQLException toException(Map<String, Object> e) {
        StringBuilder msg = new StringBuilder("ERROR: ").append(e.get("message"));
        String detail = str(e.get("detail"));
        String hint = str(e.get("hint"));
        if (!detail.isEmpty()) msg.append("\n  Detail: ").append(detail);
        if (!hint.isEmpty()) msg.append("\n  Hint: ").append(hint);
        Object pos = e.get("position");
        if (pos instanceof Number n && n.intValue() > 0) msg.append("\n  Position: ").append(n.intValue());
        return new SQLException(msg.toString(), str(e.get("code")));
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o);
    }

    /** java.sql.Types の値 */
    static int sqlType(int oid) {
        return switch (oid) {
            case BOOL -> Types.BOOLEAN;
            case INT2 -> Types.SMALLINT;
            case INT4 -> Types.INTEGER;
            case INT8, OID -> Types.BIGINT;
            case FLOAT4 -> Types.REAL;
            case FLOAT8 -> Types.DOUBLE;
            case NUMERIC -> Types.NUMERIC;
            case TEXT, VARCHAR -> Types.VARCHAR;
            case BPCHAR -> Types.CHAR;
            case DATE -> Types.DATE;
            case TIME -> Types.TIME;
            case TIMESTAMP -> Types.TIMESTAMP;
            case TIMESTAMPTZ -> Types.TIMESTAMP_WITH_TIMEZONE;
            default -> Types.OTHER;
        };
    }

    /** 型の名前（pgjdbc と同じ書き方） */
    static String typeName(int oid) {
        return switch (oid) {
            case BOOL -> "bool";
            case INT2 -> "int2";
            case INT4 -> "int4";
            case INT8 -> "int8";
            case OID -> "oid";
            case FLOAT4 -> "float4";
            case FLOAT8 -> "float8";
            case NUMERIC -> "numeric";
            case TEXT -> "text";
            case VARCHAR -> "varchar";
            case BPCHAR -> "bpchar";
            case DATE -> "date";
            case TIME -> "time";
            case TIMESTAMP -> "timestamp";
            case TIMESTAMPTZ -> "timestamptz";
            case INTERVAL -> "interval";
            case UUID -> "uuid";
            case JSON -> "json";
            case JSONB -> "jsonb";
            default -> "oid:" + oid;
        };
    }

    /** getObject が返すクラス */
    static String className(int oid) {
        return switch (oid) {
            case BOOL -> "java.lang.Boolean";
            case INT2, INT4 -> "java.lang.Integer";
            case INT8, OID -> "java.lang.Long";
            case FLOAT4 -> "java.lang.Float";
            case FLOAT8 -> "java.lang.Double";
            case NUMERIC -> "java.math.BigDecimal";
            case DATE -> "java.sql.Date";
            case TIME -> "java.sql.Time";
            case TIMESTAMP, TIMESTAMPTZ -> "java.sql.Timestamp";
            case UUID -> "java.util.UUID";
            default -> "java.lang.String";
        };
    }
}
