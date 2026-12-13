ARG BASE_IMAGE
FROM eclipse-temurin:25-jdk-noble@sha256:e1a6ad3d4280bd8c0e501c240b51c85534caf2322a2ae9156fc64ed263f3892f AS build
WORKDIR /build
COPY Launcher.java LauncherTest.java ./
RUN javac --release 25 Launcher.java LauncherTest.java && java -ea LauncherTest

FROM ${BASE_IMAGE}
LABEL org.opencontainers.image.source="https://github.com/jkenneydaniel/lobby-goblin"
LABEL org.opencontainers.image.title="Lobby Goblin vanilla Java server launcher" io.lobby-goblin.compatibility="26.4" io.lobby-goblin.application="minecraft-java" io.lobby-goblin.image-revision="1"
COPY --from=build /build/Launcher.class /launcher/
RUN mkdir /game && chown 1000:0 /game
WORKDIR /game
USER 1000:0
EXPOSE 25565/tcp
HEALTHCHECK --interval=10s --timeout=5s --start-period=90s CMD ["java", "-Xmx32m", "-cp", "/launcher", "Launcher", "health"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/bin/sh", "-ec", "umask 007; java -Xmx64m -cp /launcher Launcher; exec java -Xms512m -XX:MaxRAMPercentage=65.0 -jar server.jar --universe /data/content --nogui"]
