# What changed compared with the Hatchable test version — and why

Everything below is a deliberate difference. Anything not listed was kept (same screens, same concepts, same navy/gold identity).

## Platform
| Before | Now |
|---|---|
| `import { db } from "hatchable"`, `auth` | Express + PostgreSQL (`pg`), own session auth. No Hatchable dependency anywhere. |
| Serverless-style files | One Express app, static React build served by it. |
| Passwordless e-mail one-time code | **Email + password** (argon2id), lock-out, session cookies, CSRF. |
| *First person to sign in becomes owner* | **Owner is created from the command line** (`npm run create-owner`). The old way let anyone who reached the URL first take over the shop. |
| Role in a table, partial checks | Role permissions enforced on **every** API route and mirrored in the UI. |
| Invitations by e-mail service | Owner gets a **one-time link** (72 h) to send by WhatsApp/SMS. |

## Business-logic changes (each fixes a defect found in the original code)
1. **Bills are one database transaction.** The original inserted the header first and deleted it if something failed later; stock and numbers could be left inconsistent. Now all-or-nothing.
2. **Invoice numbers**: the original used *one counter for everything* (sales, purchases, returns), leaving gaps in the sales series, and incremented it outside the bill's transaction. Now each series (tax invoice, bill of supply, purchase, credit note, debit note) is consecutive, restarts each financial year, and is allocated inside the bill's transaction.
3. **Payments**: the original read the amount received, added in the browser/JS and wrote an absolute value, so two clicks or two users could double-count or overwrite. Now each payment is an atomic, idempotent, row-locked operation that can never exceed what is due.
4. **Credit / refund maths**: the original showed "credit due to customer" = value of goods returned, even when the customer had never paid (returning ₹500 of an unpaid ₹1000 bill showed ₹500 owed *to* the customer). Now balance = bill − returns − received + refunded; it correctly reduces what the customer owes.
5. **Products beyond the first 300** could not be found or sold (hard list limit). Now real server-side search with pagination — verified with 350+ products.
6. **GST rate** on a sale is taken from the product, not from whatever the browser sends (prevents wrong or tampered tax). The price can still be changed per line.
7. **Credit sales require a customer record** (the original allowed unpaid bills for a free-text name that could never be chased).
8. **Customers are linked to sales** (`customer_id` was never populated), which makes customer balances, statements and on-account payments possible. Supplier/customer **opening balances** are now included in outstanding.
9. **Purchases need a supplier record** (original auto-created suppliers from typed names, creating duplicates). Duplicate supplier invoice numbers are rejected.
10. **GST slabs updated** to the current 0/5/18/40 %. (The original list had 12 % and 28 %, abolished 22 Sep 2025.)
11. **"Today" and bill dates** follow the shop timezone (IST), not the server clock.
12. **Migration order bug**: the original `0001_financial_inventory_guards.sql` sorted before `001_initial.sql` but depended on it, failing on a fresh install. Migrations are now numbered and applied in numeric order with checksums.
13. **Returns** keep GST split per line, handle the invoice round-off exactly on the final return, and can restock or not.
14. **Backup** was a capped (5 000 rows/table) JSON export with **no restore**. Now: complete export, validated atomic restore with an automatic safety copy, plus `pg_dump` scripts.
15. **Audit log**: some actions (product edits, settings, team) were not recorded and there was no screen. Now every change is recorded with before/after values, can be viewed and filtered, and cannot be edited or deleted (database trigger).
16. **PDF**: the original used the browser print dialog. Now server-generated A4 PDFs (English/Marathi), with HSN-wise tax summary and amount in words; credit-note PDFs too.
17. **Products are archived, never deleted**, so old bills and the stock ledger always stay intact. Opening stock (promised by the old UI but never implemented) is now a real ledger entry.

## New in this version
Marathi everywhere · barcode scanning · CSV import/export · tax-inclusive pricing · round-off · customer & supplier statements and lump-sum payments · GST/HSN report · stock valuation · reorder list · audit viewer · backup/restore · idempotent payments · responsive layout.

## Data
The Hatchable app was a test, so **no data is migrated**. There is no importer for its old backup format.
