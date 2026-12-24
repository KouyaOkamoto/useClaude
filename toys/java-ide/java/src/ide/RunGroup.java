package ide;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;

/** 1回の実行（または1つのサーバー）。中で作られたスレッドも同じグループに入るので、出力先と停止をまとめて扱える */
final class RunGroup extends ThreadGroup {
    final int id;
    volatile boolean stopped;
    int status;
    /** Tomcat か */
    boolean server;
    private byte[] line = new byte[0];
    private int position;
    private boolean eof;

    RunGroup(int id) {
        super("main");
        this.id = id;
    }

    static RunGroup current() {
        for (ThreadGroup g = Thread.currentThread().getThreadGroup(); g != null; g = g.getParent()) {
            if (g instanceof RunGroup r) return r;
        }
        return null;
    }

    void exit(int code) {
        status = code;
        stopped = true;
        interrupt();
    }

    @Override public void uncaughtException(Thread t, Throwable e) {
        if (e instanceof Rt.Stopped) return;
        if (stopped && (e instanceof InterruptedException || e.getCause() instanceof InterruptedException)) return;
        Rt.at(e);
        System.err.print("Exception in thread \"" + t.getName() + "\" ");
        e.printStackTrace();
    }

    /** System.out / err / in を、呼んだスレッドの RunGroup のコンソールへ振り分ける */
    static void installStreams() {
        System.setOut(new PrintStream(new Out(false), true, StandardCharsets.UTF_8));
        System.setErr(new PrintStream(new Out(true), true, StandardCharsets.UTF_8));
        System.setIn(new In());
    }

    private static final class Out extends OutputStream {
        private final boolean err;
        Out(boolean err) { this.err = err; }
        @Override public void write(int b) { write(new byte[] {(byte) b}, 0, 1); }
        @Override public void write(byte[] b, int off, int len) {
            if (len == 0) return;
            RunGroup g = current();
            if (g != null && g.stopped && g.id != 0) Rt.check();
            Native.out(g == null ? 0 : g.id, err, java.util.Arrays.copyOfRange(b, off, off + len));
            Rt.t();
        }
    }

    private static final class In extends InputStream {
        @Override public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) return 0;
            RunGroup g = current();
            if (g == null || g.eof) return -1;
            if (g.position >= g.line.length) {
                g.line = Native.stdin(g.id);
                g.position = 0;
                Rt.check();
                if (g.line.length == 0) {
                    g.eof = true;
                    return -1;
                }
            }
            int n = Math.min(len, g.line.length - g.position);
            System.arraycopy(g.line, g.position, b, off, n);
            g.position += n;
            return n;
        }

        @Override public int available() {
            RunGroup g = current();
            return g == null ? 0 : g.line.length - g.position;
        }

        /** Scanner を閉じても、本物の System.in を閉じたときと同じく、この実行の間だけ読めなくする */
        @Override public void close() {
            RunGroup g = current();
            if (g != null) g.eof = true;
        }
    }
}
