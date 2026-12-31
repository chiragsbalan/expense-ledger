# Developing and releases

## Build from source (Docker)

```bash
git clone https://github.com/chiragsbalan/expense-ledger.git && cd expense-ledger
LEDGER_BUILD_LOCAL=1 ./scripts/docker-up.sh
```

## Local dev (no Docker)

```bash
export DATABASE_URL=postgres://postgres:dev@127.0.0.1:5432/dev DATA_DIR=/tmp/ledger BACKUP_DIR=/tmp/ledger-bk
npm install
npm run dev
npm test
```

The database user must be able to create the `ledger_app` role.

Sample data for a user:

```bash
npx esbuild tests/demo.ts --bundle --platform=node --outfile=dist/demo.cjs --external:pg-native && node dist/demo.cjs <username>
```

## Publish container images

Pushes to `main` run [`.github/workflows/docker-publish.yml`](../.github/workflows/docker-publish.yml):

| Image | Role |
| --- | --- |
| `ghcr.io/chiragsbalan/ledger-app` | Web app + API |
| `ghcr.io/chiragsbalan/ledger-backup` | Encrypted backups |
| `ghcr.io/chiragsbalan/ledger-stock-api` | Stock quotes sidecar |

After the first run, set each GHCR package to **Public** so `docker pull` works without login.

## Release install zip

Run **Release install bundle** on GitHub Actions (or push a `v*` tag). That attaches `ledger-docker-vX.Y.Z.zip` (compose, `docker-up.sh`, `INSTALL.txt`) to GitHub Releases. Images are pulled on first `docker-up.sh`, not embedded in the zip.