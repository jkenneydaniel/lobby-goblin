import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.Comparator;

final class LauncherTest {
    interface Trial { void run() throws Exception; }

    static void reject(Trial operation) throws Exception {
        try { operation.run(); }
        catch (IOException | IllegalArgumentException expected) { return; }
        throw new AssertionError("Expected request to fail.");
    }

    static InputStream stream(String text) {
        return new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8));
    }

    static InputStream packet(String version) throws IOException {
        var bytes = new ByteArrayOutputStream();
        String json = "{\"version\":{\"name\":\"" + version + "\"}}";
        bytes.write(json.length() + 2);
        bytes.write(0);
        bytes.write(json.length());
        bytes.write(json.getBytes(StandardCharsets.UTF_8));
        return new ByteArrayInputStream(bytes.toByteArray());
    }

    public static void main(String[] args) throws Exception {
        reject(() -> Launcher.checkTerms(null));
        reject(() -> Launcher.checkTerms("true"));
        reject(() -> Launcher.checkTerms("minecraft-java@other"));
        reject(() -> Launcher.configuration("20\nonline-mode=false"));
        reject(() -> Launcher.configuration("21"));
        var settings = Launcher.configuration("5");
        assert settings.getProperty("max-players").equals("5");
        assert settings.getProperty("online-mode").equals("true");
        assert settings.getProperty("enable-rcon").equals("false");

        var target = new ByteArrayOutputStream();
        String abc = "a9993e364706816aba3e25717850c26c9cd0d89d";
        Launcher.verify(stream("abc"), target, 3, abc);
        assert target.toString().equals("abc");
        reject(() -> Launcher.verify(stream("abd"), target, 3, abc));
        reject(() -> Launcher.verify(stream("ab"), target, 3, abc));
        reject(() -> Launcher.verify(stream("abcd"), target, 3, abc));
        Launcher.checkStatus(packet(Launcher.VERSION));
        reject(() -> Launcher.checkStatus(packet("other")));
        reject(() -> Launcher.checkStatus(stream("oops")));

        Path directory = Files.createTempDirectory("launcher-test-").toRealPath();
        try {
            Path data = Files.createDirectory(directory.resolve("content"));
            reject(() -> Launcher.checkWorld(directory));
            Path grant = Files.createFile(Files.createDirectory(directory.resolve("initialize")).resolve("fresh"));
            assert Launcher.checkWorld(directory);
            Path level = Files.createDirectory(data.resolve("world")).resolve("level.dat");
            reject(() -> Launcher.checkWorld(directory));
            Files.delete(grant);
            Files.createFile(level);
            reject(() -> Launcher.checkWorld(directory));
            Files.writeString(level, "fixture-world");
            assert !Launcher.checkWorld(directory);
            Files.delete(level);
            Files.createSymbolicLink(level, directory.resolve("other"));
            reject(() -> Launcher.checkWorld(directory));
        } finally {
            try (var items = Files.walk(directory)) {
                for (Path path : items.sorted(Comparator.reverseOrder()).toList()) Files.delete(path);
            }
        }
    }
}
