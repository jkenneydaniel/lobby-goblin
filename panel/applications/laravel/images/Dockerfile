ARG BASE_IMAGE
FROM composer:2@sha256:7300b1d7254fa3d1db0d6b30f006f7898fc768f28db6720607cb66e59566032f AS composer
FROM ${BASE_IMAGE} AS runtime
RUN docker-php-ext-install pcntl && cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"

FROM runtime AS build
WORKDIR /app
COPY --from=composer /usr/bin/composer /usr/local/bin/composer
RUN apt-get update && apt-get install -y --no-install-recommends unzip git
COPY . .
RUN mkdir -p bootstrap/cache config storage/framework/views storage/framework/cache/data storage/logs \
 && composer install --no-interaction --no-dev --prefer-dist --no-scripts --no-plugins --optimize-autoloader \
 && touch database/database.sqlite \
 && BUILD_SCHEMA=1 php artisan migrate --force --no-interaction \
 && BUILD_SCHEMA=1 php artisan route:cache

FROM runtime
WORKDIR /app
COPY --from=build /app /app
COPY <<'CONFIG' /app/apache.conf
ServerName localhost
Listen 8080
DefaultRuntimeDir /tmp
PidFile /tmp/apache2.pid
ErrorLog /tmp/apache-error.log
Include /etc/apache2/mods-enabled/*.load
TypesConfig /etc/mime.types
User www-data
Group www-data
StartServers 2
MinSpareServers 1
MaxSpareServers 3
MaxRequestWorkers 8
DocumentRoot /app/public
<Directory />
    Require all denied
</Directory>
<Directory /app/public>
    Require all granted
    Options None
    AllowOverride None
    DirectoryIndex index.php
    FallbackResource /index.php
    <Files "index.php">
        SetHandler application/x-httpd-php
    </Files>
</Directory>
CONFIG
RUN ln -s /data instance && chown -R 1000:0 storage bootstrap/cache
USER 1000:0
RUN apache2 -t -f /app/apache.conf
LABEL org.opencontainers.image.source="https://github.com/jkenneydaniel/lobby-goblin"
LABEL org.opencontainers.image.title="Lobby Goblin Laravel" io.lobby-goblin.compatibility="13.46.0" io.lobby-goblin.application="laravel" io.lobby-goblin.image-revision="1"
EXPOSE 8080/tcp
HEALTHCHECK --interval=3s --timeout=2s --start-period=10s CMD ["php", "health.php"]
STOPSIGNAL SIGTERM
CMD ["php", "runtime.php"]
