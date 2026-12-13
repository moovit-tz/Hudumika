#!/bin/sh
# Writes /etc/nginx/conf.d/hudumika.conf from the environment and the
# certificates that exist right now. Re-run (and reload nginx) after certbot
# issues or renews a certificate — gateway-entrypoint.sh does both.
#
#   APP_DOMAIN           main app host (app.hudumika.com)
#   APP_HOSTS            optional extra hosts, space-separated, each serving the
#                        same app in single-app mode (custodia.hudumika.com …);
#                        add one only after its DNS points at this server
#   ADMIN_DOMAIN         optional staff console host, with ADMIN_ALLOWED_CIDRS
#   GEREJI_DOMAIN        optional Gereji app host (gereji.hudumika.com), proxied to
#                        the gereji container (compose profile "gereji")
#   HSTS_MAX_AGE         optional; seconds browsers must use HTTPS for these
#                        hosts (Strict-Transport-Security). Off when unset or
#                        not a number. Start small (300), then 31536000 once
#                        every host has served HTTPS reliably: browsers keep
#                        it for the whole period and refuse plain HTTP.
#   HSTS_INCLUDE_SUBDOMAINS  "1" adds includeSubDomains, which covers every
#                        subdomain of each host's name too; only when they
#                        are all HTTPS.
set -eu
out=${HUDUMIKA_NGINX_OUT:-/etc/nginx/conf.d/hudumika.conf}
live=${HUDUMIKA_LE_LIVE:-/etc/letsencrypt/live}
snippets=${HUDUMIKA_NGINX_SNIPPETS:-/etc/nginx/hudumika}

hsts=""
case "${HSTS_MAX_AGE:-}" in
  ''|*[!0-9]*) ;;
  *)
    value="max-age=${HSTS_MAX_AGE}"
    [ "${HSTS_INCLUDE_SUBDOMAINS:-}" = "1" ] && value="$value; includeSubDomains"
    hsts="  add_header Strict-Transport-Security \"$value\" always;"
    ;;
esac

{
  cat "$snippets/http.conf"
  echo
  echo "map \$host \$hudumika_api {"
  echo "  default api:3001;"
  [ -n "${ADMIN_DOMAIN:-}" ] && echo "  ${ADMIN_DOMAIN} admin-api:3001;"
  echo "}"
  echo
  # Port 80: ACME challenges for every host, HTTPS redirect for the rest.
  cat <<HTTP
server {
  listen 80 default_server;
  server_name _;
  location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; }
  location / { return 301 https://\$host\$request_uri; }
}

# Port 443 for any name without its own server block below (a host still
# waiting for its certificate, a bare IP, a spoofed Host): refuse the TLS
# handshake. Without this nginx answers with the first server's certificate
# and app, which the 2026-12-02 gateway test showed for a cert-less host.
server {
  listen 443 ssl default_server;
  ssl_reject_handshake on;
}
HTTP

  for host in ${APP_DOMAIN} ${APP_HOSTS:-}; do
    [ -f "$live/$host/fullchain.pem" ] || { echo "# $host: no certificate yet" ; continue; }
    cat <<SERVER

server {
  listen 443 ssl;
  http2 on;
  server_name $host;
  ssl_certificate     $live/$host/fullchain.pem;
  ssl_certificate_key $live/$host/privkey.pem;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy strict-origin-when-cross-origin always;
$hsts
  include /etc/nginx/hudumika/app-locations.conf;
}
SERVER
  done

  if [ -n "${ADMIN_DOMAIN:-}" ] && [ -f "$live/$ADMIN_DOMAIN/fullchain.pem" ]; then
    echo
    echo "geo \$hudumika_staff_net {"
    echo "  default 0;"
    for cidr in ${ADMIN_ALLOWED_CIDRS}; do echo "  $cidr 1;"; done
    echo "}"
    echo "server {"
    echo "  listen 443 ssl;"
    echo "  http2 on;"
    echo "  server_name ${ADMIN_DOMAIN};"
    echo "  ssl_certificate     $live/${ADMIN_DOMAIN}/fullchain.pem;"
    echo "  ssl_certificate_key $live/${ADMIN_DOMAIN}/privkey.pem;"
    echo "  add_header X-Content-Type-Options nosniff always;"
    echo "  add_header Referrer-Policy no-referrer always;"
    echo "  add_header X-Frame-Options DENY always;"
    echo "  add_header X-Robots-Tag \"noindex, nofollow\" always;"
    [ -n "$hsts" ] && echo "$hsts"
    # Staff networks only; everyone else gets the same 404 as Caddy gave.
    echo "  if (\$hudumika_staff_net = 0) { return 404; }"
    # The admin host only routes people into /console.
    echo "  location = / { return 302 /console; }"
    echo "  include /etc/nginx/hudumika/app-locations.conf;"
    echo "}"
  fi

  if [ -n "${GEREJI_DOMAIN:-}" ]; then
    if [ -f "$live/${GEREJI_DOMAIN}/fullchain.pem" ]; then
      # The upstream is looked up per request (Docker's resolver), so the gateway still
      # starts when the optional gereji container isn't running; requests then get 502.
      cat <<GEREJI

server {
  listen 443 ssl;
  http2 on;
  server_name ${GEREJI_DOMAIN};
  ssl_certificate     $live/${GEREJI_DOMAIN}/fullchain.pem;
  ssl_certificate_key $live/${GEREJI_DOMAIN}/privkey.pem;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy strict-origin-when-cross-origin always;
$hsts
  # Token-bearing public portals (supplier quotes, shared passports, customer yard booking):
  # strip referrer and block search indexing on all of them.
  location ~ ^/(supplier|shared|book)/ {
    add_header X-Content-Type-Options nosniff always;
  $hsts
    add_header Referrer-Policy no-referrer always;
    add_header X-Robots-Tag "noindex, nofollow" always;
    resolver 127.0.0.11 valid=30s ipv6=off;
    set \$gereji_upstream gereji:3000;
    proxy_pass http://\$gereji_upstream;
    include /etc/nginx/hudumika/proxy-headers.conf;
  }
  # Mobile/API proxy path to separated Gulax domain API container
  location ^~ /v1/gulax/ {
    resolver 127.0.0.11 valid=30s ipv6=off;
    set \$gereji_api_upstream gereji-api:3003;
    rewrite ^/v1/gulax/(.*)$ /v1/gereji/$1 break;
    proxy_pass http://\$gereji_api_upstream;
    include /etc/nginx/hudumika/proxy-headers.conf;
  }
  location / {
    resolver 127.0.0.11 valid=30s ipv6=off;
    set \$gereji_upstream gereji:3000;
    proxy_pass http://\$gereji_upstream;
    include /etc/nginx/hudumika/proxy-headers.conf;
  }
}
GEREJI
    else
      echo "# ${GEREJI_DOMAIN}: no certificate yet"
    fi
  fi
} > "$out.tmp"
mv "$out.tmp" "$out"
