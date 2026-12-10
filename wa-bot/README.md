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

Keep it running: spare phone on charger + Wi-Fi, battery optimisation off for Termux, keep the Termux notification.
After a reboot: open Termux and run `bash ~/seekers-rest-bot/run.sh`, or install **Termux:Boot** (F-Droid) and open it once so it starts by itself.

## Notes
- Unofficial protocol: use only a spare number. The bot only messages your own number, a few times a day.
- Logs: `~/seekers-rest-bot/bot.log` (when started at boot). Update: run the setup command again.
- Unlinked? Run `bash ~/seekers-rest-bot/run.sh` and pair again.
