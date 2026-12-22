package fr.onewordinsong.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Serveur de la partie : app (lignes JSON), navigateur (fichiers de l'app web, WebSocket). */
public class PeerServerTest {
    private final BlockingQueue<String> events = new LinkedBlockingQueue<>();
    private final Map<String, byte[]> files = new HashMap<>();
    private PeerServer server;

    @Before
    public void setUp() {
        files.put("index.html", "<!doctype html>accueil".getBytes(StandardCharsets.UTF_8));
        files.put("assets/app.js", "console.log(1)".getBytes(StandardCharsets.UTF_8));
        server = PeerServer.open(47900, 50, new PeerServer.Listener() {
            @Override public void join(String peer) { events.add("join " + peer); }
            @Override public void message(String peer, String data) { events.add("msg " + peer + " " + data); }
            @Override public void leave(String peer) { events.add("leave " + peer); }
        }, path -> {
            byte[] b = files.get(path);
            if (b == null) throw new FileNotFoundException(path);
            return new ByteArrayInputStream(b);
        });
        assertNotNull(server);
    }

    @After
    public void tearDown() {
        server.close();
    }

    private String next() throws InterruptedException {
        String e = events.poll(3, TimeUnit.SECONDS);
        assertNotNull("événement attendu", e);
        return e;
    }

    private Socket connect() throws IOException {
        Socket s = new Socket("127.0.0.1", server.port());
        s.setSoTimeout(3000);
        return s;
    }

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int r;
        while ((r = in.read(buf)) > 0) b.write(buf, 0, r);
        return new String(b.toByteArray(), StandardCharsets.UTF_8);
    }

    private String get(String path) throws IOException {
        try (Socket s = connect()) {
            s.getOutputStream().write(("GET " + path + " HTTP/1.1\r\nHost: x\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            return readAll(s.getInputStream());
        }
    }

    @Test
    public void cleDeLaPoigneeDeMainWebSocket() {
        // Exemple de la RFC 6455.
        assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", PeerServer.acceptKey("dGhlIHNhbXBsZSBub25jZQ=="));
    }

    @Test
    public void webSocketSeulementDepuisLaPageDeLHote() {
        assertTrue(PeerServer.sameOrigin("192.168.1.42:47820", "http://192.168.1.42:47820"));
        assertTrue(PeerServer.sameOrigin("192.168.1.42:47820", null));
        assertFalse(PeerServer.sameOrigin("192.168.1.42:47820", "https://pub.example"));
        assertFalse(PeerServer.sameOrigin("evil.example:47820", "http://evil.example:47820"));
        assertFalse(PeerServer.sameOrigin(null, null));
    }

    private String upgrade(String origin) throws IOException {
        try (Socket s = connect()) {
            s.getOutputStream().write(("GET /ws HTTP/1.1\r\nHost: 127.0.0.1:" + server.port() + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                    + "Origin: " + origin + "\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            return PeerServer.readLine(s.getInputStream());
        }
    }

    @Test
    public void refuseUneAutrePageWeb() throws IOException {
        assertEquals("HTTP/1.1 403 Forbidden", upgrade("https://pub.example"));
        assertTrue(events.isEmpty());
    }

    @Test
    public void tropLongNArretePasLeServeur() throws Exception {
        try (Socket s = connect()) {
            OutputStream out = s.getOutputStream();
            out.write(("GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            assertTrue(next().startsWith("join "));
            out.write(masked(0x01, "{".getBytes(StandardCharsets.UTF_8)));
            // Fragment suivant annoncé à 2^63 − 1 octets : refusé, la connexion se ferme.
            out.write(new byte[] {(byte) 0x80, (byte) 0xff, 0x7f, -1, -1, -1, -1, -1, -1, -1, 1, 2, 3, 4});
            assertTrue(next().startsWith("leave "));
        }
        assertTrue(get("/").startsWith("HTTP/1.1 200 OK")); // le serveur répond toujours
    }

    @Test
    public void sertLAppWeb() throws IOException {
        String home = get("/?join");
        assertTrue(home.startsWith("HTTP/1.1 200 OK"));
        assertTrue(home.contains("Content-Type: text/html"));
        assertTrue(home.endsWith("<!doctype html>accueil"));
        String js = get("/assets/app.js");
        assertTrue(js.contains("Content-Type: text/javascript"));
        assertTrue(get("/absent.js").startsWith("HTTP/1.1 404"));
        assertTrue(get("/assets/../../secret").startsWith("HTTP/1.1 404"));
        assertTrue(get("/%2e%2e/secret").startsWith("HTTP/1.1 404"));
        assertTrue("une requête de fichier n'est pas un joueur", events.isEmpty());
    }

    @Test
    public void joueurAvecLApp() throws Exception {
        try (Socket s = connect()) {
            s.getOutputStream().write("{\"t\":\"hello\"}\n{\"t\":\"pong\"}\n".getBytes(StandardCharsets.UTF_8));
            String join = next();
            assertTrue(join.startsWith("join "));
            String peer = join.substring(5);
            assertEquals("msg " + peer + " {\"t\":\"hello\"}", next());
            assertEquals("msg " + peer + " {\"t\":\"pong\"}", next());
            server.send(peer, "{\"t\":\"welcome\"}");
            assertEquals("{\"t\":\"welcome\"}", PeerServer.readLine(s.getInputStream()));
        }
        assertTrue(next().startsWith("leave "));
    }

    private static byte[] masked(int first, byte[] p) {
        ByteArrayOutputStream f = new ByteArrayOutputStream();
        f.write(first);
        if (p.length < 126) {
            f.write(0x80 | p.length);
        } else {
            f.write(0x80 | 126);
            f.write(p.length >> 8);
            f.write(p.length & 0xff);
        }
        byte[] mask = {0x12, 0x34, 0x56, 0x78};
        f.write(mask, 0, 4);
        for (int i = 0; i < p.length; i++) f.write(p[i] ^ mask[i & 3]);
        return f.toByteArray();
    }

    private static byte[][] frame(DataInputStream in) throws IOException {
        int b0 = in.readUnsignedByte();
        int len = in.readUnsignedByte() & 0x7f;
        if (len == 126) len = in.readUnsignedShort();
        byte[] p = new byte[len];
        in.readFully(p);
        return new byte[][] {{(byte) (b0 & 0x0f)}, p};
    }

    @Test
    public void joueurSurNavigateur() throws Exception {
        try (Socket s = connect()) {
            OutputStream out = s.getOutputStream();
            out.write(("GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            DataInputStream in = new DataInputStream(s.getInputStream());
            assertEquals("HTTP/1.1 101 Switching Protocols", PeerServer.readLine(in));
            String line;
            boolean accepted = false;
            while (!(line = PeerServer.readLine(in)).isEmpty()) {
                if (line.equals("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")) accepted = true;
            }
            assertTrue(accepted);
            String peer = next().substring(5);

            // Message texte, puis message en deux morceaux (avec accents).
            out.write(masked(0x81, "{\"t\":\"hello\"}".getBytes(StandardCharsets.UTF_8)));
            assertEquals("msg " + peer + " {\"t\":\"hello\"}", next());
            out.write(masked(0x01, "{\"name\":\"Zo".getBytes(StandardCharsets.UTF_8)));
            out.write(masked(0x80, "é\"}".getBytes(StandardCharsets.UTF_8)));
            assertEquals("msg " + peer + " {\"name\":\"Zoé\"}", next());

            // Ping → pong, avec les mêmes données.
            out.write(masked(0x89, "hi".getBytes(StandardCharsets.UTF_8)));
            byte[][] pong = frame(in);
            assertEquals(0xA, pong[0][0]);
            assertArrayEquals("hi".getBytes(StandardCharsets.UTF_8), pong[1]);

            // L'hôte envoie un long message (longueur sur 16 bits).
            StringBuilder big = new StringBuilder("{\"t\":\"sync\",\"x\":\"");
            for (int i = 0; i < 1000; i++) big.append("0123456789");
            big.append("\"}");
            server.send(peer, big.toString());
            byte[][] got = frame(in);
            assertEquals(0x1, got[0][0]);
            assertEquals(big.toString(), new String(got[1], StandardCharsets.UTF_8));

            // Fermeture : l'hôte répond et le joueur part.
            out.write(masked(0x88, new byte[0]));
            assertEquals(0x8, frame(in)[0][0]);
        }
        assertEquals("leave", next().split(" ")[0]);
    }
}
