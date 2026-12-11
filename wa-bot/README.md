# WhatsApp phone bot

Free WhatsApp job alerts: a spare Android phone with its own SIM sends every alert from the spare number to your main number.

How it works: the scanner queues messages in the `wa_outbox` table. `bot.mjs` runs on the spare phone in Termux,
linked to that phone's WhatsApp as a "linked device" (WhatsApp Web protocol via Baileys). Every 15 seconds it checks in
(`wa_pull`), sends anything queued and marks it done (`wa_done`). Its key only reaches those two functions.

## Setup (10 minutes)
1. Spare phone: insert the spare SIM, install WhatsApp, register the spare number.
2. Install **Termux** from F-Droid: https://f-droid.org/packages/com.termux/ (not the Play Store version).
3. In the app: **Settings → WhatsApp phone bot → Create bot key**. Copy the command (open the app on the spare phone, or WhatsApp it to yourself).
4. Paste it into Termux, press Enter, type the two numbers with country code (e.g. `919812345678`).
5. A pairing code appears (also in the app). On the spare phone: WhatsApp → ⋮ → Linked devices → Link a device → *Link with phone number instead* → type the code.
6. "Connected ✅" → tap **Send a test** in the app.

## Keep it running 24/7
1. Make it a background service (restarts by itself, starts after reboot), in Termux:
   `curl -fsSL https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot/keepalive.sh | bash`
2. Install **Termux:Boot** from F-Droid and open it once.
3. Phone settings → Apps → Termux → Battery: *Allow background activity* + *Allow auto launch* (Unrestricted).
4. Recent apps: lock the Termux card. Keep the "wake lock held" notification.
5. Android 14+: Developer options → *Disable child process restrictions* (stops Android killing the bot with "signal 9").
6. Charger + Wi-Fi on, Wi-Fi kept on during sleep.

Log: `tail -f $PREFIX/var/log/sv/seekers-bot/current` · restart: `sv restart seekers-bot`.
The scanner messages you on Telegram if the bot is offline for more than 30 minutes.

## Always on: free cloud server
See [CLOUD.md](CLOUD.md): two commands from the phone put a second bot on a free Google Cloud (or Oracle) server.

## Commands (reply to the bot on WhatsApp)
`apply 2` (or `apply 1 3`) · `skip 3` · `save 1` · `done 3` (Naukri list) · `more` · `status` · `pause` / `resume` · `help`
Numbers refer to the last alert. "apply" sends a tailored email with your CV in the next scan, whatever the score.

## Notes
- Unofficial protocol: use only a spare number. The bot only messages your own number, a few times a day.
- Logs: `~/seekers-rest-bot/bot.log` (when started at boot). Update: run the setup command again.
- Unlinked? Run `bash ~/seekers-rest-bot/run.sh` and pair again.
