# Run the WhatsApp bot on a free cloud server

Why: a server never sleeps, so alerts keep flowing even when Android stops Termux. The phone bot can keep running
as a backup: both bots share the queue safely (each message is claimed by one bot, each command answered once).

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
