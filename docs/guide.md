# User guide

## How money is counted

- Each item belongs to a group and has a default category (override per expense).
- Categories count as spending, money set aside, or income.
- Spending from a goal counts as spending but is left out of budgets by default.
- Transfers, lending, borrowing, and settlements are not counted as spending.
- For EMIs, interest is spending; principal reduces the loan.
- For shared and reimbursable expenses, only your share is spending.
- Refunds reduce spending in the original item.

## Privacy

Personal data uses PostgreSQL row-level security. Admin pages show account names and sign-in times only. Anyone with the server or **backup.key** can read raw data. Admins can issue password reset links (the user is notified when used).

Default install uses HTTP on a trusted home network. For wider exposure, use HTTPS (e.g. Tailscale serve) and set `COOKIE_SECURE=1` in `.env`.

## AI assistant

Without configuration, the assistant answers common questions locally. Each user can connect a provider under **Assistant → AI settings**. For a shared default, set `AI_BASE_URL`, `AI_MODEL`, and `AI_API_KEY` in `.env`, and `AI_ALLOW_CUSTOM=1` to let non-admins use custom endpoints.

## API

Create keys under **Settings**. Endpoint reference is on the same page.