#!/usr/bin/env bash
# Installs the WhatsApp bot as an always-on service on a free cloud server (Oracle Cloud Always Free, Ubuntu 22.04/24.04).
# Normally started from the phone by cloud.sh, which passes the bot settings file:
#   sudo bash server-setup.sh /tmp/seekers.env
set -e
SRC_ENV="${1:-/tmp/seekers.env}"
RAW="https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot"
DIR=/opt/seekers-rest-bot
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo."; exit 1; }
[ -f "$SRC_ENV" ] || { echo "Settings file $SRC_ENV not found: run cloud.sh from the phone."; exit 1; }

if [ ! -f /swapfile ] && [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 1500000 ]; then  # 1 GB servers: add swap
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "① Installing Node.js 22…"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates >/dev/null
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
node -v

echo "② Installing the bot…"
id seekers >/dev/null 2>&1 || useradd --system --create-home --home-dir "$DIR" --shell /usr/sbin/nologin seekers
mkdir -p "$DIR"
for f in bot.mjs package.json package-lock.json; do curl -fsSL "$RAW/$f" -o "$DIR/$f"; done
grep -v '^BOT_NAME=' "$SRC_ENV" > "$DIR/.env"
echo "BOT_NAME=cloud" >> "$DIR/.env"
chmod 600 "$DIR/.env"
rm -f "$SRC_ENV"
(cd "$DIR" && npm ci --omit=dev --legacy-peer-deps --no-fund --no-audit --loglevel=error)
chown -R seekers:seekers "$DIR"

echo "③ Creating the always-on service…"
cat > /etc/systemd/system/seekers-bot.service <<UNIT
[Unit]
Description=Seeker's Rest WhatsApp bot
After=network-online.target
Wants=network-online.target

[Service]
User=seekers
WorkingDirectory=$DIR
ExecStartPre=/bin/rm -f $DIR/UNLINKED
ExecStart=/usr/bin/node bot.mjs
Restart=always
RestartSec=10
# exit 2 = WhatsApp unlinked this device: don't loop, wait for a new pairing (sudo systemctl restart seekers-bot)
RestartPreventExitStatus=2
MemoryMax=400M

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now seekers-bot >/dev/null 2>&1
sleep 12
echo
echo "④ Pairing code (also shown in the app under Settings → WhatsApp phone bot):"
journalctl -u seekers-bot --no-pager -n 30 | grep -A3 "Pairing code" | tail -4 || true
journalctl -u seekers-bot --no-pager -n 5 | grep -q "Connected" && echo "Already connected ✅"
echo
echo "On the spare phone: WhatsApp → ⋮ → Linked devices → Link a device → 'Link with phone number instead' → type the code."
echo "Log: sudo journalctl -u seekers-bot -f    Restart: sudo systemctl restart seekers-bot"
