# KoboToolbox and Field Collection Setup

## Two different links

- **Team dashboard/app:** share the host computer's LAN URL, for example `http://192.168.0.101:5173`. Teammates must be on the same trusted Wi-Fi/LAN.
- **Kobo form:** share the deployed form's Enketo web-form link or QR code from KoboToolbox, or have enumerators open the form in KoboCollect. The app URL is not the Kobo form URL.

The current development server is for a local demonstration and trusted LAN use. Do not expose it directly to the public internet. The LAN IP can change; run `ipconfig` on the host computer to confirm it. Allow Node.js through Windows Firewall on Private networks if prompted.

## Prepare Kobo forms

Create and deploy a Kobo project for each record type you want to sync. Use these **question names** (not just display labels) so the app can map submissions:

| Form | Supported question names |
| --- | --- |
| BMU | `bmu_name` or `name`; `latitude` and `longitude` or `gps_location`; `total_members`; `women_members`; `youth_members`; `monthly_production`; `last_inspection_date`; `risk_assessment` |
| Inspection | `site_name` or `site`; `inspection_date` or `date`; `inspector_name`; `inspection_status` or `status`; `findings` |
| Cooperative | `cooperative_name` or `name`; `total_members`; `women_members`; `youth_members`; `monthly_production`; `status` |

Deploy the form and submit at least one test record. Find each project's **asset UID** in its project URL after `/forms/`. It is not the form title.

## Configure the Kobo API connection

The connector uses KoboToolbox's API key in an `Authorization: Token ...` header. Do not send the key to enumerators or paste it into chat.

1. In KoboToolbox, open **Account Settings > Security** and copy the API key. Use a Kobo account that has access only to the project(s) needed for this integration.
2. Select the API base URL for the account's server:
   - Global: `https://kf.kobotoolbox.org/api/v2`
   - EU: `https://eu.kobotoolbox.org/api/v2`
   - Private server: use that server's `/api/v2` URL.
3. Configure `KOBO_API_TOKEN`, `KOBO_BASE_URL`, and one or more asset UIDs:
   - `KOBO_BMU_FORM_ID`
   - `KOBO_INSPECTION_FORM_ID`
   - `KOBO_COOPERATIVE_FORM_ID`
4. Restart the backend. In **Digital Data Sync**, select **KoboToolbox**, click **Test Selected Platform**, then **Start Full Sync**. The connector retrieves paginated submissions for each configured form.

Configuration can be placed in the project's ignored `.env` file. This workspace is inside a OneDrive folder, though: `.gitignore` prevents Git commits but does **not** prevent OneDrive from syncing `.env`. If that is a concern, set the token as a process-only environment variable in PowerShell before starting the app:

```powershell
$secureToken = Read-Host "Kobo API token" -AsSecureString
$tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
$env:KOBO_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
$env:KOBO_BASE_URL = "https://kf.kobotoolbox.org/api/v2"
$env:KOBO_BMU_FORM_ID = "YOUR_BMU_ASSET_UID"
$env:KOBO_INSPECTION_FORM_ID = "YOUR_INSPECTION_ASSET_UID"
$env:KOBO_COOPERATIVE_FORM_ID = "YOUR_COOPERATIVE_ASSET_UID"
npm run dev-full
```

Remove any form-ID assignment for a form you are not syncing. These PowerShell variables apply only to that terminal session; keep it open while the app runs. Do not prefix the token with `VITE_`.

The previous single-form setting `KOBO_FORM_ID` is still accepted as a BMU form. An optional `KOBO_DATA_URL` can be used instead when no asset IDs are set; it must point to a data endpoint on the configured Kobo server.

## Persistence

Kobo remains the source of field submissions. A sync imports records into the app's BMU, inspection, and cooperative views. For persistent imported records across server restarts, configure `MONGODB_URI`; without MongoDB, synced external records use the server's in-memory fallback and are lost when it restarts. The built-in team collection form separately saves to `data/collection-records.json`.

## Demonstration for Siaya Fisheries

Use an approved demo Kobo project or clearly marked test submissions; do not present invented sample indicators as county results.

1. Show an enumerator submitting a BMU or inspection record from KoboCollect/Enketo.
2. Show the administrator testing and syncing Kobo from **Digital Data Sync**.
3. Open the dashboard and explain BMUs reporting, participation, production, inspections needing attention, and risk indicators. These metrics reflect data actually submitted or synced; an empty dashboard means no records have been imported yet.
4. Show the collector, executive, and administrator roles, then discuss the LAN sharing and the production security requirements.

For a pilot, agree on the source forms, data owner, access roles, connectivity and backup plan first. Measure form completeness, GPS coverage, time from submission to dashboard, inspection follow-up closure, and time to prepare a monthly report. These measures help the department evaluate whether the system improves its workflow; the app supports programming decisions but does not replace departmental review or approval.

## Troubleshooting

- **Not configured:** confirm the server URL, API token, and at least one project asset UID are set in the environment used by the backend, then restart it.
- **401 Unauthorized:** check that the token is current and the header/API key is valid.
- **403 Forbidden:** the Kobo account owning the API key may not have permission to view project submissions.
- **404 Not Found:** confirm the account's Global/EU/private server and the asset UID.
- **Test succeeds but imports zero:** confirm the form is deployed, contains submissions, and uses the supported question names above.
- **Synced rows disappear after restart:** configure MongoDB for persistent external sync data.

Official references:

- [KoboToolbox API setup](https://support.kobotoolbox.org/api.html)
- [KoboToolbox data endpoint](https://support.kobotoolbox.org/data_endpoint.html)
- [KoboToolbox synchronous exports](https://support.kobotoolbox.org/synchronous_exports.html)
