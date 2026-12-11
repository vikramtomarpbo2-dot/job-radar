#!/usr/bin/env bash
# Makes the WhatsApp bot a background service: restarts by itself if it crashes (termux-services/runit)
# and starts again after the phone reboots (needs the Termux:Boot app, opened once).
#   curl -fsSL https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot/keepalive.sh | bash
set -e
DIR="$HOME/seekers-rest-bot"
RAW="https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot"
if [ ! -f "$DIR/.env" ]; then echo "Run the setup command from Seeker’s Rest → Settings → WhatsApp phone bot first."; exit 1; fi

echo "① Updating the bot…"
for f in bot.mjs run.sh cloud.sh package.json package-lock.json; do curl -fsSL "$RAW/$f" -o "$DIR/$f"; done
(cd "$DIR" && npm ci --omit=dev --legacy-peer-deps --no-fund --no-audit --loglevel=error)

echo "② Installing the background service…"
pkg install -y termux-services >/dev/null 2>&1
SV="$PREFIX/var/service/seekers-bot"
mkdir -p "$SV/log"
cat > "$SV/run" <<'RUN'
#!/data/data/com.termux/files/usr/bin/sh
cd "$HOME/seekers-rest-bot" || exit 1
if [ -f UNLINKED ]; then echo "Unlinked from WhatsApp: run  bash ~/seekers-rest-bot/run.sh  to pair again"; exec sleep 3600; fi
exec node bot.mjs 2>&1
RUN
chmod +x "$SV/run"
ln -sf "$PREFIX/share/termux-services/svlogger" "$SV/log/run"

# only one bot may run: stop the old copy started by hand
pkill -f "seekers-rest-bot/run.sh" 2>/dev/null || true
pkill -f "bash run.sh" 2>/dev/null || true
pkill -f "node bot.mjs" 2>/dev/null || true
rm -f "$DIR/bot.pid"

# start after a reboot (Termux:Boot runs this; the profile starts every enabled service)
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/seekers-rest-bot" <<'BOOT'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
. $PREFIX/etc/profile
BOOT
chmod +x "$HOME/.termux/boot/seekers-rest-bot"
command -v termux-wake-lock >/dev/null && termux-wake-lock

echo "③ Starting it…"
export SVDIR="$PREFIX/var/service"
pgrep -f runsvdir >/dev/null || . "$PREFIX/etc/profile.d/start-services.sh"
sleep 6
sv-enable seekers-bot >/dev/null 2>&1 || sv up seekers-bot
sleep 8
sv status seekers-bot || true
echo
echo "✅ Done. The bot now runs in the background and restarts by itself."
echo "   See its log:   tail -f \$PREFIX/var/log/sv/seekers-bot/current"
echo "   Restart it:    sv restart seekers-bot"
