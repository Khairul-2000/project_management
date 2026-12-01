# Delivery Ops Console

A workload + delivery dashboard for tracking Fiverr/agency projects: department (stack) workload, delivery progress, project intake over time, and full add/edit/delete on your project list.

## Run it locally

You need [Node.js](https://nodejs.org) 18+ installed.

```bash
npm install
cp .env.example .env   # then fill in Google OAuth credentials (see below)
npm run dev
```

Then open the URL it prints (usually `http://localhost:8079`).

## Login (local users)

Accounts live in `data/users.json` (gitignored; created on first run).

Default **admin** (first run):
- Username: `khairul`
- Password: value of `ADMIN_BOOTSTRAP_PASSWORD` in `.env` (default `admin123`)

Also set:

```env
SESSION_SECRET=change-me-to-a-long-random-string
ADMIN_BOOTSTRAP_PASSWORD=admin123
```

- **Admin** sees all projects, Google sync, Users admin, import/export.
- **Members** only see projects an admin assigned to them (Users → Assign).
- Seeded team members start **without** a password — admin sets one in **Users** before they can sign in.

Project data lives in `public/data/projects.json` (API-gated). With Google connected, the dashboard pulls the private sheet into that file (and refreshes every 2 minutes for admins).

## Google Sheets sync (OAuth, per-file access)

The app only gets access to the **one spreadsheet you choose**. It asks Google for the narrow `drive.file` permission ("only specific files you use with this app"), not "all your spreadsheets". The sheet can stay private; your Google account only needs **Viewer** access to it.

### 1. Google Cloud setup

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or pick) a project.
2. Enable **Google Sheets API** and **Google Picker API** for that project.
3. **APIs & Services → OAuth consent screen**: configure it (External is fine). Under **Data access / Scopes** add `.../auth/drive.file` (and `userinfo.email`). Remove `spreadsheets.readonly` if it is listed. Add your Google account as a test user while the app is in Testing.
4. **Credentials → Create credentials → OAuth client ID** → Web application. Authorized redirect URI:
   ```
   http://localhost:8079/api/google/callback
   ```
   Copy the **Client ID** and **Client secret**.
5. **Credentials → Create credentials → API key** (used only by the file picker). Restrict it: *Websites* = your dashboard origin(s) (e.g. `http://localhost:8079`), *APIs* = Google Picker API.

### 2. Local `.env`

```bash
cp .env.example .env
```

Set at least:

```env
GOOGLE_CLIENT_ID=....apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=....
GOOGLE_REDIRECT_URI=http://localhost:8079/api/google/callback
GOOGLE_API_KEY=...            # the browser key from step 5
```

`GOOGLE_SHEET_ID` is no longer needed: you choose the spreadsheet in the app (below). The Picker's app id is taken from the Client ID automatically (override with `GOOGLE_PROJECT_NUMBER`).

Do not commit `.env`, `.google-tokens.json`, or `data/users.json` (gitignored).

### 3. Connect and sync

1. `npm run dev`
2. Super admin: click **Connect Google** in the sidebar and sign in. The consent screen should say the app can access *only specific files*. **Keep that box ticked.**
3. Open **Sheet settings → Choose spreadsheet** and pick your sheet in Google's window. Only that file becomes visible to the app.
4. Tick the tabs, save. Sync runs on the server every **2 minutes** (and **Sync now** anytime), writing into `public/data/projects.json`.

Upgrading from the old "all spreadsheets" permission: click **Reconnect Google** once, choose the spreadsheet, and optionally remove the old grant at myaccount.google.com → Security → Third-party access.

### Choosing the spreadsheet and tabs

Open **Sheet settings** in the sidebar (super admin edits, admins view):

- **Choose spreadsheet** opens Google's picker (or paste a link/ID of a sheet you already picked), then tick the tabs to sync. The choice is saved in `data/sheet-config.json` (gitignored-safe; `.env` values only seed the first run).
- **Auto-include new month tabs** is on by default: any tab named `<Month> <Year>` or `STA <Month> <Year>` (e.g. `Nov 2026`) syncs automatically. Tabs like `Member`, `Team`, `WIP …` are ignored unless you tick them.
- Tabs are tracked by Google's tab id, so renaming a tab does not break the link. Tabs you have not seen yet show a **NEW** badge.

### Column mapping

Header names are matched case-insensitively. **Only columns present in a tab are applied**; anything the sheet does not have keeps its value in the dashboard.

| Sheet column | Dashboard field |
|---|---|
| Initial Data / Date | `date` (else month comes from the tab name) |
| Sales Person | `salesPerson` |
| Profile Name | `profile` |
| Teams Name / Team Name | `teamName` |
| Project Name (required) | `projectName` |
| Project Price / Delivery Amount / Amount | `price` |
| Phase Name | `phase` (stack derived) |
| Order ID | `orderId` / `orderUrl` |
| Dateline | `dateline` |
| Sales Status | `salesStatus` |
| Team Lead Status | `teamLeadStatus` |
| Extend Count | `sheetExtendCount` (read-only reference) |

Dashboard status uses **Team Lead Status**: `WIP` / `Delivered` / `Cancelled`. If a tab has no Team Lead Status column, a change of Sales Status to Delivered or Cancelled is copied once; after that the dashboard value is yours and is never reset. Cancelled projects stay visible but are excluded from workload and revenue.

### What sync does and never does

- Matches rows by Order ID (or project name + date) and updates only the sheet columns above.
- Adds new sheet rows with defaults (WIP, no members). Members, supervisor, notes, subtasks, repo links etc. are set in the dashboard and never overwritten.
- **Never deletes rows.** Manually added projects are kept (`source: "manual"`). A sheet row that disappears from a tab is kept and flagged **NOT IN SHEET**; only a super admin can delete it.
- Skips blank rows and repeated header rows.
- Runs on the server every 2 minutes (`AUTO_SYNC_MS`), even with no browser open, one sync at a time. The browser only refreshes its copy.
- Saving from the browser sends the revision it loaded; if a sync changed the data meanwhile, the server answers 409 and the browser merges (your edits win, everything else comes from the server).

## Build for deployment

```bash
npm run build
npm start
```

`npm start` serves `dist/` and the same `/api/projects` + Google Sheets routes. Point `GOOGLE_REDIRECT_URI` at your deployed origin’s `/api/google/callback` if you host this server somewhere other than localhost.

Static-only hosts (Netlify Drop, GitHub Pages without a Node server) cannot run the OAuth/sync APIs — use `npm start` or keep syncing locally and deploying updated `projects.json`.

## What's inside

- `src/App.jsx` — dashboard: KPIs, department gauges, Fiverr-profile summary, charts, filters, project table.
- `server/googleSheets.js` — OAuth + Sheets fetch/merge into `projects.json`.
- `server/sheetsApiMiddleware.js` — `/api/google/*` and `/api/sheets/sync`.
- Data model, per project:
  - `date`, `salesPerson`, `profile`, `projectName`, `price`, `phase`, `stack`, `dateline`, `salesStatus`, `teamLeadStatus`, …
- "Department" = tech stack, auto-derived from Phase Name.
- "Late" = Dateline containing "Order Late"; delivered/cancelled come from Team Lead Status.

## Customizing

- **Add a Fiverr profile**: `PROFILES` and `PROFILE_SHORT` in `src/lib/constants.js`.
- **Add a department/stack**: `STACKS`, `STACK_COLOR`, and `deriveStack()` in `src/lib/utils.js`.
- **Colors/fonts**: `COLORS` and `FONTS` in `src/lib/constants.js`.

## Tech stack

React + Vite, [recharts](https://recharts.org), [lucide-react](https://lucide.dev), Node APIs for JSON DB + Google Sheets (`googleapis`).
