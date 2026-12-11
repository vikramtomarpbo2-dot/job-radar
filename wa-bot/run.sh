#!/usr/bin/env bash
# Starts the bot (or, once keepalive.sh made it a background service, restarts that service and shows its log).
cd "$(dirname "$0")" || exit 1
rm -f UNLINKED
command -v termux-wake-lock >/dev/null && termux-wake-lock
SV="${PREFIX:-/data/data/com.termux/files/usr}/var/service/seekers-bot"
if [ -d "$SV" ]; then
  export SVDIR="$PREFIX/var/service"
  pgrep -f runsvdir >/dev/null || . "$PREFIX/etc/profile.d/start-services.sh"
  echo "The bot runs as a background service. Restarting it; its log follows (Ctrl+C closes the log, the bot keeps running)."
  sv restart seekers-bot
  sleep 2
  exec tail -n 30 -f "$PREFIX/var/log/sv/seekers-bot/current"
fi
while true; do
  node bot.mjs
  code=$?
  if [ "$code" -eq 2 ]; then echo "Unlinked from WhatsApp. Run: bash ~/seekers-rest-bot/run.sh to pair again."; exit 2; fi
  if [ "$code" -eq 3 ]; then exit 0; fi  # already running elsewhere
  echo "Bot stopped (exit $code). Restarting in 15 seconds… (Ctrl+C to quit)"
  sleep 15
done
