# Ledger

Self-hosted personal finance for a household: each person has private data. Runs as Docker on your own server (PostgreSQL, web app, background jobs, encrypted backups).

## Install (Linux homelab)

Install Docker, run the script over SSH, then finish setup in a browser on your phone or laptop.

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-plugin age openssl curl unzip
curl -fsSL https://raw.githubusercontent.com/chiragsbalan/expense-ledger/main/scripts/install.sh | bash
```

The script asks you to choose a **port** and **LAN IP** for the app. Open the printed URL on any device on your network and complete the **setup wizard** (admin account, optional AI).

Optional: `sudo usermod -aG docker "$USER"` then log in again to run Docker without `sudo`.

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