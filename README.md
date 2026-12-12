# Siaya Fisheries Monitoring System

A React and Express dashboard for monitoring fish drying cooperatives, beach management units (BMUs), inspections, GIS locations and ODK/KoboToolbox sync status in Siaya County.

## Requirements

- Node.js 18 or later
- Node.js dependencies installed with `npm ci`
- MongoDB and external survey-platform accounts are optional for the built-in field collection form

## Setup

1. Install dependencies:
   ```bash
   npm ci
   ```
2. Create local configuration:
   ```powershell
   Copy-Item .env.example .env
   ```
3. Before first sign-in, set a unique `ADMIN_USERNAME` and a private `ADMIN_PASSWORD` of at least 12 characters in `.env`. Never share or commit this password. Add MongoDB and external survey-platform settings only if you use those integrations.
4. Start the frontend and backend together:
   ```bash
   npm run dev-full
   ```

The app is available at `http://localhost:5173`. The API runs at `http://localhost:5000`. After the first administrator signs in, create individual accounts from **User Accounts** and give each person their credentials privately.

### MongoDB Atlas on Windows

Run `.\start-atlas.ps1` from PowerShell to start the backend with the Atlas SRV connection. The script uses the database user `fredohidi_db_user`, prompts for its hidden password, uses the `fisheries` database, and does not write credentials to `.env`. Keep its terminal open while using the app. If the frontend is not already running, start it in a second terminal with `npm run dev`.

## Accounts and access

- **Administrators** can manage accounts, configure/sync external platforms, and access all operational pages.
- **Data collectors** can submit field records and view only records submitted under their own account.
- **Executives** have read-only access to the executive KPI dashboard.
- Passwords are stored as salted scrypt hashes. Use at least 12 characters; user registration is administrator-only.
- Sessions use an HTTP-only, same-site cookie and expire after eight hours. Restarting the server signs everyone out.

## Collect and Share Field Data

The **Field Data Collection** page works without an ODK/Kobo/SurveyCTO account or MongoDB. Before collection, an administrator must add the approved BMU/landing-site names and village pairings under **Settings → Shared BMU / landing-site register**. This shared register populates the BMU and inspection dropdowns on collectors' phones; an unlisted site must be added by an administrator. The collector chooses a registered site and its village, then saves the record. The app requests the device's GPS location when the collection form opens and after a saved record is cleared; the collector can tap **Capture GPS point** to retry or update it. Allow location access when prompted. GPS coordinates can also be entered manually. Browser GPS requires HTTPS or localhost and device location services. On teammates' phones, open the app using its HTTPS deployment URL; the HTTP LAN address shown below is blocked by phone browsers. The signed-in username is recorded as the enumerator. Submissions are stored on the host computer in `data/collection-records.json`; the collector sees their own records, while administrators and executives can see the team totals and dashboard.

Administrators can set a team-wide preferred collection tool in **Settings**. This preference is informational: all users keep using the same built-in form, and submissions continue to be stored by this app. Selecting an external platform does not send records to that service; platform connectors are currently used for importing/syncing external submissions.

To share the collection form with a team on the same trusted Wi-Fi/LAN:

1. Run `npm run dev-full` on the computer that will host the records and leave it running.
2. On that computer, run `ipconfig` and note its IPv4 address.
3. Teammates open `http://<host-ipv4>:5173` in their browser and submit records from the same form.
4. Use **Download CSV** for a spreadsheet backup.

Allow Node.js on **Private networks** in Windows Firewall if prompted. This development setup is intended for a trusted local network only; do not expose it directly to the public internet. For deployment beyond a trusted LAN, use HTTPS and a production-grade hosting/reverse-proxy setup. External platforms in Digital Data Sync are optional and require their own server URLs/forms and account credentials in `.env`.

## Reports and CSV imports

- **Reports & Documents** exports saved field submissions for the selected month or year. The CSV includes the submission timestamp, record type, enumerator, site/cooperative, village, GPS coordinates, and every collected form field; an empty period still produces a CSV with its headers and a zero-record count.
- Administrators can import external CSV files from **Digital Data Sync**. Choose one record type per file, review the detected column mappings, and adjust them before importing. A submission date/time and the record's required name are needed. Imports are limited to 5,000 rows and 8 MB.
- Map a source ID column to update matching records; rows without a matching ID are added. Duplicate IDs within a file or invalid rows reject the whole import, so correct the CSV and retry.
- Imported records use the same storage as other field records. Render's free service has no persistent disk, so uploaded data can disappear after a restart or redeploy; keep external backups and configure durable storage before using real collection data.

## Public launch on Render

The repository includes a Render Blueprint in `render.yaml`. It builds the frontend and serves it from the Express backend at one HTTPS URL using Render's free web-service plan.

1. Push the project to the GitHub `main` branch.
2. In the Render Dashboard, choose **New → Blueprint**, connect this GitHub repository, and deploy the Blueprint.
3. Set `ADMIN_USERNAME` and a unique `ADMIN_PASSWORD` of at least 12 characters as private environment values when prompted. Never put these credentials in Git or share them in chat.
4. After the deploy is live, open the `onrender.com` URL shown in Render. The link opens the sign-in page; users still need individual accounts created by the administrator.

This free configuration has no persistent disk. The host can sleep while idle, and accounts and field records stored on its filesystem can disappear after restarts or redeployments. Use demo data only; do not use it for real collection until durable storage is configured. External data-sync integrations also require their own credentials and, where applicable, a configured MongoDB connection. Server restarts sign out active users.

## Individual Commands

```bash
npm run dev       # Frontend only
npm run server    # Backend only
npm run build     # Production frontend build
npm run lint      # Oxlint check
npm run preview   # Preview the production frontend
```

See [ODK_SETUP.md](./ODK_SETUP.md) for form field mappings and integration details.
