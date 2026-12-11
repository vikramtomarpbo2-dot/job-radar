#!/usr/bin/env bash
# One-time setup on the spare phone (Termux). Get the full command from Seeker’s Rest → Settings → WhatsApp phone bot:
#   bash setup.sh <SUPABASE_URL> <SUPABASE_KEY> <BOT_KEY>
set -e
URL="$1"; KEY="$2"; BOTKEY="$3"
if [ -z "$BOTKEY" ]; then echo "Copy the full command from Seeker’s Rest → Settings → WhatsApp phone bot."; exit 1; fi
RAW="https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot"
DIR="$HOME/seekers-rest-bot"

echo "① Installing Node.js (one time, 1–3 minutes)…"
pkg update -y >/dev/null 2>&1 || true
pkg install -y nodejs-lts curl >/dev/null

echo "② Downloading the bot…"
mkdir -p "$DIR"; cd "$DIR"
for f in bot.mjs run.sh cloud.sh package.json package-lock.json; do curl -fsSL "$RAW/$f" -o "$f"; done
npm ci --omit=dev --legacy-peer-deps --no-fund --no-audit --loglevel=error

if [ ! -f .env ] || ! grep -q "^BOT_PHONE=" .env; then
  echo
  read -r -p "③ THIS spare phone's WhatsApp number, with country code (e.g. 919812345678): " BOT < /dev/tty
  read -r -p "   YOUR main WhatsApp number that should get the alerts (e.g. 919876543210): " TO < /dev/tty
else
  BOT=$(grep "^BOT_PHONE=" .env | cut -d= -f2-); TO=$(grep "^TO_PHONE=" .env | cut -d= -f2-)
fi
umask 077
cat > .env <<ENV
SUPABASE_URL=$URL
SUPABASE_KEY=$KEY
BOT_KEY=$BOTKEY
BOT_PHONE=$BOT
TO_PHONE=$TO
ENV

# start again by itself after the phone restarts (needs the Termux:Boot app, opened once)
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/seekers-rest-bot" <<'BOOT'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd "$HOME/seekers-rest-bot" && bash run.sh >> bot.log 2>&1 &
BOOT
chmod +x "$HOME/.termux/boot/seekers-rest-bot"

echo "④ Starting. A pairing code appears in a few seconds (also shown in the app under Settings)."
exec bash run.sh
