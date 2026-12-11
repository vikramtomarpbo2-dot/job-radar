# Run the WhatsApp bot on a free cloud server (Oracle Cloud Always Free)

Why: a server never sleeps, so alerts keep flowing even when Android stops Termux. The phone bot can keep running
as a backup: both bots share the queue safely (each message is claimed by one bot, each command answered once).

## 1. Create the free server (10 min, one time)
1. Sign up at https://signup.cloud.oracle.com (card needed only for verification; Always Free resources are never charged).
   Home region: **India South (Hyderabad)** or **India West (Mumbai)**.
2. Menu → Compute → Instances → **Create instance**
   - Image: **Ubuntu 24.04**
   - Shape: **VM.Standard.E2.1.Micro** (Always Free) — or Ampere A1 if available
   - Networking: keep defaults (public IPv4 address: yes)
   - SSH keys: **Generate a key pair for me** → **Save private key** (a `.key` file lands in Downloads)
3. Create → wait until it says **Running** → copy the **Public IP address**.

## 2. Install the bot from the spare phone (2 min)
In Termux:
```
termux-setup-storage          # once: lets Termux read your Downloads folder (tap Allow)
bash ~/seekers-rest-bot/cloud.sh <PUBLIC-IP> ~/storage/downloads/<your-key-file>.key
```
(If `cloud.sh` is missing, run the keep-alive command once first; it downloads it.)

It installs Node.js and the bot on the server, starts it as a service and prints a **pairing code**
(also shown in the app: Settings → WhatsApp phone bot → ☁️ Cloud).

## 3. Link it
On the spare phone: WhatsApp → ⋮ → **Linked devices** → **Link a device** → **Link with phone number instead** → type the code.
The app then shows **☁️ Cloud: connected** next to **📱 Phone**.

## Useful
- Log: `ssh -i ~/.ssh/seekers-cloud.key ubuntu@<IP> sudo journalctl -u seekers-bot -f`
- Restart: `... sudo systemctl restart seekers-bot`
- The spare phone must stay connected to the internet at least every ~2 weeks so WhatsApp keeps linked devices.
- Unofficial WhatsApp protocol: only ever use the spare number.
