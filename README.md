# AutoParts Manager

![CI](https://github.com/UditRV/Autoparts-manager/actions/workflows/test.yml/badge.svg)
![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14%2B-4169E1?logo=postgresql&logoColor=white)
![Languages](https://img.shields.io/badge/Interface-English%20%7C%20Marathi-blue)

A self-hosted inventory, GST billing and accounts application built for automotive spare-parts shops. The interface supports **English and Marathi**.

**Stack:** React + Vite · Node.js + Express · PostgreSQL

## Project guide

- [Features](#what-it-does)
- [Architecture](#tech-and-layout)
- [Requirements](#requirements)
- [Local development](#local-development)
- [Tests](#tests)
- [Production deployment](#production-install)
- [First-time shop setup](#first-time-setup-in-the-app-as-owner)
- [Backups and restore](#backups-and-restore--please-set-this-up-on-day-one)
- [Roles and permissions](#roles)
- [GST and invoice rules](#bills-numbering-and-gst--things-worth-knowing)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations-honest-list)

> **Deployment note:** This repository contains the application source and deployment examples. It is not a hosted public demo. Configure your own database, environment variables, HTTPS and owner account before using it with real shop data.


## What it does

| Area | Features |
|---|---|
| **Inventory** | Products with code, brand, part no., vehicle compatibility, HSN, GST rate, purchase/selling price, unit, rack, barcode. Categories (English + Marathi names). Low-stock / out-of-stock alerts and reorder list. Stock adjustments with a full per-product **stock ledger**. CSV **import / export**. Archive instead of delete. Server-side search, sort, pagination. |
| **Sales & billing** | GST tax invoices and non-GST bills of supply. CGST/SGST (same state) or IGST (other state). Per-line discount, optional "price includes GST", automatic round-off. Walk-in or saved customers, cash/UPI/card/bank/cheque, part payment and credit sales. Barcode-scan billing. Gap-free numbering per financial year. **PDF invoices in English or Marathi**. |
| **Purchases** | Suppliers, purchase entry with supplier invoice no. (duplicates blocked), GST, stock update, optional purchase-price update, supplier payments. |
| **Returns** | Partial or full **customer returns (credit notes)** and **supplier returns (debit notes)**, restock or not, refunds, credit tracking. Credit-note PDF. |
| **Accounts** | Customer and supplier outstanding balances, opening balances, statements, lump-sum payments applied oldest-bill-first, payment history. |
| **Reports** | Sales, purchases (by day/month), GST summary (output vs input tax, HSN summary), stock valuation, outstanding. CSV export. Dashboard. |
| **People & safety** | Owner / Manager / Billing / Stock roles. Employee invitation links. Password login with lock-out. Append-only **audit log**. One-click **backup / restore**. |
| **Settings** | Shop details (English + Marathi), GSTIN, state, bill prefix, bank details, terms. |

## Tech and layout

```
shared/   money/GST calculation, permissions, GSTIN check, amount-in-words  (used by BOTH server and browser)
server/   Express API, PostgreSQL migrations, PDF generation, tests
client/   React + Vite app, English/Marathi dictionary, tests
deploy/   nginx and systemd examples          scripts/   backup, restore, smoke-test helpers
```

The bill preview you see on screen and the invoice saved by the server use **the same calculation code**, so they cannot disagree.

## Requirements

Node.js 20+ (22 recommended), PostgreSQL 14+ (16 tested), and for production a Linux server (or Docker) with a domain name if you want HTTPS.

## Local development

```bash
npm install
cp .env.example .env            # then edit: NODE_ENV=development, COOKIE_SECURE=false, APP_URL=http://localhost:5173
# create the database (once)
sudo -u postgres psql -c "CREATE USER autoparts WITH PASSWORD 'choose-a-password' CREATEDB;" -c "CREATE DATABASE autoparts OWNER autoparts;"
# .env:  DATABASE_URL=postgres://autoparts:choose-a-password@127.0.0.1:5432/autoparts   (the app refuses to start without it)
npm run seed:demo               # applies migrations, adds categories + 4 sample products
npm run create-owner            # asks for your email, name and password
npm run dev:server              # API on http://localhost:4000
npm run dev:client              # app on http://localhost:5173  (proxies /api to :4000)
```

## Tests

```bash
npm test          # shared (20) + server (94) + client (28)
```
Server and client tests use a **real PostgreSQL** database named `autoparts_test`, dropped and recreated on every run. Point them at your server with `TEST_DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1:5432/autoparts_test` (that user needs the `CREATEDB` permission). Never point it at a database you care about. The client end-to-end tests render the real React app against the real API.

## Production install

### Option A — Docker (simplest)

```bash
cp .env.example .env            # set POSTGRES_PASSWORD and APP_URL; keep COOKIE_SECURE=true if you will use HTTPS
docker compose up -d --build
docker compose exec app node server/src/scripts/create-owner.js
```
The app listens on `127.0.0.1:4000` only. Put **nginx or Caddy with HTTPS** in front (see `deploy/nginx.conf`).
> The Docker files were written carefully but **could not be run** in the environment where this project was built (no Docker available). Treat the first `docker compose up` as a test and check `docker compose logs app`.

### Option B — Ubuntu/Debian server with systemd + nginx

```bash
# 1. Software
sudo apt update && sudo apt install -y postgresql nginx git
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs

# 2. Database (use your own strong password)
sudo -u postgres psql -c "CREATE USER autoparts WITH PASSWORD 'CHANGE_ME';" -c "CREATE DATABASE autoparts OWNER autoparts;"

# 3. App
sudo useradd --system --create-home --shell /usr/sbin/nologin autoparts
sudo mkdir -p /opt/autoparts-manager /etc/autoparts /var/lib/autoparts/backups
sudo chown -R autoparts:autoparts /opt/autoparts-manager /var/lib/autoparts
# copy this project into /opt/autoparts-manager, then as the autoparts user:
sudo -u autoparts bash -c 'cd /opt/autoparts-manager && npm ci && npm run build'

# 4. Configuration (never inside the project folder / git)
sudo cp /opt/autoparts-manager/.env.example /etc/autoparts/env && sudo chmod 600 /etc/autoparts/env
sudo nano /etc/autoparts/env    # DATABASE_URL, APP_URL=https://your-domain, BACKUP_DIR=/var/lib/autoparts/backups

# 5. Create the owner account, then start
sudo -u autoparts bash -c 'set -a; . /etc/autoparts/env; set +a; cd /opt/autoparts-manager && npm run create-owner'
sudo cp deploy/autoparts.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now autoparts

# 6. HTTPS
sudo cp deploy/nginx.conf /etc/nginx/sites-available/autoparts && sudo ln -s /etc/nginx/sites-available/autoparts /etc/nginx/sites-enabled/
sudo nano /etc/nginx/sites-available/autoparts   # set your domain
sudo nginx -t && sudo systemctl reload nginx && sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d your-domain

# 7. Check it
node scripts/smoke.mjs https://your-domain you@example.com 'your-owner-password'
```

**HTTP inside the shop only?** Set `COOKIE_SECURE=false` and `TRUST_PROXY=false`, otherwise browsers refuse the login cookie on plain `http://`. HTTPS is strongly recommended if the app is reachable from the internet.

### First-time setup (in the app, as Owner)
1. **Settings** — shop name (and Marathi name), address, **GSTIN**, state, bill prefix (1–3 letters), bank details, terms. *Without a GSTIN only "Bill of Supply" (no GST) bills can be issued.*
2. **Products** — add manually, or **Import CSV** (columns are listed in the import dialog; **Export CSV** gives you a template). Opening stock is recorded in the ledger.
3. **Customers / Suppliers** — add, including any opening balance owed from before.
4. **Team** — invite staff; send them the one-time link. Share a reset link if someone forgets a password.

## Backups and restore — please set this up on day one

| Method | Use it for | How |
|---|---|---|
| **In-app backup** (Settings → Backup & restore) | Quick copies, moving to a new server | *Download backup* gives one JSON file with all data (includes hashed passwords — keep private). *Restore* replaces everything; a safety copy of the current data is saved on the server first, and everyone is signed out. |
| **Database dump** (`scripts/backup-db.sh`) | Daily automatic backups | `crontab -e` → `30 2 * * * /opt/autoparts-manager/scripts/backup-db.sh >> /var/log/autoparts-backup.log 2>&1`. Keeps 30 days (`KEEP_DAYS`). **Copy the files off the server** (another disk / cloud drive). |
| **Restore a dump** | Disaster recovery | Stop the app, run `scripts/restore-db.sh <file.dump>` (asks you to type RESTORE), start the app. |

A backup that has never been test-restored is a hope, not a backup — try a restore on a spare machine once.

## Upgrading
Stop the app, take a database dump, replace the files, `npm ci && npm run build`, start. Pending database migrations run automatically on start (`AUTO_MIGRATE=true`). Migrations are numbered and checksummed; an edited, already-applied migration is refused.

## Roles

| | Owner | Manager | Billing | Stock |
|---|:-:|:-:|:-:|:-:|
| Dashboard | ✔ | ✔ | sales only | stock/purchases only |
| New sale, sales list, customers, customer payments, sales returns | ✔ | ✔ | ✔ | – |
| Products (view) | ✔ | ✔ | ✔ (no purchase prices) | ✔ |
| Products (edit), stock adjustments, categories | ✔ | ✔ | – | ✔ |
| Suppliers, purchases, supplier payments, purchase returns | ✔ | ✔ | – | ✔ |
| Reports | all | all | sales + outstanding customers | purchases, stock, outstanding suppliers |
| Audit log | ✔ | ✔ | – | – |
| Team, Settings, Backup/restore | ✔ | – | – | – |

There is exactly one Owner (created by the command line). Managers/staff are invited by the Owner.

## Bills, numbering and GST — things worth knowing

* **Numbers** look like `AP/26-27/00001` (prefix / financial year / serial) and **restart every 1 April**. Separate series: tax invoice `AP/…`, bill of supply `APB/…`, purchase `APP/…`, credit note `APC/…`, debit note `APD/…`. Numbers are allocated inside the same database transaction as the bill, so a failed bill never burns a number. Maximum length is 16 characters (GST requirement) as long as the prefix is ≤ 3 characters.
* **GST rates** offered are the current slabs **0 / 5 / 18 / 40 %** (12 % and 28 % were abolished on 22 Sep 2025; most auto parts are now 18 %). Older rates remain accepted so old data and returns still work. **Check your products' rates and HSN codes with your accountant** — the app uses the rate stored on the product.
* The rate on a bill always comes from the product (it cannot be typed over on the billing screen); the *price* can be changed per line.
* **Credit sales need a customer** (so the dues can be tracked and collected).
* Bills cannot be edited or deleted; correct a mistake with a **return (credit note)** and a new bill. This is also what GST expects.
* The GST summary report is a working aid, **not a GST return**. Credit/debit notes are deducted in the month they are issued. This app does **not** generate e-invoice (IRN/QR) or e-way bills; if your turnover requires e-invoicing you will need your accounting/GST portal for that.
* Money is calculated in whole paise (no floating-point drift); quantities allow 3 decimals (e.g. 2.5 litres).

## Marathi

Switch between **EN | मराठी** at the top of every screen (and on the login page); the choice is remembered and saved to the user's account. All screens, messages, validation errors, reports and the **PDF invoices / credit notes** (labels, state names, amount in words) are available in Marathi. Names you type (products, customers, shop name) are shown exactly as typed — you can type in Marathi or English. Enter the shop's Marathi name and address in Settings for Marathi invoices.
The Marathi wording and number-words were written by the developer (an AI) and **should be read through by a Marathi speaker** before you rely on them on customer-facing invoices; wrong words can be fixed in one file: `client/src/i18n/dict.js` (UI) and `shared/src/words.js` (number words).

## Security notes

Passwords are hashed with **argon2id**; accounts lock for 15 minutes after 5 wrong attempts; sessions are random tokens stored hashed in the database in `HttpOnly`, `SameSite=Lax` cookies with **CSRF tokens** on every change; all input is validated on the server; user-supplied values are always passed to the database as query parameters (never pasted into SQL text); money-changing requests carry **idempotency keys** (a double-click or network retry cannot double-post); stock can never go negative (database constraint plus row locking); the audit log cannot be edited or deleted (database trigger). Database passwords and secrets live only in the server's environment file, never in the browser code. Keep the server patched, use HTTPS, and protect the backup files.

## Troubleshooting

* *Cannot sign in on plain http* — set `COOKIE_SECURE=false` (see above).
* *"Not enough stock"* — the billing screen shows the stock on hand; use **Adjust stock** (with a reason) after a stock count.
* *Invitation link says expired* — links last 72 hours and work once; create a new one.
* *`pg_trgm` extension error on migrate* — the database user must own the database (PostgreSQL 13+ allows this without superuser).
* *`npm install` warns "install-scripts … argon2, esbuild" (newer npm on Windows)* — it is only a notice. `argon2` ships a ready-made Windows file, so it normally works. If `npm run create-owner` then fails mentioning `argon2`, run `npm install-scripts approve argon2 esbuild` and `npm rebuild`, then retry.
* *`npm audit` shows vulnerabilities* — the real app's dependencies are clean (`npm audit --omit=dev` reports 0). The remaining advisories are in developer-only tools (the test runner and build tool, `vitest`/`vite`) and do not affect the deployed shop app. **Do not run `npm audit fix --force`**: it jumps major versions and can break the build. Update those tools deliberately, with the test suite as your safety net.
* Logs are JSON lines on stdout (`journalctl -u autoparts -f` or `docker compose logs -f app`). Passwords, cookies and tokens are redacted.

## Known limitations (honest list)

* **Not verified in a real browser.** The interface is tested by rendering it in a simulated browser against the real server, and PDFs were inspected visually, but the responsive layouts (phone/tablet) and visual polish could not be checked on real devices. Please click through every screen on a phone and a PC before go-live.
* Docker files untested (see above). Not load-tested; tried with a few hundred products, not tens of thousands.
* No e-invoicing / e-way bill, no SMS/WhatsApp/email sending (invitations are copy-paste links), no multi-shop/multi-branch, no barcode *label printing*, no thermal-printer (80 mm) layout — invoices are A4 PDFs.
* Product-level tracking is by quantity only (no batch/serial/expiry).
