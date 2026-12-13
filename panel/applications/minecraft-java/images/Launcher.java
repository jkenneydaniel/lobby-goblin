import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.util.HexFormat;
import java.util.Properties;
import java.util.concurrent.TimeUnit;

/** Only the release reviewed with this image may be fetched or started. */
final class Launcher {
    static final String VERSION = "26.4";
    static final String SHA1 = "61082a6d523bb729ae1e775a0c3c74bdee576c27";
    static final long BYTES = 64185881;
    static final String SOURCE = "https://piston-data.mojang.com/v1/objects/" + SHA1 + "/server.jar";
    static final int PORT = 25565;

    static void checkTerms(String value) {
        if (!("minecraft-java@" + VERSION).equals(value))
            throw new IllegalArgumentException("An administrator must accept the Minecraft EULA for this release.");
    }

    static Properties configuration(String limit) {
        if (limit == null || !limit.matches("([1-9]|1[0-9]|20)"))
            throw new IllegalArgumentException("Invalid player limit.");
        Properties props = new Properties();
        props.setProperty("server-port", String.valueOf(PORT));
        props.setProperty("level-name", "world");
        props.setProperty("max-players", limit);
        props.setProperty("online-mode", "true");
        props.setProperty("enable-rcon", "false");
        props.setProperty("enable-query", "false");
        props.setProperty("management-server-enabled", "false");
        props.setProperty("enable-status", "true");
        props.setProperty("hide-online-players", "true");
        props.setProperty("motd", "Vanilla survival | " + VERSION);
        return props;
    }

    // Mojang's version manifest publishes a SHA-1 and byte count. Check both,
    // including on restarts, and never follow a redirect or store a partial JAR.
    static void verify(InputStream source, OutputStream target, long size, String digest) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-1");
        byte[] buffer = new byte[65536];
        long start = System.nanoTime();
        long total = 0;
        for (int n; (n = source.read(buffer)) >= 0;) {
            total += n;
            if (total > size || System.nanoTime() - start > TimeUnit.SECONDS.toNanos(150))
                throw new IOException("Server download exceeded its bounds.");
            hash.update(buffer, 0, n);
            target.write(buffer, 0, n);
        }
        if (total != size || !digest.equals(HexFormat.of().formatHex(hash.digest())))
            throw new IOException("Server file does not match the reviewed release.");
    }

    static void install(Path jar) throws Exception {
        if (Files.exists(jar, LinkOption.NOFOLLOW_LINKS)) {
            try (InputStream stream = Files.newInputStream(jar, LinkOption.NOFOLLOW_LINKS)) {
                verify(stream, OutputStream.nullOutputStream(), BYTES, SHA1);
            }
            return;
        }
        HttpURLConnection request = (HttpURLConnection) URI.create(SOURCE).toURL().openConnection();
        request.setInstanceFollowRedirects(false);
        request.setConnectTimeout(10000);
        request.setReadTimeout(15000);
        Path pending = Path.of("server.jar.part");
        try {
            if (request.getResponseCode() != 200 || request.getContentLengthLong() > BYTES)
                throw new IOException("The pinned server download is unavailable.");
            try (InputStream stream = request.getInputStream();
                 OutputStream output = Files.newOutputStream(pending, LinkOption.NOFOLLOW_LINKS,
                        StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE)) {
                verify(stream, output, BYTES, SHA1);
            }
            Files.move(pending, jar, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            request.disconnect();
            Files.deleteIfExists(pending);
        }
    }

    static boolean checkWorld(Path root) throws IOException {
        Path data = root.resolve("content");
        Path world = data.resolve("world");
        Path level = world.resolve("level.dat");
        if (!data.toRealPath().equals(data))
            throw new IOException("Unexpected world mount.");
        if (Files.isRegularFile(root.resolve("initialize/fresh"), LinkOption.NOFOLLOW_LINKS)) {
            try (var entries = Files.list(data)) {
                if (entries.findAny().isPresent())
                    throw new IOException("Existing data found during initialization.");
            }
            return true;
        }
        if (!Files.isDirectory(world, LinkOption.NOFOLLOW_LINKS) ||
                !Files.isRegularFile(level, LinkOption.NOFOLLOW_LINKS) || Files.size(level) == 0)
            throw new IOException("Missing world data. Review retained storage before continuing.");
        return false;
    }

    static int varInt(InputStream in) throws IOException {
        int value = 0;
        for (int offset = 0; offset <= 14; offset += 7) {
            int next = in.read();
            if (next < 0) throw new EOFException();
            value |= (next & 127) << offset;
            if (next < 128) return value;
        }
        throw new IOException("Invalid status length.");
    }

    static void checkStatus(InputStream input) throws IOException {
        int length = varInt(input);
        if (length < 3 || length > 131072) throw new IOException("Invalid status frame.");
        byte[] bytes = input.readNBytes(length);
        if (bytes.length != length) throw new EOFException();
        var body = new ByteArrayInputStream(bytes);
        if (varInt(body) != 0 || varInt(body) != body.available())
            throw new IOException("Invalid status payload.");
        String response = new String(body.readAllBytes(), StandardCharsets.UTF_8);
        if (!response.contains("\"version\"") || !response.contains("\"" + VERSION + "\""))
            throw new IOException("Waiting for the selected game version.");
    }

    // Use the local game listener's status protocol, without admin credentials.
    static void probe() throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", PORT), 1500);
            socket.setSoTimeout(2000);
            var out = new DataOutputStream(socket.getOutputStream());
            out.write(new byte[]{19, 0, -1, -1, -1, -1, 15, 9});
            out.writeBytes("127.0.0.1");
            out.writeShort(PORT);
            out.write(new byte[]{1, 1, 0});
            out.flush();
            checkStatus(socket.getInputStream());
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length == 1 && args[0].equals("health")) {
            probe();
            return;
        }
        checkTerms(System.getenv("ACCEPTED_TERMS"));
        Properties settings = configuration(System.getenv("MAX_PLAYERS"));
        Path root = Path.of("/data");
        boolean fresh = checkWorld(root);
        install(Path.of("server.jar"));
        try (OutputStream out = Files.newOutputStream(Path.of("server.properties"))) {
            settings.store(out, "Managed by Lobby Goblin");
        }
        Files.writeString(Path.of("eula.txt"), "eula=true\n");
        if (fresh) Files.delete(root.resolve("initialize/fresh"));
    }
}
