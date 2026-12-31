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

## Quick start (Docker, recommended)

```bash
sudo apt install docker.io docker-compose-plugin age openssl
git clone https://github.com/chiragsbalan/expense-ledger.git && cd expense-ledger
chmod +x scripts/docker-up.sh
./scripts/docker-up.sh
```

Open the URL printed in the terminal (default **http://localhost:8080**). The **setup wizard** checks database and backup services, creates your **admin account**, and optionally configures the **AI assistant**—no shell commands.

Data and generated secrets live in **`.ledger-data/`** (override with `LEDGER_DATA_DIR`). **Copy `.ledger-data/secrets/backup.key` and `.ledger-data/.env` somewhere safe**; backups cannot be restored without the key.

## First run (manual / existing installs)

```bash
sudo apt install docker.io docker-cli docker-compose age openssl
./scripts/install.sh        # creates .env and secrets/backup.key, then starts everything
```

Open the app in a browser for the setup wizard, or run `./scripts/ledger setup` for a one-time invite link on the command line.

**Copy `secrets/backup.key` somewhere safe outside this server and your Mac**, such as a password manager. Backups cannot be restored without it. Keep a copy of `.env` too.

Invite other people from the **Admin** page.

## Everyday commands

```bash
./scripts/ledger status
./scripts/ledger logs app
./scripts/ledger up                 # rebuild and restart after code changes
./scripts/ledger backup             # back up now
./scripts/ledger reset <username>   # one-time password reset link
```

## Backups to a Mac

1. Open **Admin → Mac collector → Set up**, download the script and run the command shown on your Mac.
2. The Mac fetches the newest server backup every Sunday at 10:00 (local time) into `~/LedgerBackups` and keeps only that one file.
3. The server keeps the last 3 encrypted snapshots (`BACKUP_KEEP`).
4. The Admin page warns when nothing has been collected for 3 days.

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
