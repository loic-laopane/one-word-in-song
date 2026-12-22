package fr.onewordinsong.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Serveur de la partie, côté hôte. Sur le même port :
 *  - les téléphones avec l'app : TCP, un message JSON par ligne ;
 *  - les navigateurs : « GET /… » renvoie l'app web (fichiers de l'APK), et « GET /ws » ouvre une
 *    WebSocket qui transporte les mêmes messages JSON (un message texte chacun).
 * Sans dépendance Android : testable hors du téléphone.
 */
final class PeerServer {
    interface Listener {
        void join(String peer);
        void message(String peer, String data);
        void leave(String peer);
    }

    /** Fichiers de l'app web (chemin sans « / » initial, ex. « index.html »). */
    interface Assets {
        InputStream open(String path) throws IOException;
    }

    private static final int MAX_LINE = 1 << 20;
    private static final int MAX_HEADERS = 64;
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

    private final ServerSocket socket;
    private final Listener listener;
    private final Assets assets;
    private final ExecutorService io = Executors.newCachedThreadPool();
    /** Écritures dans l'ordre, sans bloquer l'appelant. */
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private final Map<String, Conn> peers = new ConcurrentHashMap<>();
    private final AtomicInteger count = new AtomicInteger();

    private PeerServer(ServerSocket socket, Listener listener, Assets assets) {
        this.socket = socket;
        this.listener = listener;
        this.assets = assets;
    }

    /** Ouvre le premier port libre parmi base … base + tries − 1 ; null si aucun. */
    static PeerServer open(int base, int tries, Listener listener, Assets assets) {
        for (int i = 0; i < tries; i++) {
            try {
                ServerSocket s = new ServerSocket();
                s.setReuseAddress(true);
                s.bind(new InetSocketAddress(base + i));
                PeerServer srv = new PeerServer(s, listener, assets);
                srv.io.execute(srv::acceptLoop);
                return srv;
            } catch (IOException ignored) {
            }
        }
        return null;
    }

    int port() {
        return socket.getLocalPort();
    }

    /* ------------------------------ Connexions ------------------------------ */

    private abstract static class Conn {
        final Socket socket;
        final OutputStream out;

        Conn(Socket socket) throws IOException {
            this.socket = socket;
            this.out = socket.getOutputStream();
        }

        abstract void send(String data) throws IOException;

        void close() {
            closeQuietly(socket);
        }
    }

    private static final class LineConn extends Conn {
        LineConn(Socket s) throws IOException {
            super(s);
        }

        @Override
        void send(String data) throws IOException {
            synchronized (out) {
                out.write((data + "\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        }
    }

    private static final class WsConn extends Conn {
        WsConn(Socket s) throws IOException {
            super(s);
        }

        @Override
        void send(String data) throws IOException {
            frame(out, 0x1, data.getBytes(StandardCharsets.UTF_8));
        }
    }

    private void acceptLoop() {
        while (!socket.isClosed()) {
            try {
                Socket s = socket.accept();
                s.setTcpNoDelay(true);
                s.setKeepAlive(true);
                io.execute(() -> handle(s));
            } catch (IOException e) {
                break;
            }
        }
    }

    /** Premier message : une requête HTTP (navigateur) ou déjà une ligne JSON (app). */
    private void handle(Socket s) {
        try {
            s.setSoTimeout(15000); // une connexion muette n'occupe pas un fil indéfiniment
            InputStream in = new BufferedInputStream(s.getInputStream());
            String first = readLine(in);
            if (first == null) {
                closeQuietly(s);
                return;
            }
            if (first.startsWith("GET ")) {
                http(s, in, first);
                return;
            }
            s.setSoTimeout(0); // le battement de l'hôte surveille la suite
            Conn c = new LineConn(s);
            String id = add(c);
            try {
                if (!first.isEmpty()) listener.message(id, first);
                String line;
                while ((line = readLine(in)) != null) {
                    if (!line.isEmpty()) listener.message(id, line);
                }
            } finally {
                remove(id, c);
            }
        } catch (IOException | RuntimeException e) {
            closeQuietly(s); // une requête malformée ne doit jamais arrêter l'app
        }
    }

    private String add(Conn c) {
        String id = "p" + count.incrementAndGet();
        peers.put(id, c);
        listener.join(id);
        return id;
    }

    private void remove(String id, Conn c) {
        c.close();
        if (peers.remove(id, c)) listener.leave(id);
    }

    private void http(Socket s, InputStream in, String requestLine) throws IOException {
        Map<String, String> headers = new HashMap<>();
        String line;
        int n = 0;
        while ((line = readLine(in)) != null && !line.isEmpty() && n++ < MAX_HEADERS) {
            int colon = line.indexOf(':');
            if (colon > 0) headers.put(line.substring(0, colon).trim().toLowerCase(Locale.ROOT), line.substring(colon + 1).trim());
        }
        String[] parts = requestLine.split(" ");
        String path = parts.length > 1 ? parts[1] : "/";
        int q = path.indexOf('?');
        if (q >= 0) path = path.substring(0, q);
        OutputStream out = s.getOutputStream();
        String key = headers.get("sec-websocket-key");
        if (path.equals("/ws") && key != null && "websocket".equalsIgnoreCase(headers.get("upgrade"))) {
            if (!sameOrigin(headers.get("host"), headers.get("origin"))) {
                out.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
                closeQuietly(s);
                return;
            }
            out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
                    + acceptKey(key) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.flush();
            s.setSoTimeout(0);
            WsConn c = new WsConn(s);
            String id = add(c);
            try {
                readFrames(new DataInputStream(in), c, id);
            } finally {
                remove(id, c);
            }
            return;
        }
        try {
            serve(out, path);
        } finally {
            closeQuietly(s);
        }
    }

    /** Messages texte d'une WebSocket (fragmentés ou non) ; répond aux « ping », s'arrête à « close ». */
    private void readFrames(DataInputStream in, WsConn c, String id) throws IOException {
        ByteArrayOutputStream msg = new ByteArrayOutputStream();
        while (true) {
            int b0 = in.read();
            if (b0 < 0) return;
            int b1 = in.readUnsignedByte();
            boolean fin = (b0 & 0x80) != 0;
            int op = b0 & 0x0f;
            long len = b1 & 0x7f;
            if (len == 126) len = in.readUnsignedShort();
            else if (len == 127) len = in.readLong();
            if (len < 0 || len > MAX_LINE - msg.size()) return; // trop long (sans débordement de l'addition)
            byte[] mask = new byte[4];
            boolean masked = (b1 & 0x80) != 0;
            if (masked) in.readFully(mask);
            byte[] p = new byte[(int) len];
            in.readFully(p);
            if (masked) for (int i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
            if (op == 0x8) {
                try {
                    frame(c.out, 0x8, new byte[0]);
                } catch (IOException ignored) {
                }
                return;
            } else if (op == 0x9) {
                frame(c.out, 0xA, p);
            } else if (op == 0x1 || op == 0x0) {
                msg.write(p, 0, p.length);
                if (fin) {
                    String text = new String(msg.toByteArray(), StandardCharsets.UTF_8);
                    msg.reset();
                    if (!text.isEmpty()) listener.message(id, text);
                }
            }
        }
    }

    private void serve(OutputStream out, String rawPath) throws IOException {
        String path;
        try {
            path = URLDecoder.decode(rawPath, "UTF-8");
        } catch (IllegalArgumentException e) {
            path = "";
        }
        if (path.endsWith("/")) path += "index.html";
        byte[] body = null;
        if (path.startsWith("/") && !path.contains("..") && !path.contains("\\")) {
            try (InputStream f = assets.open(path.substring(1))) {
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int r;
                while ((r = f.read(buf)) > 0) b.write(buf, 0, r);
                body = b.toByteArray();
            } catch (IOException ignored) {
            }
        }
        String head;
        if (body == null) {
            body = "Introuvable".getBytes(StandardCharsets.UTF_8);
            head = "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\n";
        } else {
            head = "HTTP/1.1 200 OK\r\nContent-Type: " + contentType(path) + "\r\nCache-Control: no-cache\r\n";
        }
        out.write((head + "Content-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    /**
     * WebSocket : seulement depuis la page servie par ce téléphone, ouverte par son adresse IP.
     * Une autre page web ouverte sur le réseau (Origin différente, ou nom de domaine qui pointerait
     * ici) ne peut pas se mêler à la partie.
     */
    static boolean sameOrigin(String host, String origin) {
        if (host == null || !host.matches("(\\d{1,3}\\.){3}\\d{1,3}(:\\d+)?|localhost(:\\d+)?")) return false;
        return origin == null || origin.equals("http://" + host);
    }

    static String contentType(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    /* ------------------------------ Envoi ------------------------------ */

    void send(String peer, String data) {
        Conn c = peer == null ? null : peers.get(peer);
        if (c != null) writer.execute(() -> write(c, data));
    }

    void broadcast(String data) {
        writer.execute(() -> {
            for (Conn c : peers.values()) write(c, data);
        });
    }

    private static void write(Conn c, String data) {
        try {
            c.send(data);
        } catch (IOException e) {
            c.close(); // la lecture s'arrête et signale le départ
        }
    }

    /** Coupe un invité (il pourra revenir). */
    void kick(String peer) {
        Conn c = peer == null ? null : peers.get(peer);
        if (c != null) c.close();
    }

    void close() {
        try {
            socket.close();
        } catch (IOException ignored) {
        }
        for (Conn c : peers.values()) c.close();
        peers.clear();
        io.shutdown();
        writer.shutdown();
    }

    /* ------------------------------ Outils ------------------------------ */

    /** Une ligne (UTF-8, sans « \r\n ») ; null en fin de flux. */
    static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0) {
            if (c == '\n') break;
            if (b.size() >= MAX_LINE) throw new IOException("ligne trop longue");
            b.write(c);
        }
        if (c < 0 && b.size() == 0) return null;
        byte[] bytes = b.toByteArray();
        int len = bytes.length > 0 && bytes[bytes.length - 1] == '\r' ? bytes.length - 1 : bytes.length;
        return new String(bytes, 0, len, StandardCharsets.UTF_8);
    }

    static void frame(OutputStream out, int op, byte[] p) throws IOException {
        ByteArrayOutputStream f = new ByteArrayOutputStream(p.length + 10);
        f.write(0x80 | op);
        if (p.length < 126) {
            f.write(p.length);
        } else if (p.length < 65536) {
            f.write(126);
            f.write(p.length >> 8);
            f.write(p.length & 0xff);
        } else {
            f.write(127);
            for (int i = 7; i >= 0; i--) f.write((int) (((long) p.length >>> (8 * i)) & 0xff));
        }
        f.write(p, 0, p.length);
        synchronized (out) {
            out.write(f.toByteArray());
            out.flush();
        }
    }

    static String acceptKey(String key) {
        try {
            byte[] sha = MessageDigest.getInstance("SHA-1").digest((key + WS_GUID).getBytes(StandardCharsets.US_ASCII));
            return base64(sha);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    /** Base64 standard (java.util.Base64 n'existe qu'à partir d'Android 8). */
    static String base64(byte[] d) {
        StringBuilder s = new StringBuilder((d.length + 2) / 3 * 4);
        for (int i = 0; i < d.length; i += 3) {
            int b = (d[i] & 0xff) << 16 | (i + 1 < d.length ? (d[i + 1] & 0xff) << 8 : 0) | (i + 2 < d.length ? d[i + 2] & 0xff : 0);
            s.append(B64[b >> 18 & 63]).append(B64[b >> 12 & 63]);
            s.append(i + 1 < d.length ? B64[b >> 6 & 63] : '=');
            s.append(i + 2 < d.length ? B64[b & 63] : '=');
        }
        return s.toString();
    }

    private static void closeQuietly(Socket s) {
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }
}
