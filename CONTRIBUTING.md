# Contributing

Thanks for taking an interest in AutoParts Manager.

## Before making changes

1. Fork the repository and create a focused branch from `main`.
2. Install Node.js 20+ (Node.js 22 is used in CI) and PostgreSQL 14+.
3. Install dependencies with `npm ci`.
4. Create a local `.env` using `.env.example`; never commit real credentials.
5. Create a dedicated development database and configure `DATABASE_URL`.

## Development

Run the API and frontend in separate terminals:

```bash
npm run dev:server
npm run dev:client
```

The Vite development server runs the frontend and proxies API requests to the backend.

## Tests and build

The test suite uses a real PostgreSQL database named `autoparts_test`. Configure `TEST_DATABASE_URL` to point to a disposable test database; test setup drops and recreates it.

```bash
npm test
npm run build
```

Never point `TEST_DATABASE_URL` at a database containing data you need.

## Pull request checklist

- [ ] Keep changes focused and explain the reason for the change.
- [ ] Add or update tests for changed behaviour.
- [ ] Run `npm test` and `npm run build`.
- [ ] Update the README or user guide if setup or user-facing behaviour changes.
- [ ] Do not include secrets, personal data, database dumps, or generated dependencies.
- [ ] Describe any migration or deployment considerations.

For financial, stock, invoice-numbering, payment, or GST changes, include tests for failure and concurrent-request cases where applicable.
