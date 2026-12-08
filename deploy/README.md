# Deploying HMS to a Hostinger VPS

`setup-vps.sh` installs everything on a fresh **Ubuntu 24.04** VPS: Node.js 22, MongoDB 8 (local only, password protected), Caddy (automatic HTTPS for the platform address and every clinic subdomain), the app as a `systemd` service, daily reminders at 18:00 and nightly backups (kept 14 days in `/var/backups/hms`).

## DNS (at the domain's DNS zone)
| Type | Name | Points to |
|---|---|---|
| A | `hms` | the VPS IP |
| A | `*.hms` | the VPS IP |

Clinics are then `https://<clinic-slug>.hms.<your-domain>`, the Super Admin is `https://hms.<your-domain>/super-admin`.

## Private repository access
The script makes a **read-only deploy key** on the server and shows its public half at `http://<VPS-IP>/hms-deploy-key.txt`. Add it in GitHub: repository → **Settings → Deploy keys → Add deploy key** (leave "Allow write access" off). The script waits for it and then continues on its own.

## After install
- Logins and generated passwords: `sudo cat /root/hms-credentials.txt` (hPanel → VPS → Browser terminal).
- Install log: `/post_install.log`; test results: `/var/log/hms-tests.log`; app log: `journalctl -u hms -f`.
- Update to the latest code on GitHub: `sudo hms-update`.
- Moving to a new domain later: point `hms` and `*.hms` (or the new names) at the VPS, set `PLATFORM_DOMAIN` and `CLIENT_ORIGIN` in `/opt/hms/server/.env`, then `sudo systemctl restart hms`. Certificates are issued automatically.
- WhatsApp/SMS: set `NOTIFY_WEBHOOK_URL` (and `NOTIFY_WEBHOOK_TOKEN`) in the same file and restart.
