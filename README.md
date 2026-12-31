# Ledger

Self-hosted personal finance for a household: each person has private data. Runs as Docker on your own server (PostgreSQL, web app, background jobs, encrypted backups).

## Install (Linux homelab)

You do not clone this repo or run `npm build`. Install Docker, run the script in SSH, finish setup in a browser on your phone or laptop.

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-plugin age openssl curl unzip
```

**Release zip** ([latest release](https://github.com/chiragsbalan/expense-ledger/releases)):

```bash
mkdir -p ~/ledger && cd ~/ledger
curl -fsSL -o ledger.zip \
  https://github.com/chiragsbalan/expense-ledger/releases/download/v1.0.2/ledger-docker-v1.0.2.zip
unzip -o ledger.zip
chmod +x docker-up.sh && ./docker-up.sh
```

**Or one command** (creates `~/ledger` and runs the same installer):

```bash
curl -fsSL https://raw.githubusercontent.com/chiragsbalan/expense-ledger/main/scripts/install.sh | bash
```

The script asks for **port** and your server **LAN IP**, then pulls images from GitHub Container Registry and starts the stack. Open the printed URL on any device on your network and complete the **setup wizard** (admin account, optional AI).

Optional: `sudo usermod -aG docker "$USER"` then log in again to run Docker without `sudo`.

Details and updates: see **`INSTALL.txt`** inside the release zip.

## After install

| What | Where |
| --- | --- |
| Data and config | `~/ledger/.ledger-data/` |
| Backup decryption key | `.ledger-data/secrets/backup.key` |
| Passwords / secrets file | `.ledger-data/.env` |

Copy **`backup.key`** and **`.env`** somewhere safe off the server. Invite others from **Admin**.

**Update containers** (from the install folder):

```bash
docker compose --env-file .ledger-data/.env pull
docker compose --env-file .ledger-data/.env up -d
```

## Learn more

| Topic | Doc |
| --- | --- |
| Backups, restore, optional copy to another PC | [docs/operations.md](docs/operations.md) |
| How totals work, privacy, AI, API | [docs/guide.md](docs/guide.md) |
| Build from source, releases, GHCR | [docs/developing.md](docs/developing.md) |