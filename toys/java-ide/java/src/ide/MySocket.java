package ide;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketAddress;
import java.net.SocketException;
import java.net.SocketImpl;
import java.net.SocketOptions;
import java.net.SocketTimeoutException;

/**
 * new Socket() の中身の差し替え。localhost:3306 は、ブラウザの中の MySQL（WebAssembly）につながる。
 * 流れるのは本物の MySQL プロトコルのバイト列なので、Connector/J はふつうの TCP 接続のつもりで動く。
 * ブラウザからほかの相手への TCP 接続はできないので、それ以外は接続拒否にする。
 */
final class MySocket extends SocketImpl {
    private final java.util.Map<Integer, Object> options = new java.util.HashMap<>();
    private final ByteArrayOutputStream pending = new ByteArrayOutputStream();
    private int id;
    private byte[] input = new byte[0];
    private int position;
    private boolean eof;
    private boolean closed;

    static void install() throws IOException {
        java.net.Socket.setSocketImplFactory(MySocket::new);
    }

    @Override protected void create(boolean stream) { }

    @Override protected void connect(String host, int port) throws IOException { open(host, port); }
    @Override protected void connect(InetAddress address, int port) throws IOException { open(address.getHostName(), port); }

    @Override protected void connect(SocketAddress address, int timeout) throws IOException {
        if (!(address instanceof InetSocketAddress a)) throw new SocketException("Unsupported address type");
        open(a.getHostString(), a.getPort());
    }

    private void open(String host, int port) throws IOException {
        boolean local = host.equalsIgnoreCase("localhost") || host.startsWith("127.") || host.equals("::1") || host.equals("0:0:0:0:0:0:0:1");
        if (!local || port != 3306) throw new ConnectException("Connection refused: connect");
        this.address = InetAddress.getByAddress("localhost", new byte[] {127, 0, 0, 1});
        this.port = port;
        this.localport = 49152 + (int) (System.nanoTime() & 0x3fff);
        RunGroup g = RunGroup.current();
        id = Native.dbOpen(g == null ? 0 : g.id);
        if (id == 0) throw new ConnectException("Connection refused: connect");
    }

    private void send() {
        if (pending.size() == 0) return;
        byte[] b = pending.toByteArray();
        pending.reset();
        if (Dbg.recording) Dbg.sql(id);
        Native.dbSend(id, b);
    }

    @Override protected InputStream getInputStream() {
        return new InputStream() {
            @Override public int read() throws IOException {
                byte[] one = new byte[1];
                return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
            }

            @Override public int read(byte[] b, int off, int len) throws IOException {
                if (len == 0) return 0;
                if (closed) throw new SocketException("Socket closed");
                if (position >= input.length) {
                    if (eof) return -1;
                    send();
                    int timeout = options.get(SocketOptions.SO_TIMEOUT) instanceof Integer t ? t : 0;
                    byte[] got = Native.dbReceive(id, timeout);
                    Rt.check();
                    if (got == null) throw new SocketTimeoutException("Read timed out");
                    if (got.length == 0) {
                        eof = true;
                        return -1;
                    }
                    input = got;
                    position = 0;
                }
                int n = Math.min(len, input.length - position);
                System.arraycopy(input, position, b, off, n);
                position += n;
                return n;
            }

            @Override public int available() { return input.length - position; }
            @Override public void close() { MySocket.this.close(); }
        };
    }

    @Override protected OutputStream getOutputStream() {
        return new OutputStream() {
            @Override public void write(int b) throws IOException { write(new byte[] {(byte) b}, 0, 1); }

            @Override public void write(byte[] b, int off, int len) throws IOException {
                if (closed) throw new SocketException("Socket closed");
                if (eof) throw new SocketException("Connection reset by peer");
                pending.write(b, off, len);
                if (pending.size() > 1 << 16) send();
            }

            @Override public void flush() { send(); }
            @Override public void close() { MySocket.this.close(); }
        };
    }

    @Override protected int available() { return input.length - position; }

    @Override protected void close() {
        if (closed) return;
        closed = true;
        if (id != 0) {
            send();
            Native.dbClose(id);
        }
    }

    @Override protected void shutdownInput() { eof = true; }
    @Override protected void shutdownOutput() { send(); }
    @Override protected void bind(InetAddress host, int port) { }
    @Override protected void listen(int backlog) throws IOException { throw new SocketException("Unsupported"); }
    @Override protected void accept(SocketImpl s) throws IOException { throw new SocketException("Unsupported"); }
    @Override protected void sendUrgentData(int data) throws IOException { throw new SocketException("Unsupported"); }
    @Override public void setOption(int option, Object value) { options.put(option, value); }

    @Override public Object getOption(int option) {
        Object v = options.get(option);
        if (v != null) return v;
        return switch (option) {
            case SocketOptions.TCP_NODELAY, SocketOptions.SO_KEEPALIVE, SocketOptions.SO_REUSEADDR, SocketOptions.SO_OOBINLINE -> Boolean.FALSE;
            case SocketOptions.SO_LINGER -> -1;
            case SocketOptions.SO_RCVBUF, SocketOptions.SO_SNDBUF -> 65536;
            default -> 0;
        };
    }
}
