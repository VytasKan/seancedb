# SéanceDB VPS Runbook (no Docker)

Non-Docker path for a plain Linux host (Debian/Ubuntu or RHEL/Fedora family). It reaches the same end state as `scripts/deploy-docker.sh`: a healthy gateway bound to loopback, a persistent Crew home, and a dashboard token stored at `$HOME/.seancedb/dashboard.token` (mode `0600`).

> **Assumption.** The Kiro Crew CLI subcommands and flags below (`login --email ... --password-stdin`, `mint-token --ttl <seconds>`, `gateway start`) are the same forms used by `crew_login` and `crew_mint_token` in `scripts/deploy-docker.sh`. They follow the Kiro Crew documentation as understood when this runbook was written and were not confirmed against a published CLI reference. If the CLI differs, change only the commands marked `# CLI` here and the matching two functions in the script. Install URLs are placeholders for the values in the official Kiro Crew docs.

You need SSH access and `sudo` on the host. Run every command as the unprivileged service user unless it starts with `sudo`.

Never paste real secrets into this file, shell history, or a unit file. Secrets go only in the root-only environment file (step 4) and in `.env`-style files excluded from git.

## 1. Prerequisites: Node.js

Install Node.js (LTS, 20 or newer) with the official installer for your distribution. Use the NodeSource or nodejs.org instructions; do not use an unpinned `curl | sudo bash` from an unverified source.

```bash
# Debian/Ubuntu, after adding the official NodeSource repository per nodejs.org docs
sudo apt-get update -y
sudo apt-get install -y nodejs curl

# RHEL/Fedora family
# sudo dnf install -y nodejs curl

node --version   # expect v20 or newer
```

Create a dedicated service user:

```bash
sudo useradd --system --create-home --home-dir /var/lib/seancedb --shell /usr/sbin/nologin seancedb
```

The service user's home, `/var/lib/seancedb`, holds the Crew home and the token directory. Never delete or recreate it as part of an upgrade or rollback.

## 2. Install the Kiro Crew CLI

Install each CLI release into its own versioned directory and point a symlink at the active one. This makes rollback a symlink swap (step 5).

```bash
sudo install -d -o root -g root -m 0755 /opt/kiro-crew/releases
# CLI: install per the official Kiro Crew docs, into a versioned directory, e.g.
#   /opt/kiro-crew/releases/<version>/bin/kiro
# Verify the download checksum/signature as the docs describe before installing.

sudo ln -sfn /opt/kiro-crew/releases/<version> /opt/kiro-crew/current
sudo ln -sf  /opt/kiro-crew/current/bin/kiro /usr/local/bin/kiro

kiro --version
```

Replace `<version>` with the installed release. Keep at least the previous release directory on disk.

## 3. First-run login and token minting

Run these as the `seancedb` user so the Crew home and token land in `/var/lib/seancedb`.

Prepare the credentials in a root-only environment file (also used by the service in step 4). Create it with restrictive permissions first, then edit it:

```bash
sudo install -d -o root -g root -m 0755 /etc/seancedb
sudo install -o root -g root -m 0600 /dev/null /etc/seancedb/seancedb.env
sudo ${EDITOR:-nano} /etc/seancedb/seancedb.env
```

Contents (placeholders only; fill in real values in the editor):

```ini
# /etc/seancedb/seancedb.env  (root:root, mode 0600)
SEANCEDB_BIND_ADDR=127.0.0.1
SEANCEDB_PORT=3000
SEANCEDB_AI_API_KEY=<set-in-editor>
SEANCEDB_ADMIN_EMAIL=<set-in-editor>
SEANCEDB_ADMIN_PASSWORD=<set-in-editor>
SEANCEDB_TOKEN_TTL=86400
```

Log in. The password is passed on stdin so it never appears in the process list or shell history:

```bash
sudo -u seancedb -H bash -c '
  set -euo pipefail
  set -a; . /etc/seancedb/seancedb.env; set +a   # readable only if you run via sudo -E; see note
  printf "%s\n" "${SEANCEDB_ADMIN_PASSWORD}" | kiro crew login --email "${SEANCEDB_ADMIN_EMAIL}" --password-stdin   # CLI
'
```

Note: `seancedb` cannot read a root-only file. Either run this block as root with `sudo -u seancedb -H env ...`, or log in once interactively as `seancedb` and type the password at the prompt. Do not loosen the file mode to work around this, and do not enable `set -x` in any shell that holds these values.

Start the gateway (step 4), wait until it is healthy, then mint the token:

```bash
curl -sf --max-time 2 "http://127.0.0.1:3000/health" && echo healthy

sudo -u seancedb -H bash -c '
  set -euo pipefail
  umask 077
  install -d -m 0700 "$HOME/.seancedb"
  token="$(kiro crew mint-token --ttl 86400 | tr -d "\r\n")"   # CLI
  [ -n "$token" ] || { echo "empty token" >&2; exit 4; }
  tmp="$(mktemp "$HOME/.seancedb/.dashboard.token.XXXXXX")"
  printf "%s\n" "$token" > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$HOME/.seancedb/dashboard.token"
'
```

The token file is `/var/lib/seancedb/.seancedb/dashboard.token`, i.e. `$HOME/.seancedb/dashboard.token` for the `seancedb` user, mode `0600`, directory `0700`. It is never stored in the repository or in any log. Mint again only when the file is absent or expired.

Open the dashboard through an SSH tunnel (the gateway is on loopback):

```bash
ssh -L 3000:127.0.0.1:3000 <user>@<host>
# then browse to http://127.0.0.1:3000/dashboard?token=<contents of dashboard.token>
```

If you put a reverse proxy with TLS in front instead, keep the gateway on `127.0.0.1` and let the proxy listen publicly.

## 4. Run the gateway under systemd

`/etc/systemd/system/seancedb-gateway.service`:

```ini
[Unit]
Description=SeanceDB Kiro Crew gateway
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=seancedb
Group=seancedb
WorkingDirectory=/var/lib/seancedb
# Root-only file (root:root 0600). systemd reads it as root before dropping privileges.
# Secrets are never written inline in this unit.
EnvironmentFile=/etc/seancedb/seancedb.env
# CLI: loopback bind by default; override only via SEANCEDB_BIND_ADDR in the env file.
ExecStart=/usr/local/bin/kiro crew gateway start --host ${SEANCEDB_BIND_ADDR} --port ${SEANCEDB_PORT}
Restart=on-failure
RestartSec=5

# Hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=/var/lib/seancedb
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true

[Install]
WantedBy=multi-user.target
```

Enable and verify:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now seancedb-gateway
systemctl status seancedb-gateway --no-pager
ss -ltn | grep ':3000'                      # must show 127.0.0.1:3000, not 0.0.0.0
curl -sf http://127.0.0.1:3000/health && echo healthy
journalctl -u seancedb-gateway -n 50 --no-pager
```

Logs go to the journal. Confirm the token string does not appear in them.

## 5. Rollback

Rollback replaces only the CLI/gateway binary. It never touches the Crew home (`/var/lib/seancedb`), its SQLite data, or the token directory. Do not run `rm -rf`, `userdel -r`, or anything else against `/var/lib/seancedb`.

```bash
# 1. Stop the service
sudo systemctl stop seancedb-gateway

# 2. Find the previous release and the current one
ls -1 /opt/kiro-crew/releases
readlink /opt/kiro-crew/current

# 3. Swap the symlink to the previous version
sudo ln -sfn /opt/kiro-crew/releases/<previous-version> /opt/kiro-crew/current

# 4. Confirm the binary version
kiro --version

# 5. Restart and verify health
sudo systemctl start seancedb-gateway
curl -sf http://127.0.0.1:3000/health && echo healthy
```

Afterward, check that data is intact (for example, board and post counts match what you recorded before the upgrade) and that `$HOME/.seancedb/dashboard.token` is still present. If the previous release rejects the existing token, mint a new one with the step 3 block.

To roll forward again, repeat the same steps with the newer release directory.
