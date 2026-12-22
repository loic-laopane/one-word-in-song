package fr.onewordinsong.app;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Multijoueur en réseau local (Wi-Fi) : un téléphone héberge la partie, les autres s'y connectent.
 *
 * Transport : TCP, un message JSON par ligne (le JSON ne contient jamais de saut de ligne brut).
 * Joueurs sur navigateur : l'hôte leur sert aussi l'app web et une WebSocket, sur le même port (PeerServer).
 * Découverte : DNS-SD (NSD Android), service « _owis._tcp », attribut « gid » = identifiant de partie.
 *
 * Événements envoyés à l'app web :
 *  - « peer »  : côté hôte, { type: join | message | leave, peer, data? }
 *  - « guest » : côté invité, { type: message | close, data? }
 *  - « found » / « lost » : parties trouvées sur le réseau, { key, name, gid, host, port }
 */
@CapacitorPlugin(name = "Lan")
public class LanPlugin extends Plugin {
    private static final String SERVICE_TYPE = "_owis._tcp";
    /** Ports essayés : BASE_PORT … BASE_PORT + 9 (le code de la partie en donne le chiffre final). */
    static final int BASE_PORT = 47820;

    private final ExecutorService io = Executors.newCachedThreadPool();
    /** Écritures dans l'ordre, sans bloquer le fil de l'app. */
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private volatile PeerServer server;

    private volatile Socket guest;

    private NsdManager nsd;
    private NsdManager.RegistrationListener registration;
    private NsdManager.DiscoveryListener discovery;
    private final ArrayDeque<NsdServiceInfo> toResolve = new ArrayDeque<>();
    private boolean resolving = false;
    private WifiManager.MulticastLock multicastLock;

    @Override
    public void load() {
        nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
    }

    /* ------------------------------ Réseau ------------------------------ */

    /** Adresse IPv4 du téléphone sur le réseau local (Wi-Fi ou partage de connexion). */
    private static String localIp() {
        String fallback = null;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    String name = ni.getName();
                    if (name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan")) return a.getHostAddress();
                    if (fallback == null) fallback = a.getHostAddress();
                }
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ip", localIp());
        call.resolve(r);
    }

    private static void writeLine(Socket s, String data) throws IOException {
        OutputStream out = s.getOutputStream();
        out.write((data + "\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private static void closeQuietly(Socket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }

    /* ------------------------------ Hôte ------------------------------ */

    @PluginMethod
    public void startServer(PluginCall call) {
        stopServerQuietly();
        String name = call.getString("name", "One Word in Song");
        String gid = call.getString("gid", "");
        PeerServer srv = PeerServer.open(BASE_PORT, 10, new PeerServer.Listener() {
            @Override public void join(String peer) { emitPeer("join", peer, null); }
            @Override public void message(String peer, String data) { emitPeer("message", peer, data); }
            @Override public void leave(String peer) { emitPeer("leave", peer, null); }
        }, path -> getContext().getAssets().open("public/" + path)); // l'app web, pour les joueurs sur navigateur
        if (srv == null) {
            call.reject("Aucun port réseau disponible");
            return;
        }
        server = srv;
        register(name, gid, srv.port());
        JSObject r = new JSObject();
        r.put("port", srv.port());
        r.put("ip", localIp());
        call.resolve(r);
    }

    private void emitPeer(String type, String id, String data) {
        JSObject ev = new JSObject();
        ev.put("type", type);
        ev.put("peer", id);
        if (data != null) ev.put("data", data);
        notifyListeners("peer", ev);
    }

    @PluginMethod
    public void send(PluginCall call) {
        PeerServer srv = server;
        String data = call.getString("data");
        if (srv != null && data != null) srv.send(call.getString("peer"), data);
        call.resolve();
    }

    @PluginMethod
    public void broadcast(PluginCall call) {
        PeerServer srv = server;
        String data = call.getString("data");
        if (srv != null && data != null) srv.broadcast(data);
        call.resolve();
    }

    /** Coupe un invité (il pourra revenir). */
    @PluginMethod
    public void kick(PluginCall call) {
        PeerServer srv = server;
        if (srv != null) srv.kick(call.getString("peer"));
        call.resolve();
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        stopServerQuietly();
        call.resolve();
    }

    private void stopServerQuietly() {
        unregister();
        PeerServer srv = server;
        server = null;
        if (srv != null) srv.close();
    }

    private void register(String name, String gid, int port) {
        if (nsd == null) return;
        try {
            NsdServiceInfo info = new NsdServiceInfo();
            info.setServiceName(name);
            info.setServiceType(SERVICE_TYPE);
            info.setPort(port);
            info.setAttribute("gid", gid);
            registration = new NsdManager.RegistrationListener() {
                @Override public void onServiceRegistered(NsdServiceInfo i) {}
                @Override public void onRegistrationFailed(NsdServiceInfo i, int code) {}
                @Override public void onServiceUnregistered(NsdServiceInfo i) {}
                @Override public void onUnregistrationFailed(NsdServiceInfo i, int code) {}
            };
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration);
        } catch (Exception e) {
            registration = null; // la partie reste joignable avec son code
        }
    }

    private void unregister() {
        if (nsd == null || registration == null) return;
        try {
            nsd.unregisterService(registration);
        } catch (Exception ignored) {
        }
        registration = null;
    }

    /* ------------------------------ Découverte ------------------------------ */

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        stopDiscoveryQuietly();
        if (nsd == null) {
            call.reject("Découverte indisponible");
            return;
        }
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("owis-discovery");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            }
        } catch (Exception ignored) {
        }
        discovery = new NsdManager.DiscoveryListener() {
            @Override public void onDiscoveryStarted(String type) {}
            @Override public void onDiscoveryStopped(String type) {}
            @Override public void onStartDiscoveryFailed(String type, int code) {}
            @Override public void onStopDiscoveryFailed(String type, int code) {}

            @Override
            public void onServiceFound(NsdServiceInfo info) {
                synchronized (toResolve) {
                    toResolve.add(info);
                }
                resolveNext();
            }

            @Override
            public void onServiceLost(NsdServiceInfo info) {
                JSObject ev = new JSObject();
                ev.put("key", info.getServiceName());
                notifyListeners("lost", ev);
            }
        };
        try {
            nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery);
            call.resolve();
        } catch (Exception e) {
            discovery = null;
            call.reject("Découverte indisponible");
        }
    }

    /** Android ne résout qu'un service à la fois : on les traite l'un après l'autre. */
    @SuppressWarnings("deprecation")
    private void resolveNext() {
        NsdServiceInfo next;
        synchronized (toResolve) {
            if (resolving || toResolve.isEmpty()) return;
            resolving = true;
            next = toResolve.poll();
        }
        try {
            nsd.resolveService(next, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo info, int code) {
                    done();
                }

                @Override
                public void onServiceResolved(NsdServiceInfo info) {
                    InetAddress host = info.getHost();
                    if (host != null) {
                        JSObject ev = new JSObject();
                        ev.put("key", info.getServiceName());
                        ev.put("name", info.getServiceName());
                        byte[] gid = info.getAttributes().get("gid");
                        ev.put("gid", gid == null ? "" : new String(gid, StandardCharsets.UTF_8));
                        ev.put("host", host.getHostAddress());
                        ev.put("port", info.getPort());
                        notifyListeners("found", ev);
                    }
                    done();
                }

                private void done() {
                    synchronized (toResolve) {
                        resolving = false;
                    }
                    resolveNext();
                }
            });
        } catch (Exception e) {
            synchronized (toResolve) {
                resolving = false;
            }
        }
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        stopDiscoveryQuietly();
        call.resolve();
    }

    private void stopDiscoveryQuietly() {
        if (nsd != null && discovery != null) {
            try {
                nsd.stopServiceDiscovery(discovery);
            } catch (Exception ignored) {
            }
        }
        discovery = null;
        synchronized (toResolve) {
            toResolve.clear();
            resolving = false;
        }
        if (multicastLock != null) {
            try {
                multicastLock.release();
            } catch (Exception ignored) {
            }
            multicastLock = null;
        }
    }

    /* ------------------------------ Invité ------------------------------ */

    @PluginMethod
    public void connect(PluginCall call) {
        String host = call.getString("host");
        Integer port = call.getInt("port");
        if (host == null || port == null) {
            call.reject("Adresse manquante");
            return;
        }
        disconnectQuietly();
        io.execute(() -> {
            Socket s = new Socket();
            try {
                s.connect(new InetSocketAddress(host, port), 4000);
                s.setTcpNoDelay(true);
                s.setKeepAlive(true);
            } catch (IOException e) {
                closeQuietly(s);
                call.reject("Connexion impossible");
                return;
            }
            guest = s;
            call.resolve();
            try (BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = in.readLine()) != null) {
                    if (line.isEmpty()) continue;
                    JSObject ev = new JSObject();
                    ev.put("type", "message");
                    ev.put("data", line);
                    notifyListeners("guest", ev);
                }
            } catch (IOException ignored) {
            } finally {
                closeQuietly(s);
                if (guest == s) {
                    guest = null;
                    JSObject ev = new JSObject();
                    ev.put("type", "close");
                    notifyListeners("guest", ev);
                }
            }
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        String data = call.getString("data");
        Socket s = guest;
        if (s == null || data == null) {
            call.resolve();
            return;
        }
        writer.execute(() -> {
            try {
                writeLine(s, data);
            } catch (IOException e) {
                closeQuietly(s);
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        disconnectQuietly();
        call.resolve();
    }

    private void disconnectQuietly() {
        Socket s = guest;
        guest = null; // pas d'événement « close » pour un départ voulu
        closeQuietly(s);
    }

    @Override
    protected void handleOnDestroy() {
        stopDiscoveryQuietly();
        stopServerQuietly();
        disconnectQuietly();
    }
}
