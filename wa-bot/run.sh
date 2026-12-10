#!/usr/bin/env bash
# Keeps the bot running: restarts it after crashes or network drops; stops only when WhatsApp unlinks it.
cd "$(dirname "$0")" || exit 1
command -v termux-wake-lock >/dev/null && termux-wake-lock
while true; do
  node bot.mjs
  code=$?
  if [ "$code" -eq 2 ]; then echo "Unlinked from WhatsApp. Run: bash ~/seekers-rest-bot/run.sh to pair again."; exit 2; fi
  echo "Bot stopped (exit $code). Restarting in 15 seconds… (Ctrl+C to quit)"
  sleep 15
done
