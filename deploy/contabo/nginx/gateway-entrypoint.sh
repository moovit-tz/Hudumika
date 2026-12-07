#!/bin/sh
# nginx gateway with Let's Encrypt (certbot, HTTP-01). Replaces the Caddy
# gateway: same hosts, same API paths, now in front of the Next.js app.
#   1. serve port 80 (ACME challenges) and any host that already has a cert;
#   2. request a certificate for each host that has none — one per host, so a
#      host whose DNS doesn't point here yet can't block the others;
#   3. renew twice a day and reload.
set -eu
[ -n "${APP_DOMAIN:-}" ] || { echo 'APP_DOMAIN is required.' >&2; exit 1; }
[ -n "${ACME_EMAIL:-}" ] || { echo 'ACME_EMAIL is required.' >&2; exit 1; }
if [ -n "${ADMIN_DOMAIN:-}" ] && [ -z "${ADMIN_ALLOWED_CIDRS:-}" ]; then
  echo 'ADMIN_ALLOWED_CIDRS is required when ADMIN_DOMAIN is set.' >&2; exit 1
fi
mkdir -p /var/www/certbot

render_and_check() { sh /etc/nginx/hudumika/render-config.sh && nginx -t -q; }

render_and_check
nginx -g 'daemon off;' &
nginx_pid=$!

issue_missing() {
  for host in ${APP_DOMAIN} ${APP_HOSTS:-} ${ADMIN_DOMAIN:-} ${GEREJI_DOMAIN:-}; do
    [ -f "/etc/letsencrypt/live/$host/fullchain.pem" ] && continue
    certbot certonly --webroot -w /var/www/certbot --cert-name "$host" -d "$host" \
      --email "$ACME_EMAIL" --agree-tos --non-interactive --keep-until-expiring \
      || echo "certificate for $host not issued yet (check its DNS); retrying at the next renewal pass" >&2
  done
}

sleep 2
issue_missing
render_and_check && nginx -s reload

trap 'kill -TERM $nginx_pid 2>/dev/null; exit 0' TERM INT
while kill -0 "$nginx_pid" 2>/dev/null; do
  sleep 43200 & wait $! || true
  certbot renew --webroot -w /var/www/certbot --quiet || echo 'certbot renew reported an error' >&2
  issue_missing
  render_and_check && nginx -s reload
done
echo 'nginx exited' >&2
exit 1
