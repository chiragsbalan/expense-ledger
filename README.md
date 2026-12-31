# Ledger

A self-hosted personal finance tracker for several people, each with private data.
Built with Next.js, TypeScript and PostgreSQL, and run with Docker Compose.

## Services

| Service | Purpose |
| --- | --- |
| `app` | Web app and API |
| `worker` | Every 10 minutes: recurring entries, subscriptions, alerts, net worth snapshots, purging old deletions. At the first run each IST day: refresh mutual fund NAVs, **Indian stock prices** (if configured), and a **portfolio snapshot** for daily P&L. Refreshes fund NAVs and FX only every 6 hours in between. |

Docker Compose includes a **`stock-api`** sidecar (same [Indian Stock Market API](https://github.com/0xramm/Indian-Stock-Market-API) via `wrangler dev`). The app defaults to `INDIAN_STOCK_API_URL=http://stock-api:8787`. Override that env var to use an external deployment instead. Holdings with asset class **stock** or **etf** and an **NSE/BSE symbol** (e.g. `RELIANCE`, `INFY.NS`) are updated via `GET /stock/list`.
| `backup` | Nightly encrypted snapshot of the database and attachments |
| `db` | PostgreSQL 17 |

## Install on a headless Linux server (Docker)

Works like other container homelab apps: install Docker, run one script in SSH, finish account setup in a browser on your phone or laptop. You do **not** clone this repo or run `npm build`.

### 1. Packages (Debian / Ubuntu)

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-plugin age openssl curl unzip
```

Optional: `sudo usermod -aG docker "$USER"` then log in again so you can run Docker without `sudo`. Or use `sudo ./docker-up.sh`.

### 2. Run the installer

**From a GitHub Release zip** ([Releases](https://github.com/chiragsbalan/expense-ledger/releases)):

```bash
mkdir -p ~/ledger && cd ~/ledger
curl -fsSL -o ledger.zip \
  https://github.com/chiragsbalan/expense-ledger/releases/download/v1.0.1/ledger-docker-v1.0.1.zip
unzip -o ledger.zip
chmod +x docker-up.sh && ./docker-up.sh
```

**Or one command** (downloads `docker-up.sh` into `~/ledger`):

```bash
curl -fsSL https://raw.githubusercontent.com/chiragsbalan/expense-ledger/main/scripts/install.sh | bash
```

The script asks for **port** and confirms this server’s **LAN address** so phones and PCs on your network can open Ledger. It creates secrets, pulls images from [GitHub Container Registry](https://github.com/chiragsbalan/expense-ledger/pkgs/container/ledger-app), and starts the stack.

### 3. Browser (any device on your network)

Open the URL printed at the end. Complete the **setup wizard** (admin account, optional AI).

Data and secrets: **`~/ledger/.ledger-data/`** (back up **`secrets/backup.key`** and **`.env`**).

To cut a new release zip: run **Release install bundle** on GitHub Actions or push a `v*` tag.

### Maintainer: publish images

Pushes to `main` run [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml), which pushes:

| Image | Role |
| --- | --- |
| `ghcr.io/chiragsbalan/ledger-app` | Web app + API |
| `ghcr.io/chiragsbalan/ledger-backup` | Encrypted backups |
| `ghcr.io/chiragsbalan/ledger-stock-api` | Indian stock quotes sidecar |

After the first workflow run, open **GitHub → your profile → Packages**, open each package, and set visibility to **Public** so others can `pull` without signing in.

### Developers: build from source

```bash
git clone https://github.com/chiragsbalan/expense-ledger.git && cd expense-ledger
LEDGER_BUILD_LOCAL=1 ./scripts/docker-up.sh
```

## First run (manual / existing installs)

```bash
sudo apt install docker.io docker-cli docker-compose age openssl
./scripts/install.sh        # creates .env and secrets/backup.key, then starts everything
```

Open the app in a browser for the setup wizard, or run `./scripts/ledger setup` for a one-time invite link on the command line.

**Copy `secrets/backup.key` somewhere safe outside this server**, such as a password manager. Backups cannot be restored without it. Keep a copy of `.env` too.

Invite other people from the **Admin** page.

## Everyday commands

```bash
./scripts/ledger status
./scripts/ledger logs app
./scripts/ledger up                 # rebuild and restart after code changes
./scripts/ledger backup             # back up now
./scripts/ledger reset <username>   # one-time password reset link
```

## External backup

1. Open **Admin → External backup → Set up**, pick **Mac**, **Windows**, or **Linux**, download the script, and run the command shown.
2. That machine fetches the server backup every Sunday at 10:00 (local time) and keeps only the latest copy.
3. The server keeps the last 3 encrypted snapshots (`BACKUP_KEEP`). Optional; skip if you only use on-server backups.

## Restore

```bash
./scripts/restore.sh --test                          # verify the newest backup without touching live data
./scripts/restore.sh --test ~/ledger-20261231-020000.tar.age
./scripts/restore.sh ~/ledger-20261231-020000.tar.age   # replace live data (asks first, takes a safety backup)
```

On a fresh machine, run `./scripts/install.sh`, then `./scripts/restore.sh --key /path/to/backup.key FILE`. Afterwards put the original key in `secrets/backup.key` and set `AGE_RECIPIENT` in `.env` to the output of `age-keygen -y secrets/backup.key`.

## How money is counted

- Each item belongs to a group and has a default category, which can be overridden per expense.
- Categories count as spending, money set aside, or income.
- Spending from a goal is spending but is left out of budgets by default.
- Transfers, lending, borrowing and settlements are not counted.
- For EMIs, interest is spending and principal reduces the loan.
- For shared and reimbursable expenses, only your share is spending.
- Refunds reduce spending in the original item.

## Privacy

Every table holding personal data uses PostgreSQL row-level security, and requests run under a restricted database role. Admin pages show only account names and sign-in times. Whoever controls the server or the backup key can still read the raw data, and an admin can issue a password reset link (the user is notified when it is used).

The app is served over plain HTTP for use on a trusted home network. To expose it further, put it behind HTTPS (for example `tailscale serve`) and set `COOKIE_SECURE=1` in `.env`.

## AI assistant

Without configuration the assistant answers common questions locally. Each user can connect a provider under **Assistant → AI settings**. Set `AI_BASE_URL`, `AI_MODEL` and `AI_API_KEY` in `.env` for a shared default, and `AI_ALLOW_CUSTOM=1` to let non-admin users enter custom endpoints.

## API

Create keys in **Settings**, where the endpoint reference also lives.

## Development

```bash
export DATABASE_URL=postgres://postgres:dev@127.0.0.1:5432/dev DATA_DIR=/tmp/ledger BACKUP_DIR=/tmp/ledger-bk
npm install
npm run dev
npm test
```

The database user must be able to create the `ledger_app` role. To load sample data into a user for trying things out:
`npx esbuild tests/demo.ts --bundle --platform=node --outfile=dist/demo.cjs --external:pg-native && node dist/demo.cjs <username>`.
