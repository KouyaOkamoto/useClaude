import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * JSON の読み書き（W3 で自作したものの完成版）。
 *   Object v = Json.parse("{\"id\":1,\"tags\":[\"a\"]}");   // Map / List / String / Long / Double / Boolean / null
 *   String s = Json.stringify(Json.object("id", 1, "name", "Ann"));  // {"id":1,"name":"Ann"}
 * - オブジェクトは LinkedHashMap（キーの順番を保つ）、配列は ArrayList
 * - 整数は Long、小数や指数のある数は Double
 * - 読めない JSON は IllegalArgumentException
 */
public final class Json {
    private Json() { }

    /** キーと値を交互に並べて Map を作る（順番を保つ） */
    public static Map<String, Object> object(Object... keyValues) {
        if (keyValues.length % 2 != 0) throw new IllegalArgumentException("キーと値の数が合いません");
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) m.put((String) keyValues[i], keyValues[i + 1]);
        return m;
    }

    // ------------------------------------------------------------ 書き出し

    public static String stringify(Object value) {
        StringBuilder sb = new StringBuilder();
        write(sb, value);
        return sb.toString();
    }

    private static void write(StringBuilder sb, Object v) {
        if (v == null) {
            sb.append("null");
        } else if (v instanceof String s) {
            quote(sb, s);
        } else if (v instanceof Character c) {
            quote(sb, String.valueOf(c));
        } else if (v instanceof Enum<?> e) {
            quote(sb, e.name());
        } else if (v instanceof Boolean b) {
            sb.append(b);
        } else if (v instanceof Double d && (d.isNaN() || d.isInfinite())
                || v instanceof Float f && (f.isNaN() || f.isInfinite())) {
            throw new IllegalArgumentException("JSON にできない数: " + v);
        } else if (v instanceof Number n) {
            sb.append(n);
        } else if (v instanceof Map<?, ?> m) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                quote(sb, String.valueOf(e.getKey()));
                sb.append(':');
                write(sb, e.getValue());
            }
            sb.append('}');
        } else if (v instanceof Iterable<?> it) {
            sb.append('[');
            boolean first = true;
            for (Object x : it) {
                if (!first) sb.append(',');
                first = false;
                write(sb, x);
            }
            sb.append(']');
        } else if (v instanceof Object[] arr) {
            write(sb, List.of(arr));
        } else {
            throw new IllegalArgumentException("JSON にできない型: " + v.getClass().getName());
        }
    }

    /** 文字列を JSON の文字列リテラルにする（"…" と、必要なエスケープ） */
    public static String quote(String s) {
        StringBuilder sb = new StringBuilder();
        quote(sb, s);
        return sb.toString();
    }

    private static void quote(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        sb.append('"');
    }

    // ------------------------------------------------------------ 読み取り

    public static Object parse(String text) {
        if (text == null) throw new IllegalArgumentException("JSON が null です");
        Reader r = new Reader(text);
        r.skipSpace();
        Object v = r.value();
        r.skipSpace();
        if (r.pos != text.length()) throw r.error("余分な文字があります");
        return v;
    }

    /** parse して、オブジェクトでなければ IllegalArgumentException */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> parseObject(String text) {
        Object v = parse(text);
        if (!(v instanceof Map)) throw new IllegalArgumentException("JSON のオブジェクトではありません");
        return (Map<String, Object>) v;
    }

    private static final class Reader {
        final String s;
        int pos;

        Reader(String s) {
            this.s = s;
        }

        IllegalArgumentException error(String msg) {
            return new IllegalArgumentException("JSON を読めません（" + pos + " 文字目）: " + msg);
        }

        void skipSpace() {
            while (pos < s.length() && " \t\r\n".indexOf(s.charAt(pos)) >= 0) pos++;
        }

        char peek() {
            if (pos >= s.length()) throw error("途中で終わっています");
            return s.charAt(pos);
        }

        void expect(char c) {
            if (peek() != c) throw error("'" + c + "' が必要です");
            pos++;
        }

        Object value() {
            char c = peek();
            if (c == '{') return object();
            if (c == '[') return array();
            if (c == '"') return string();
            if (c == '-' || (c >= '0' && c <= '9')) return number();
            if (s.startsWith("true", pos)) { pos += 4; return Boolean.TRUE; }
            if (s.startsWith("false", pos)) { pos += 5; return Boolean.FALSE; }
            if (s.startsWith("null", pos)) { pos += 4; return null; }
            throw error("値がありません");
        }

        Map<String, Object> object() {
            expect('{');
            Map<String, Object> m = new LinkedHashMap<>();
            skipSpace();
            if (peek() == '}') { pos++; return m; }
            while (true) {
                skipSpace();
                if (peek() != '"') throw error("キーは文字列です");
                String k = string();
                skipSpace();
                expect(':');
                skipSpace();
                m.put(k, value());
                skipSpace();
                if (peek() == ',') { pos++; continue; }
                expect('}');
                return m;
            }
        }

        List<Object> array() {
            expect('[');
            List<Object> a = new ArrayList<>();
            skipSpace();
            if (peek() == ']') { pos++; return a; }
            while (true) {
                skipSpace();
                a.add(value());
                skipSpace();
                if (peek() == ',') { pos++; continue; }
                expect(']');
                return a;
            }
        }

        String string() {
            expect('"');
            StringBuilder sb = new StringBuilder();
            while (true) {
                char c = peek();
                pos++;
                if (c == '"') return sb.toString();
                if (c < 0x20) throw error("文字列の中に制御文字があります");
                if (c != '\\') { sb.append(c); continue; }
                char e = peek();
                pos++;
                switch (e) {
                    case '"' -> sb.append('"');
                    case '\\' -> sb.append('\\');
                    case '/' -> sb.append('/');
                    case 'n' -> sb.append('\n');
                    case 'r' -> sb.append('\r');
                    case 't' -> sb.append('\t');
                    case 'b' -> sb.append('\b');
                    case 'f' -> sb.append('\f');
                    case 'u' -> {
                        if (pos + 4 > s.length()) throw error("\\u のあとに 16 進 4 桁が必要です");
                        try {
                            sb.append((char) Integer.parseInt(s.substring(pos, pos + 4), 16));
                        } catch (NumberFormatException ex) {
                            throw error("\\u のあとに 16 進 4 桁が必要です");
                        }
                        pos += 4;
                    }
                    default -> throw error("知らないエスケープ \\" + e);
                }
            }
        }

        Object number() {
            int start = pos;
            if (peek() == '-') pos++;
            boolean decimal = false;
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if (c >= '0' && c <= '9') pos++;
                else if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-') { decimal = true; pos++; }
                else break;
            }
            String t = s.substring(start, pos);
            try {
                if (!decimal) return Long.parseLong(t);
                return Double.parseDouble(t);
            } catch (NumberFormatException e) {
                pos = start;
                throw error("数として読めません: " + t);
            }
        }
    }
}
