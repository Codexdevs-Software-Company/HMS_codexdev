#!/usr/bin/env bash
# =============================================================================
#  HMS: one-time VPS setup (Ubuntu 24.04). Runs as Hostinger's post-install
#  script, or by hand:  sudo bash setup-vps.sh
#
#  Installs Node.js 22, MongoDB 8 (local only, password protected), Caddy
#  (automatic HTTPS for every clinic subdomain), the HMS app as a service,
#  daily reminders and nightly database backups.
#
#  The code comes from a PRIVATE GitHub repository through a read-only deploy
#  key that this script creates. Until you add that key to GitHub, the public
#  half is shown at  http://<server-ip>/hms-deploy-key.txt  and the script waits
#  (up to 12 hours), then carries on by itself.
#
#  Output: /post_install.log (Hostinger) or the terminal.
#  Logins and generated passwords: /root/hms-credentials.txt (root only).
# =============================================================================
set -euo pipefail

# ---------- settings (filled in before upload) ----------
PLATFORM_DOMAIN="hmc.codexdevs.tech"     # e.g. hms.codexdevs.tech  (clinics: <slug>.hms.codexdevs.tech)
REPO_SSH="__REPO_SSH__"                   # e.g. git@github.com:owner/hms.git
BRANCH="main"                       # e.g. main
SUPER_ADMIN_EMAIL="muhd.shakiir@gmail.com" # the platform owner's login
SAMPLE_DATA="yes"             # yes = load the two demo clinics (staging); no = empty system
TIMEZONE="Asia/Karachi"
# ---------------------------------------------------------

APP_DIR=/opt/hms
APP_USER=hms
CREDS=/root/hms-credentials.txt
log() { echo "[hms $(date '+%H:%M:%S')] $*"; }
rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "${1:-32}"; }
export DEBIAN_FRONTEND=noninteractive

log "1/9 System packages"
timedatectl set-timezone "$TIMEZONE" || true
apt-get update -y
apt-get install -y curl git gnupg ca-certificates ufw openssl debian-keyring debian-archive-keyring apt-transport-https

log "2/9 Node.js 22"
if ! command -v node >/dev/null || [[ "$(node -v)" != v22* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

log "3/9 MongoDB 8 (listens on 127.0.0.1 only)"
if ! command -v mongod >/dev/null; then
  curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg
  echo "deb [ signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu noble/mongodb-org/8.0 multiverse" > /etc/apt/sources.list.d/mongodb-org-8.0.list
  apt-get update -y
  apt-get install -y mongodb-org
fi
systemctl enable --now mongod
for i in $(seq 1 30); do mongosh --quiet --eval 'db.runCommand({ping:1})' >/dev/null 2>&1 && break; sleep 2; done

if [[ ! -f "$CREDS" ]]; then
  MONGO_ADMIN_PW=$(rand 32); MONGO_APP_PW=$(rand 32); JWT_SECRET=$(rand 64)
  SUPER_ADMIN_PW="Hms-$(rand 14)-9"
  mongosh --quiet admin --eval "db.createUser({user:'admin',pwd:'$MONGO_ADMIN_PW',roles:['root']})"
  # App users live in the admin database (hence authSource=admin), each limited to its own database.
  mongosh --quiet admin --eval "db.createUser({user:'hms',pwd:'$MONGO_APP_PW',roles:[{role:'readWrite',db:'hms'}]}); db.createUser({user:'hmstest',pwd:'$MONGO_APP_PW',roles:[{role:'readWrite',db:'hms_test'}]})"
  grep -q 'authorization: enabled' /etc/mongod.conf || printf '\nsecurity:\n  authorization: enabled\n' >> /etc/mongod.conf
  systemctl restart mongod
  umask 077
  cat > "$CREDS" <<EOF
HMS credentials (created $(date '+%Y-%m-%d %H:%M'))
Super Admin:  https://$PLATFORM_DOMAIN/super-admin/login
  email:      $SUPER_ADMIN_EMAIL
  password:   $SUPER_ADMIN_PW   (change it after the first sign-in)
MongoDB admin password: $MONGO_ADMIN_PW
MongoDB app password:   $MONGO_APP_PW
JWT secret:             $JWT_SECRET
EOF
  chmod 600 "$CREDS"
else
  log "   credentials already exist, keeping them"
  MONGO_APP_PW=$(sed -n 's/^MongoDB app password: *//p' "$CREDS")
  JWT_SECRET=$(sed -n 's/^JWT secret: *//p' "$CREDS")
  SUPER_ADMIN_PW=$(sed -n 's/^  password: *\([^ ]*\).*/\1/p' "$CREDS")
fi
for i in $(seq 1 30); do mongosh --quiet --eval 'db.runCommand({ping:1})' >/dev/null 2>&1 && break; sleep 2; done

log "4/9 Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

log "5/9 Firewall: SSH, HTTP, HTTPS only"
ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable

log "6/9 App user and read-only GitHub deploy key"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/$APP_USER --shell /bin/bash "$APP_USER"
install -d -m 700 -o $APP_USER -g $APP_USER /home/$APP_USER/.ssh
KEY=/home/$APP_USER/.ssh/id_ed25519
[[ -f $KEY ]] || sudo -u $APP_USER ssh-keygen -t ed25519 -N '' -C "hms-deploy@$PLATFORM_DOMAIN" -f $KEY
sudo -u $APP_USER bash -c "ssh-keyscan -t ed25519 github.com >> ~/.ssh/known_hosts 2>/dev/null"
PUBKEY=$(cat $KEY.pub)

# Show the public key (not secret) on http://<ip>/hms-deploy-key.txt while we wait for GitHub.
cat > /etc/caddy/Caddyfile <<EOF
:80 {
	respond /hms-deploy-key.txt "$PUBKEY
" 200
	respond "HMS is being installed. Add the deploy key shown at /hms-deploy-key.txt to the GitHub repository." 200
}
EOF
systemctl reload caddy || systemctl restart caddy

log "   Waiting for the deploy key to be added to $REPO_SSH (Settings > Deploy keys, read-only):"
log "   $PUBKEY"
for i in $(seq 1 1440); do
  if sudo -u $APP_USER git ls-remote "$REPO_SSH" >/dev/null 2>&1; then log "   GitHub access OK"; break; fi
  [[ $i -eq 1440 ]] && { log "   Gave up after 12 hours. Add the key, then run: sudo bash $0"; exit 1; }
  sleep 30
done

log "7/9 Code, build and tests"
install -d -o $APP_USER -g $APP_USER $APP_DIR
if [[ -d $APP_DIR/.git ]]; then
  sudo -u $APP_USER git -C $APP_DIR fetch --depth 1 origin "$BRANCH" && sudo -u $APP_USER git -C $APP_DIR reset --hard "origin/$BRANCH"
else
  sudo -u $APP_USER git clone --depth 1 --branch "$BRANCH" "$REPO_SSH" $APP_DIR
fi
sudo -u $APP_USER bash -c "cd $APP_DIR/web && npm install --no-audit --no-fund && npm run build"
sudo -u $APP_USER bash -c "cd $APP_DIR/server && npm install --no-audit --no-fund"

# Full test suite against the real packages and a real MongoDB (throwaway database).
TEST_URI="mongodb://hmstest:$MONGO_APP_PW@127.0.0.1:27017/hms_test?authSource=admin"
if sudo -u $APP_USER bash -c "cd $APP_DIR/server && TEST_MONGODB_URI='$TEST_URI' npm test" > /var/log/hms-tests.log 2>&1; then
  log "   Tests passed ($(grep -E '^# pass' /var/log/hms-tests.log))"
else
  log "   WARNING: some tests failed, see /var/log/hms-tests.log. Continuing so you can look at the site."
fi
mongosh --quiet "$TEST_URI" --eval 'db.dropDatabase()' >/dev/null 2>&1 || true

cat > $APP_DIR/server/.env <<EOF
NODE_ENV=production
PORT=4000
MONGODB_URI=mongodb://hms:$MONGO_APP_PW@127.0.0.1:27017/hms?authSource=admin
JWT_SECRET=$JWT_SECRET
CLIENT_ORIGIN=https://$PLATFORM_DOMAIN
PLATFORM_DOMAIN=$PLATFORM_DOMAIN
ALLOW_CLINIC_OVERRIDE=false
SUPER_ADMIN_EMAIL=$SUPER_ADMIN_EMAIL
SUPER_ADMIN_PASSWORD=$SUPER_ADMIN_PW
SEED_ADMIN_PASSWORD=HmsDemo-2026
WEB_DIST=$APP_DIR/web/dist
# WhatsApp / SMS gateway (optional):
# NOTIFY_WEBHOOK_URL=
# NOTIFY_WEBHOOK_TOKEN=
EOF
chown $APP_USER:$APP_USER $APP_DIR/server/.env; chmod 600 $APP_DIR/server/.env

if [[ "$SAMPLE_DATA" == "yes" ]]; then
  sudo -u $APP_USER bash -c "cd $APP_DIR/server && npm run seed -- --sample" || log "   seed skipped (clinics already exist)"
else
  sudo -u $APP_USER bash -c "cd $APP_DIR/server && npm run seed -- --admin"
fi

log "8/9 Service, reminders, backups"
cat > /etc/systemd/system/hms.service <<EOF
[Unit]
Description=HMS (clinic platform)
After=network.target mongod.service
Requires=mongod.service

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/server
ExecStart=/usr/bin/node --env-file=.env src/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/hms-reminders.service <<EOF
[Unit]
Description=HMS appointment reminders
[Service]
Type=oneshot
User=$APP_USER
WorkingDirectory=$APP_DIR/server
ExecStart=/usr/bin/node --env-file=.env src/reminders.js
EOF
cat > /etc/systemd/system/hms-reminders.timer <<EOF
[Unit]
Description=Send tomorrow's appointment reminders every day at 18:00
[Timer]
OnCalendar=*-*-* 18:00:00
Persistent=true
[Install]
WantedBy=timers.target
EOF
cat > /usr/local/bin/hms-backup <<EOF
#!/usr/bin/env bash
# Nightly MongoDB backup, kept 14 days, in /var/backups/hms.
set -e
mkdir -p /var/backups/hms
mongodump --quiet --uri='mongodb://hms:$MONGO_APP_PW@127.0.0.1:27017/hms?authSource=admin' --archive=/var/backups/hms/hms-\$(date +%F).archive.gz --gzip
find /var/backups/hms -name '*.archive.gz' -mtime +14 -delete
EOF
chmod 700 /usr/local/bin/hms-backup
echo "30 2 * * * root /usr/local/bin/hms-backup" > /etc/cron.d/hms-backup
cat > /usr/local/bin/hms-update <<EOF
#!/usr/bin/env bash
# Pull the latest code from GitHub, rebuild and restart:  sudo hms-update
set -e
cd $APP_DIR
sudo -u $APP_USER git fetch --depth 1 origin $BRANCH
sudo -u $APP_USER git reset --hard origin/$BRANCH
sudo -u $APP_USER bash -c "cd web && npm install --no-audit --no-fund && npm run build"
sudo -u $APP_USER bash -c "cd server && npm install --no-audit --no-fund --omit=dev"
systemctl restart hms
echo "HMS updated to \$(git -C $APP_DIR log -1 --format='%h %s')"
EOF
chmod 755 /usr/local/bin/hms-update
systemctl daemon-reload
systemctl enable --now hms hms-reminders.timer
systemctl restart hms

log "9/9 HTTPS for the platform and every clinic subdomain"
cat > /etc/caddy/Caddyfile <<EOF
{
	on_demand_tls {
		ask http://127.0.0.1:4000/api/domain-check
	}
}
https:// {
	tls {
		on_demand
	}
	encode gzip
	reverse_proxy 127.0.0.1:4000
}
http:// {
	redir https://{host}{uri} permanent
}
EOF
systemctl reload caddy || systemctl restart caddy

for i in $(seq 1 30); do curl -fs http://127.0.0.1:4000/api/domain-check?domain=$PLATFORM_DOMAIN >/dev/null && break; sleep 2; done
log "Done. Super Admin: https://$PLATFORM_DOMAIN/super-admin/login (password in $CREDS)"
[[ "$SAMPLE_DATA" == "yes" ]] && log "Demo clinics: https://citycare.$PLATFORM_DOMAIN and https://smiledental.$PLATFORM_DOMAIN (admin password HmsDemo-2026)"
