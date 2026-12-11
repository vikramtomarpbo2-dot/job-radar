#!/usr/bin/env bash
# Run on the spare phone (Termux) to put the bot on your free cloud server as well.
#   bash ~/seekers-rest-bot/cloud.sh <server-public-IP> <path-to-the-private-key-file-you-downloaded>
# Example: bash ~/seekers-rest-bot/cloud.sh 140.238.10.20 ~/storage/downloads/ssh-key-2026-12-11.key
set -e
IP="$1"; KEY="$2"; USER_NAME="${3:-ubuntu}"
RAW="https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot"
DIR="$HOME/seekers-rest-bot"
if [ -z "$IP" ] || [ -z "$KEY" ]; then
  echo "Usage: bash ~/seekers-rest-bot/cloud.sh <server-IP> <private-key-file>"
  echo "Tip: run  termux-setup-storage  once, then the key is at ~/storage/downloads/<name>.key"
  exit 1
fi
[ -f "$DIR/.env" ] || { echo "Set up the phone bot first (Settings → WhatsApp phone bot)."; exit 1; }
[ -f "$KEY" ] || { echo "Key file not found: $KEY"; exit 1; }
command -v ssh >/dev/null || pkg install -y openssh >/dev/null
mkdir -p "$HOME/.ssh" && cp "$KEY" "$HOME/.ssh/seekers-cloud.key" && chmod 600 "$HOME/.ssh/seekers-cloud.key"
SSH="ssh -i $HOME/.ssh/seekers-cloud.key -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20"
echo "Connecting to $USER_NAME@$IP…"
scp -i "$HOME/.ssh/seekers-cloud.key" -o StrictHostKeyChecking=accept-new -q "$DIR/.env" "$USER_NAME@$IP:/tmp/seekers.env"
$SSH -t "$USER_NAME@$IP" "curl -fsSL $RAW/server-setup.sh -o /tmp/server-setup.sh && sudo bash /tmp/server-setup.sh /tmp/seekers.env"
echo
echo "To see the cloud bot's log later:  $SSH $USER_NAME@$IP sudo journalctl -u seekers-bot -f"
