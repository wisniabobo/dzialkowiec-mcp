#!/usr/bin/env bash
# Wdraza strone i serwer na maszyne z Ubuntu, nginx i Node 20+.
#   wdrozenie/wdroz.sh root@serwer domena.pl [klucz-ssh]
# Nowe wydanie ladzi obok starego. Gdy nie odpowiada, wraca poprzednie.
set -euo pipefail
CEL=${1:?podaj uzytkownik@serwer}
DOMENA=${2:?podaj domene}
SSH=(ssh -o ServerAliveInterval=15 ${3:+-o IdentitiesOnly=yes -i "$3"})
cd "$(dirname "$0")/.."

npm run -s build
npm run -s strona -- "https://$DOMENA/"
NR=$(date +%Y%m%d-%H%M%S)
PACZKA=$(mktemp -d)
trap 'rm -rf "$PACZKA"' EXIT
cp -R dist "$PACZKA/dist"
cp -R strona/gotowa "$PACZKA/strona"
cp package.json "$PACZKA/"
for f in dzialkowiec.service nginx.conf; do sed "s/DOMENA/$DOMENA/g" "wdrozenie/$f" > "$PACZKA/$f"; done

"${SSH[@]}" "$CEL" "mkdir -p /opt/dzialkowiec/wydania/$NR"
COPYFILE_DISABLE=1 tar -C "$PACZKA" --no-xattrs -czf - . | "${SSH[@]}" "$CEL" "tar -C /opt/dzialkowiec/wydania/$NR --no-same-owner -xzf -"
"${SSH[@]}" "$CEL" NR="$NR" DOMENA="$DOMENA" bash -s <<'ZDALNIE'
set -euo pipefail
W=/opt/dzialkowiec/wydania/$NR
id dzialkowiec >/dev/null 2>&1 || useradd --system --home-dir /var/lib/dzialkowiec --shell /usr/sbin/nologin dzialkowiec
chown -R root:root /opt/dzialkowiec
find "$W" -type d -exec chmod 755 {} +
find "$W" -type f -exec chmod 644 {} +
POPRZEDNIE=$(readlink -f /opt/dzialkowiec/aktualne 2>/dev/null || true)

przelacz() { ln -sfn "$1" /opt/dzialkowiec/.nowe && mv -Tf /opt/dzialkowiec/.nowe /opt/dzialkowiec/aktualne; }
zdrowy() { for _ in $(seq 1 20); do curl -fsS -m 3 http://127.0.0.1:3377/zdrowie >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }

przelacz "$W"
install -m 644 "$W/dzialkowiec.service" /etc/systemd/system/dzialkowiec.service
systemctl daemon-reload
systemctl enable -q dzialkowiec
systemctl restart dzialkowiec
if ! zdrowy; then
  echo "Nowe wydanie nie odpowiada:" >&2
  journalctl -u dzialkowiec -n 25 --no-pager >&2
  if [ -n "$POPRZEDNIE" ]; then przelacz "$POPRZEDNIE"; systemctl restart dzialkowiec; echo "Wrocilo poprzednie wydanie." >&2; fi
  exit 1
fi

# nginx: najpierw samo HTTP, zeby zdobyc certyfikat, potem calosc. Kazda zmiana przechodzi test przed przeladowaniem.
KONF=/etc/nginx/sites-available/$DOMENA.conf
STARY=$(mktemp)
[ -f "$KONF" ] && cp "$KONF" "$STARY"
wgraj() {
  cp "$1" "$KONF"
  ln -sfn "$KONF" "/etc/nginx/sites-enabled/$DOMENA.conf"
  if nginx -t 2>/tmp/nginx-test.txt; then systemctl reload nginx; else
    cat /tmp/nginx-test.txt >&2
    if [ -s "$STARY" ]; then cp "$STARY" "$KONF"; else rm -f "$KONF" "/etc/nginx/sites-enabled/$DOMENA.conf"; fi
    exit 1
  fi
}
mkdir -p /var/www/dzialkowiec-acme
if [ ! -f "/etc/letsencrypt/live/$DOMENA/fullchain.pem" ]; then
  TMP=$(mktemp)
  sed -n '1,/^}/p' "$W/nginx.conf" > "$TMP"
  wgraj "$TMP"
  certbot certonly --webroot -w /var/www/dzialkowiec-acme -d "$DOMENA" --non-interactive --deploy-hook "systemctl reload nginx"
fi
wgraj "$W/nginx.conf"
# Zostaja trzy ostatnie wydania.
ls -1dt /opt/dzialkowiec/wydania/*/ | tail -n +4 | xargs -r rm -rf
echo "Dziala: https://$DOMENA (wydanie $NR)"
ZDALNIE
