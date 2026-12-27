# WAHA: free WhatsApp alerts

Job Finder's five daily WhatsApp alerts (8 AM, 10 AM, 12 PM, 4 PM, 8 PM Oman time) go out through WAHA, a free,
open-source WhatsApp HTTP API running on our own EC2 server (`setup.py` creates it). WAHA drives WhatsApp Web, which
WhatsApp doesn't officially allow, so a number can get banned: link a **spare SIM's WhatsApp**, never your main number.
Alerts go from the spare number to `WAHA_PHONE` / `WATI_PHONE` (your main number).

- Server: EC2 `seekers-rest-waha` (t3.micro), port 3000 reachable only from the scanner, API key in SSM `/seekers-rest/waha-key`.
- No public dashboard. Admin goes through SSM (Session Manager / Run Command), no SSH.

## Link the spare phone (once, and again if WhatsApp logs it out)
Ask for a pairing code (Run Command on the instance, `AWS-RunShellScript`):

    KEY=$(aws ssm get-parameter --region ap-south-1 --name /seekers-rest/waha-key --with-decryption --query Parameter.Value --output text)
    curl -s -X POST localhost:3000/api/default/auth/request-code -H "X-Api-Key: $KEY" \
         -H 'Content-Type: application/json' -d '{"phoneNumber":"<spare number, country code + digits>"}'

On the spare phone: WhatsApp → Settings → Linked devices → Link a device → **Link with phone number instead** → type
the 8-character code. Check: `curl -s localhost:3000/api/sessions/default -H "X-Api-Key: $KEY"` shows `"status":"WORKING"`.

## Test one message
Run the scanner task with `MODE=test-wati` (Lambda `seekers-rest-scan-trigger` test event `{"scan": "quick", "mode": "test-wati"}`).
