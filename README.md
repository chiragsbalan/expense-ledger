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

## Install from a GitHub Release (recommended for most people)

On the repo **[Releases](https://github.com/chiragsbalan/expense-ledger/releases)** page, download the latest **`ledger-docker-vX.Y.Z.zip`**. It is a full stack, not a single Dockerfile:

- `docker-compose.yml`: which containers to run  
- `docker-up.sh`: creates passwords and starts Docker  
- `INSTALL.txt`: short steps  

```bash
unzip ledger-docker-v1.0.0.zip -d ledger && cd ledger
chmod +x docker-up.sh && ./docker-up.sh
```

Open the printed URL and finish the **setup wizard**. Docker will **download the app images** on first start (built from this repo and published to GitHub Container Registry).

To cut a new release: tag `v1.0.0` and push, or run the **Release install bundle** workflow manually on GitHub Actions.

---

## Install from published images (curl, no zip)

**Source code** lives on GitHub. **Ready-to-run images** are built from that repo and published to [GitHub Container Registry](https://docs.github.com/packages/working-with-a-github-packages-registry/working-with-the-container-registry) (`ghcr.io`) when `main` is updated, like pulling `postgres` or `nextcloud` from Docker Hub.

You do **not** need to clone the repo or run `npm build`. Docker downloads the images; a small install script creates local passwords and starts the stack.

```bash
sudo apt install docker.io docker-compose-plugin age openssl curl
mkdir ledger && cd ledger
curl -fsSL https://raw.githubusercontent.com/chiragsbalan/expense-ledger/main/scripts/docker-up.sh -o docker-up.sh
chmod +x docker-up.sh
./docker-up.sh
```

Open the URL printed (default **http://localhost:8080**). The **setup wizard** in the browser creates your admin account, runs sanity checks, and optional AI settings.

Data lives in **`ledger/.ledger-data/`**. Back up **`secrets/backup.key`** and **`.env`** outside the server.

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
