#!/usr/bin/env bash
# Run on the spare phone (Termux) to put the bot on a free cloud server as well.
#
# Google Cloud (recommended):
#   1. bash ~/seekers-rest-bot/cloud.sh key            → prints a key line to paste into Google's "Add SSH key" box
#   2. bash ~/seekers-rest-bot/cloud.sh <server-IP>    → installs and starts the bot on the server
# Oracle Cloud (key file downloaded from Oracle):
#   bash ~/seekers-rest-bot/cloud.sh <server-IP> ~/storage/downloads/<key-file>.key ubuntu
set -e
RAW="https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot"
DIR="$HOME/seekers-rest-bot"
OWN="$HOME/.ssh/seekers-cloud"   # key made on this phone (Google Cloud)
command -v ssh >/dev/null || pkg install -y openssh >/dev/null
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"

if [ "$1" = "render" ]; then
  [ -f "$DIR/.env" ] || { echo "Set up the phone bot first (Settings → WhatsApp phone bot)."; exit 1; }
  echo
  echo "1) Open: https://render.com/deploy?repo=https://github.com/vikramtomarpbo2-dot/job-radar"
  echo "2) Fill these 5 values (long-press a value to copy it):"
  for k in SUPABASE_URL SUPABASE_KEY BOT_KEY BOT_PHONE TO_PHONE; do
    echo; echo "$k"; grep "^$k=" "$DIR/.env" | cut -d= -f2-
  done
  echo
  echo "3) Apply → wait for 'Live' → the pairing code shows in the app (Settings → WhatsApp phone bot → Render)."
  exit 0
fi

if [ "$1" = "key" ]; then
  [ -f "$OWN" ] || ssh-keygen -q -t ed25519 -N "" -C botadmin -f "$OWN"
  echo
  echo "Copy this whole line into Google Cloud (VM → Security → Add manually generated SSH keys):"
  echo
  cat "$OWN.pub"
  echo
  echo "The user name will be: botadmin"
  exit 0
fi

IP="$1"; KEY="${2:-$OWN}"; USER_NAME="${3:-}"
if [ -z "$IP" ]; then
  echo "Usage: bash ~/seekers-rest-bot/cloud.sh key   (then)   bash ~/seekers-rest-bot/cloud.sh <server-IP>"
  exit 1
fi
[ -f "$DIR/.env" ] || { echo "Set up the phone bot first (Settings → WhatsApp phone bot)."; exit 1; }
[ -f "$KEY" ] || { echo "Key not found: $KEY  (for Google Cloud run: bash ~/seekers-rest-bot/cloud.sh key)"; exit 1; }
if [ "$KEY" != "$OWN" ]; then cp "$KEY" "$HOME/.ssh/seekers-cloud.key"; KEY="$HOME/.ssh/seekers-cloud.key"; fi
chmod 600 "$KEY"
[ -n "$USER_NAME" ] || { [ "$KEY" = "$OWN" ] && USER_NAME=botadmin || USER_NAME=ubuntu; }
OPTS="-i $KEY -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20"
echo "Connecting to $USER_NAME@$IP…"
scp $OPTS -q "$DIR/.env" "$USER_NAME@$IP:/tmp/seekers.env"
ssh $OPTS -t "$USER_NAME@$IP" "curl -fsSL $RAW/server-setup.sh -o /tmp/server-setup.sh && sudo bash /tmp/server-setup.sh /tmp/seekers.env"
echo
echo "Cloud bot log later:  ssh $OPTS $USER_NAME@$IP sudo journalctl -u seekers-bot -f"
