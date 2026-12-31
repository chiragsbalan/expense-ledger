# Operations

## What runs in Docker

| Service | Role |
| --- | --- |
| `app` | Web UI and API |
| `worker` | Recurring entries, subscriptions, alerts, snapshots, cleanup; daily NAV/stock refresh (IST) |
| `db` | PostgreSQL 17 |
| `backup` | Nightly encrypted snapshot of DB and attachments (`BACKUP_KEEP`, default 3) |
| `stock-api` | Optional Indian stock quotes ([Indian Stock Market API](https://github.com/0xramm/Indian-Stock-Market-API)). Default `INDIAN_STOCK_API_URL=http://stock-api:8787`. Holdings with asset class stock/etf and NSE/BSE symbol (e.g. `RELIANCE`, `INFY.NS`) update from here. |

## External backup (optional)

1. **Admin → External backup → Set up**, pick Mac, Windows, or Linux, download the script, run the command shown.
2. That machine fetches the server backup every Sunday at 10:00 (local time) and keeps only the latest copy.
3. On-server backups still run nightly. Skip this if you only keep copies on the server.

## Restore

From a git checkout (paths use `./scripts/`):

```bash
./scripts/restore.sh --test
./scripts/restore.sh --test ~/ledger-20261231-020000.tar.age
./scripts/restore.sh ~/ledger-20261231-020000.tar.age
```

On a new server after install, use `./scripts/restore.sh --key /path/to/backup.key FILE`. Put the key in `secrets/backup.key` and set `AGE_RECIPIENT` in `.env` from `age-keygen -y secrets/backup.key`.

## Install from source (advanced)

If you cloned the repo instead of using the release zip:

```bash
sudo apt install docker.io docker-cli docker-compose age openssl
./scripts/install.sh
```

Open the browser wizard, or `./scripts/ledger setup` for a one-time admin invite link.

### Everyday commands (source install)

```bash
./scripts/ledger status
./scripts/ledger logs app
./scripts/ledger up
./scripts/ledger backup
./scripts/ledger reset <username>
```