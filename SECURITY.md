# Security Policy

## Supported versions

Security fixes are applied to the latest version on the `main` branch. Older snapshots may not receive fixes.

## Reporting a vulnerability

Please do not publish credentials, customer records, database dumps, session cookies, or an exploitable vulnerability in a public issue.

Use GitHub's **Private vulnerability reporting** feature for this repository if it is enabled. If it is unavailable, contact the repository owner through their GitHub profile and include:
- A short description and potential impact.
- The affected version, commit, or file.
- Reproduction steps or a proof of concept that does not expose real data.
- Any suggested mitigation.

Please allow reasonable time for investigation and a fix before publicly disclosing the issue.

## Deployment reminders

- Keep `.env` and production secrets out of Git.
- Use HTTPS for internet-accessible deployments.
- Use a dedicated PostgreSQL account and strong unique passwords.
- Restrict access to backups; they contain sensitive business and account data.
- Keep Node.js, PostgreSQL, the operating system, and dependencies updated.
