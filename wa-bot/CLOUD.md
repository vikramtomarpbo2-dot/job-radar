# Run the WhatsApp bot on a free cloud server

Why: a server never sleeps, so alerts keep flowing even when Android stops Termux. The phone bot can keep running
as a backup: both bots share the queue safely (each message is claimed by one bot, each command answered once).

## Render (free, no card) — recommended backup

The bot keeps its WhatsApp login in your database (Render wipes its disk on restarts), and your database visits it
every 10 minutes so Render's free plan never puts it to sleep. Free plan: 750 hours a month, enough for 24/7.

1. Sign up at https://render.com (Google or GitHub login; no card needed for the free plan).
2. On the spare phone (Termux), show the 5 values Render will ask for:
   ```
   bash ~/seekers-rest-bot/cloud.sh render
   ```
   (If `cloud.sh` is missing or old, run the keep-alive command once first.)
3. Open https://render.com/deploy?repo=https://github.com/vikramtomarpbo2-dot/job-radar → paste the 5 values →
   **Apply**. First deploy takes ~3 minutes.
4. When it's **Live**, the app shows **🌐 Render: pairing** with a code (Settings → WhatsApp phone bot). Enter it on the
   spare phone: WhatsApp → ⋮ → Linked devices → Link a device → **Link with phone number instead**.
5. The app then shows **🌐 Render: connected** next to **📱 Phone**. Both share the work; if one stops, the other
   keeps sending.

Note: WhatsApp may treat cloud logins with more suspicion than a home phone. Use only the spare number.

## Google Cloud (e2-micro, free tier)

**1. Make a key on the spare phone** (Termux):
```
bash ~/seekers-rest-bot/cloud.sh key
```
It prints one line starting with `ssh-ed25519 …botadmin`. Long-press → copy it. (If `cloud.sh` is missing, run the
keep-alive command once first.)

**2. Create the server** at https://console.cloud.google.com (sign in, accept the free trial; card is for verification).
Menu → Compute Engine → VM instances → **Create instance**:
- Region: **us-central1 (Iowa)**, **us-west1 (Oregon)** or **us-east1 (South Carolina)** — only these are free
- Machine type: **e2-micro**
- OS and storage → Change: **Ubuntu 24.04 LTS (x86/64)**, disk type **Standard persistent disk**, 10–30 GB
  (the default "Balanced" disk is not free)
- Security → Manage access → **Add manually generated SSH keys** → paste the line from step 1
- Create → copy the **External IP**

**3. Install the bot** (Termux):
```
bash ~/seekers-rest-bot/cloud.sh <EXTERNAL-IP>
```
It installs Node.js and the bot as a service and prints a **pairing code** (also in the app: Settings → WhatsApp
phone bot → ☁️ Cloud).

**4. Link it**: spare phone → WhatsApp → ⋮ → **Linked devices** → **Link a device** → **Link with phone number
instead** → type the code. The app then shows **☁️ Cloud: connected**.

**Costs to watch:** the e2-micro, 30 GB standard disk and 1 GB/month traffic are free in those regions; the bot uses
far less traffic. Google may bill about $3.65/month for the external IPv4 address (covered by the $300 trial credit
for 90 days). Set a budget alert: Billing → Budgets & alerts → ₹100.

## Oracle Cloud (Always Free)
Create an Ubuntu VM (shape VM.Standard.E2.1.Micro), download the generated private key, then in Termux:
```
termux-setup-storage
bash ~/seekers-rest-bot/cloud.sh <PUBLIC-IP> ~/storage/downloads/<key-file>.key ubuntu
```

## Useful
- Log: `ssh -i ~/.ssh/seekers-cloud botadmin@<IP> sudo journalctl -u seekers-bot -f`
- Restart: `… sudo systemctl restart seekers-bot`
- The spare phone must be online at least every ~2 weeks so WhatsApp keeps linked devices.
- Unofficial WhatsApp protocol: only ever use the spare number.
