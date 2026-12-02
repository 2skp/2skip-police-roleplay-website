# LSPD Internal Portal

An internal web portal for the Los Santos Police Department (LSPD), built with Node.js and static HTML. It provides officer account management, case records, internal discipline, personnel transfers, promotion forms, and per-officer document views.

## Features

- **Authentication & sessions** — cookie-based login with rate limiting and scrypt password hashing.
- **Account management** — create and edit officer accounts; ranks are validated server-side, and the `Admin` rank is reserved for admin accounts only.
- **Case records** — case archive and gang investigation forms with permission checks.
- **Internal discipline** — discipline records with PDF export.
- **Personnel transfers** — department transfers restricted by rank, with PDF export.
- **Forms** — promotion reports for officers; management forms are restricted to Lieutenant and above.
- **Officer profile** — each officer page lists related cases, forms, discipline records, and personnel transfers, filtered by visibility rules.
- **Exports** — PDF generation with `pdfkit`, Excel export with `exceljs`.
- **Optional native packaging** — tools that build device-bound Windows executables that serve the site from memory.

## Requirements

- Node.js 18 or later
- Windows (only for the optional native packaging tools)

## Getting Started

```bash
npm install
npm start
```

The server listens on `http://localhost:3000` by default. Set `PORT` (and optionally `HOST`) to change it.

On first start, the `data/` directory is created automatically and a default administrator account is seeded. Sign in and change the password immediately.

## Project Structure

```
server.js              HTTP server, routing, authentication, permissions
manage.js              CLI for listing and managing accounts
lib/                   Business logic (cases, discipline, forms, personnel, ranks, storage, PDF)
public/                Static pages (login, dashboard, cases, discipline, personnel, officer, admin)
assets/                Images used in generated PDF/Excel files
tools/                 Optional build tools (device ID, encrypted runtime, native executables)
data/                  Runtime JSON data, created on first start (not committed)
```

## Data & Permissions

All data is stored as JSON files under `data/` and is created on demand:

| File | Contents |
| --- | --- |
| `users.json` | Officer accounts |
| `cases.json` | Case records |
| `discipline.json` | Internal discipline records |
| `forms.json` | Submitted forms |
| `personnel-transfers.json` | Department transfer records |

`data/` also holds `.password-key` and `.session-secret`, which are generated locally and must never be published.

Permission highlights:

- `Admin` is an exclusive rank and cannot be assigned to regular accounts.
- Lieutenant and above can initiate transfers and submit management forms.
- Detective II and above can manage all case and gang records.
- Case and personnel documents are visible to all signed-in users; forms and discipline records are visible only to their owner or an admin.

## Native Packaging (Optional)

The scripts in `tools/` build Windows executables with Node's SEA support:

```bash
node tools/device-id.js                       # print the device identifier
node tools/build-native.js                    # build the device ID tool only
node tools/build-native.js <device-id>        # also build a server locked to that device
```

The generated server verifies the local device identifier at startup, deploys its runtime components to `.lapd-runtime/`, and serves the site from memory. Website files are not written to disk; only the `data/` directory is persisted.

## Notes

- This is a private internal project.
- Source comments are in English; the user interface is in Chinese.
