# WAVCFExporter

A Windows desktop app for exporting WhatsApp contact photos, combining VCF address books, and reviewing duplicate contacts locally. Exchange vCard (`.vcf`) files with iCloud/iOS, Google Contacts, and VCF-capable Windows apps. It does not sign in to these contact services or modify your live address books.

## Application tabs

- **WhatsApp Export:** link WhatsApp and export contacts with available photos.
- **Merge VCF Files:** choose either multi-file combining with duplicate review, or the existing iCloud/WhatsApp photo workflow.
- **Settings:** set the country for local phone numbers and rows per review page, read platform import/export guidance, and inspect matching and photo-selection safeguards. The country applies on the next file load. Preferences are retained while the app is open.

Switching tabs preserves connection status, loaded files, review choices, and settings. Use Left/Right arrow keys, Home, or End while focused on a tab to navigate with the keyboard.

## Combine up to five VCF files

1. Export vCard files from your source address books and keep them as backups. Google CSV, Outlook CSV/PST, and legacy vCard 2.1 files are not supported.
2. Set the country in **Settings** if you have local phone numbers.
3. In **Merge VCF Files**, choose **Combine VCF files & review duplicates** and select one to five VCF files together (up to 64 MiB total). A single file is allowed for reviewing duplicates within one address book.
4. Unique records are retained automatically. The table shows potential duplicate groups that share normalized phone numbers, case-insensitive email addresses, or exact UIDs. Matching includes connected groups: A sharing a phone with B and B sharing an email with C puts all three in one review group. Names alone are never matched.
5. Groups default to **Keep separate**. Use **Compare records** to inspect member names, source files, photos, and field previews. Long field previews are truncated, not the saved data. Shared family numbers or emails may group different people; keep those separate.
6. To approve a group, choose **Merge this group** and select the **Primary record**. Its name, photo, UID, and other populated single-value fields win conflicts. Missing non-name fields are filled from other members, and distinct repeatable fields are combined. This includes numbers, emails, addresses, notes, and custom fields, with contact property groups renamed to avoid label collisions. Other records in that approved group are removed from the output only.
7. Save a new VCF. All non-merged records retain their original fields and vCard versions. Every input is protected against overwrite.

Missing or blank formatted names (`FN`) no longer block a whole file. The importer adds a display name from structured name parts (`N`), organization, email, or telephone, in that order. If none are available, it uses an explicit `Unnamed contact` label. The review shows counts of name repairs and unnamed labels in both workflows. Existing nonempty names and other fields are preserved; generated labels are never used as duplicate-matching keys. Only the new output contains these repairs; original files remain untouched. Malformed structures, unsupported versions, and quoted-printable encodings still produce errors.

Different vCard versions can coexist in the output, but a duplicate group containing both 3.0 and 4.0 cannot have its fields merged. It remains separate; re-export its sources in the same version if you want to merge the group. The app does not guess at cross-version conversion of arbitrary contact fields.

Groups with linked field metadata (`PID`, `ALTID`, or `CLIENTPIDMAP`) also remain separate, with a row warning. Their fields are preserved rather than risking broken field relationships during a merge.

### Compact review for large address books

Both workflows use a compact table with photo thumbnails where relevant, a sticky heading, search, filters, and pagination (10, 25, 50, or 100 rows per page). Click a thumbnail to enlarge it; close the preview with Close or Escape. Only duplicate candidates or photo decisions are shown, not every automatically retained contact. Choices are stored independently of the visible table and survive filtering, pagination, workflow changes, and tab switches.

Bulk actions apply to **all matching filtered rows across all pages**, not just the visible page. The Apply button shows the affected row scope. In the photo workflow, photo actions affect conflicts only and Add/Skip actions affect proposed additions only; automatic choices remain unchanged. Bulk merging skips incompatible duplicate groups and reports their count. Search/filter changes never discard decisions outside the current view.

## Platform exchange, not live sync

- **Apple / iCloud / iOS:** export a vCard from iCloud Contacts on the web, review locally, then import the output into iCloud Contacts or use a VCF-capable iOS import workflow.
- **Google:** export **vCard**, not CSV, from Google Contacts on the web. Use its Import command for the reviewed VCF files.
- **Windows:** use this app for local VCF processing and a VCF-capable contacts app for import. Outlook capabilities vary by version; this app does not convert CSV or PST.

This is a Windows application, not a native iOS client. No Apple/Google account connections or two-way synchronization are included. Import behavior and supported fields vary by destination; preserve backups and test a small import first.

## Offline merge with an iCloud export

This works without connecting WhatsApp again if you already have its VCF export.

1. At [iCloud Contacts](https://www.icloud.com/contacts/), select all contacts and export a vCard. Keep this original as your backup.
2. In the **Settings** tab, optionally enter your two-letter country code (such as `US` or `IN`) if either file contains local phone numbers. Without a country code, only international numbers can be matched.
3. In **Merge VCF Files**, choose **Add WhatsApp photos to an iCloud VCF**, then **Select iCloud + WhatsApp VCFs**. Select the iCloud export first and the WhatsApp export second. If either export is split, select all its numbered parts together in that dialog.
4. The table shows **only contacts needing your input**: photo conflicts and proposed additions. Missing iCloud photos are filled automatically; unchanged contacts and automatically handled contacts are hidden. For a single-number, single-photo match where both have photos, choose **Keep iCloud photo** or **Use WhatsApp photo**, individually or with a filtered bulk action.
5. Contacts with multiple numbers or photos are handled automatically: keep the first nonempty iCloud photo, or use the first usable WhatsApp photo in input order if iCloud has none. Multiple WhatsApp entries matching one unique iCloud contact are consolidated into one photo decision automatically. Existing iCloud names, phone numbers, emails, notes and other non-photo fields are retained. Proposed additions default to **Skip addition**; select **Add this contact** for those you want to add, individually or in bulk.
6. Save a **new** merged VCF. Neither source file is modified. The output contains all original iCloud contacts plus approved additions, with automatically filled missing photos and confirmed photo replacements. It is not a changes-only file.

Only vCard 3.0 and 4.0 inputs are supported, up to 64 MiB total per selected contact set (iCloud and WhatsApp separately). Photo replacements support embedded JPEG and PNG images; externally linked photos are never downloaded. Unsupported existing photos are preserved if you keep iCloud's photo. Ambiguous names are never used as a matching fallback.
Contacts matching multiple different iCloud records, duplicate unmatched WhatsApp numbers, and unusable numbers are still skipped rather than guessed. The summary reports these skips and unsupported photos; they do not appear in the decision list.

### Automatic 5 MB output splitting

All workflows automatically split output when needed. Each file is at most **5,000,000 bytes** (decimal MB, including UTF-8 text and embedded photos). This conservative batch size replaces the earlier 20 MB setting after an import failed for a large part but succeeded with the same contacts in smaller batches. Contacts and their photos remain together. For example, saving `contacts.vcf` may produce `contacts.part-001.vcf`, `contacts.part-002.vcf`, and so on in the selected folder; the unsplit filename is not also written. The completion message shows how many files were saved. Import every numbered part when ready.

Exactly 5 MB remains a single file. If one contact alone exceeds 5 MB, saving stops with an explicit error instead of creating oversized files. Existing numbered parts are never overwritten: choose a different base filename. The 5 MB cap is an app setting, not an official Apple batch-size limit or a guarantee of import acceptance. Apple's separate [per-contact and per-photo limits](https://support.apple.com/en-us/103188) still apply.

**Important:** Merging files does not merge live iCloud records. Reimporting the result may still create duplicates, even when original contact UIDs are preserved. Do not delete your live contacts as a workaround. Keep the backup and test a small import first; use Apple's duplicate-review tools where available. This app does not replace your iCloud address book automatically.

## Use

1. Open the **WhatsApp Export** tab and select **Connect WhatsApp**.
2. On your phone, open WhatsApp, choose **Settings > Linked devices > Link a device**, and scan the QR code. Wait until the app says it is connected.
3. Select **Save VCF file** and choose where to save it. Leave the app open until the summary appears.
4. Back up your existing iCloud contacts first: at [iCloud Contacts](https://www.icloud.com/contacts/), select all contacts and export a vCard.
5. In iCloud Contacts, choose **Import Contact** and select the new VCF. See [Apple's instructions](https://support.apple.com/guide/icloud/mmfba748b2/icloud). Test with a small backup account first.

Import **can create duplicate contacts**. This is not a two-way sync or a guaranteed update of existing photos; review and merge duplicates manually. iCloud photo import behavior has not been verified for every Apple device or account.

Only saved contacts recognized by WhatsApp and having a resolvable international number are included. Groups, unsaved contacts, duplicate numbers, and contacts whose numbers cannot be resolved are omitted. WhatsApp may restrict which profile photos are available; the result shows photo errors and skipped contacts. Names and phone numbers are exported, not other fields from an existing address book.

## Privacy and limitations

- WhatsApp export communicates with WhatsApp and its image hosts and requires network access. VCF combining and photo-file merging work offline. No separate server or Apple/Google password is used.
- Linking creates a WhatsApp Web session on this computer under `%APPDATA%\WAVCFExporter\whatsapp-session` (the exact Electron application-data folder may vary). This session can contain sensitive account data. Protect your Windows account and the exported VCF.
- To revoke access, unlink the device in WhatsApp on your phone. After closing the app, you can also delete the local session folder. Deleting the VCF does not revoke the linked device.
- This uses the unofficial [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) library. WhatsApp changes may break it, and unofficial clients may be subject to WhatsApp's terms or account restrictions.
- Inspired by [whatsapp-contact-sync](https://github.com/guyzyl/whatsapp-contact-sync), which uses WhatsApp Web to synchronize photos with Google Contacts. Its license includes a Commons Clause restriction on certain commercial uses; this app does not copy its source code.

## Run from source

Install Node.js 24 LTS and Microsoft Edge or Google Chrome. The app uses the installed browser for WhatsApp; no separate Chromium download is needed.

```powershell
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
npm install
npm test
npm start
```

The local session is retained between launches. If authentication fails or WhatsApp disconnects, restart the app. If necessary, unlink the device and remove the session folder before linking again.
If the browser reports that the session is already running, close WAVCFExporter and wait for its background browser to exit before retrying. Do not delete the session folder while the app is running.

## Build a portable Windows executable

From the project directory, after installing dependencies:

```powershell
npm run dist
```

The executable appears in `dist`. It includes the application and Node runtime but requires an installed Edge or Chrome for WhatsApp Web. The build downloads Electron and packaging tools. A locally built executable is unsigned, so Windows may show a SmartScreen warning. Build for the target Windows architecture; building or running on Windows ARM may require compatible Electron and browser builds.
