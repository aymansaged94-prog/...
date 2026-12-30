# StudySync — مزامنة الدروس

A real, offline-first Progressive Web App for photographing classroom whiteboards on a phone and receiving original-quality images on an educational tablet — privately, without APKs, root, or Google Play.

**Arabic-first · RTL · Dark/Light · Zero build step · Zero paid APIs · Zero external runtime libraries**

---

## 1. How it works (simple version)

1. You capture a whiteboard photo **offline** on your phone. The original JPEG/PNG is saved untouched inside the browser's IndexedDB, plus a small thumbnail for the gallery.
2. An entry is added to a **persistent sync queue** that survives refresh, closing the app, and device restarts.
3. When internet returns **and the app is open**, StudySync verifies the real backend connection, uploads the original bytes to a **private** Supabase Storage bucket, and writes metadata to the database. Only after the server confirms both does the photo become `Synced`.
4. On the tablet, sign in with the **same account**. New photos appear in the tablet dashboard; tap to view or download the **original file** at full quality.

```
Phone (offline camera) ──► IndexedDB (original + queue)
                                   │ online + app active
                                   ▼
                    Supabase Private Storage + Postgres (RLS)
                                   │
                                   ▼
              Tablet dashboard (original download + offline cache)
```

### Why Supabase?

Verified against current official pricing (December 2026):

| Feature | Supabase Free | Firebase Spark |
|---|---|---|
| Photo storage | **1 GB**, 50 MB/file | Cloud Storage requires **Blaze (credit card)** since Feb 2026 |
| Auth | 50,000 monthly active users | 50,000 MAU |
| Database | 500 MB Postgres + SQL RLS | 1 GiB Firestore |
| Credit card | **No** | **Yes** for uploads |

Supabase Free is the simplest reliable free option. **Important limits:** free projects pause after 1 week of inactivity (a few requests/day prevents this), 1 GB storage ≈ 150–300 original whiteboard photos, no automatic backups. That is why **ZIP backup export** is built in.

---

## 2. Exact files you need to configure

**You do NOT need to edit any source code.** The only configuration is done inside the app after deploying:

- `Settings → Backend connection (Supabase)` → paste **Project URL** and **public anon key**.
- Optionally change the private bucket name if you did not use `whiteboard-photos`.

Backend files (run once in Supabase SQL Editor, copy/paste):
- `backend/schema.sql` — tables, indexes, private bucket.
- `backend/security-policies.sql` — Row Level Security, storage ownership, pairing function.

`js/config.js` holds defaults only; it is safe to leave untouched. The anon key is **designed to be public** — privacy comes from RLS policies, never from hiding the key. **Never** put the `service_role` key in the frontend.

---

## 3. Beginner setup guide (step by step)

### Step 1 — Create the Supabase account
1. Go to <https://supabase.com> and sign up (free, no credit card).
2. Click **New project**, choose a name (e.g. `studysync`), set a database password, pick a region close to you, and create it.
3. Wait ~1–2 minutes for it to be ready.

### Step 2 — Create the database and private bucket
1. In the project dashboard, click **SQL Editor** → **New query**.
2. Open `backend/schema.sql` from this folder, copy its entire content, paste it, and click **Run**.
3. Create a second query, paste the entire content of `backend/security-policies.sql`, and click **Run**.
4. Verify: **Storage → Buckets** should show `whiteboard-photos` with `Public = false` (a private bucket).

### Step 3 — Enable email sign-in
1. **Authentication → Providers → Email** — make sure Email is enabled.
2. For a personal 2-device app, you can disable **Confirm email** under **Authentication → Providers → Email** to make first sign-in instant (optional; if left enabled, confirm the link in your inbox before signing in).

### Step 4 — Get your URL and anon key
1. **Project Settings → API** (or **API Docs**).
2. Copy **Project URL** (`https://xxxxxxxx.supabase.co`) and **anon / public key** (`eyJ...`).
3. You will paste these into the app on **both** devices. Do NOT copy the `service_role` key.

### Step 5 — Run locally (optional, for testing on a computer)
```bash
cd StudySync
python3 -m http.server 8080
```
Open `http://localhost:8080` in Chrome. Localhost counts as a secure context, so the camera works. On a real phone you need **HTTPS** (steps 6–7).

### Step 6 — Deploy to HTTPS (free)
Pick one:

**Option A — Cloudflare Pages (recommended)**
1. Push this `StudySync` folder to a GitHub repository (or zip it).
2. <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Pages** → **Upload assets** (drag the `StudySync` folder) or **Connect to Git**.
3. You get `https://studysync-xxx.pages.dev` with automatic HTTPS.

**Option B — Netlify Drop**
1. Open <https://app.netlify.com/drop> and drag the `StudySync` folder onto the page.
2. You get `https://random-name.netlify.app` with HTTPS.

**Option C — GitHub Pages**
1. Push the folder to a repository → **Settings → Pages → Deploy from a branch → main / root**.
2. Enable **Enforce HTTPS**.

> HTTPS is mandatory for camera access, service workers, and PWA installation on Android.

### Step 7 — Open the app on the phone and tablet
1. Open your HTTPS URL in **Chrome** on the Redmi Note 14 (phone) and on the educational tablet.
2. On each device: **Settings → Backend connection** → paste the Project URL and anon key → **Save connection**.
3. On each device: **Settings → Account → Sign in** (or create the account once on the phone, then sign in with the same email/password on the tablet).
4. On the tablet set **Devices → This device → Device type = Tablet** and save.
5. Optional pairing: **Devices → Generate code** on the phone, then **Devices → Enter code** on the tablet (same account only, valid 10 minutes, single use).

### Step 8 — Install as PWA (if allowed)
In Chrome: tap **⋮ → Add to Home screen / Install app**, or use **Settings → Install App**.

Some Egyptian government educational tablets restrict installation by policy. **That is fine** — open the HTTPS URL in Chrome normally, or add a bookmark to the home screen. All features (camera, offline storage, sync, downloads) work identically in normal browser mode.

**Important browser note:** Chrome may clear site data if device storage is very low. Use **Settings → Backup & restore → Export backup (ZIP)** weekly to keep original photos safe on your own storage.

---

## 4. Daily use

**On the phone:**
1. Open StudySync (works offline after first load).
2. Choose the **subject** and **lesson** on the Camera screen.
3. Tap the shutter. Use **Retake** or **Save & Queue**. With **Auto-save** enabled, photos are saved immediately so you can shoot multiple whiteboard photos quickly.
4. Check **Sync** for progress. Photos stay `Pending` / `Waiting for internet` until the server confirms.

**On the tablet:**
1. Open StudySync with the same account while online.
2. **Tablet Dashboard** shows `Incoming` (new), subject folders, lesson folders, date groups, and search.
3. Tap a photo for the full-screen zoomable viewer; download the **original** or select multiple and download them.

**Organizing:** Subjects → Lessons → Photos. Favorites, rename, move between lessons, search by title/subject/date, and offline **PDF export** (reorder pages, portrait/landscape) are all in **Gallery**.

---

## 5. Honest technical limitations

| Feature | What StudySync actually does |
|---|---|
| Background sync | Registers the Background Sync API where supported, and **always resumes automatically when you open/return to the app**. Browsers do not guarantee continuous background uploads; the app never claims success before server confirmation. |
| Whiteboard detection | **Heuristic brightness-based border detection** + manual 4-corner adjustment + perspective homography + contrast/shadow improvement. This is **not AI**. Saved as a separate copy; the original is never overwritten. |
| OCR | Optional Tesseract.js (`ara+eng`), an open-source library loaded on demand from jsDelivr (**needs internet on first use**). Subject suggestions are **keyword rules**, not AI. Manual text notes are always available. |
| Storage quota | Supabase Free: 1 GB cloud. Phone browser storage depends on device free space. Local photos are never auto-deleted; export ZIP backups. |
| Multi-download | Browsers may ask permission before downloading many files at once; downloads run sequentially. |
| Notifications | Optional, requested only after you toggle them; the app works fully if denied. |

---

## 6. Manual testing checklist (both devices)

Use this checklist in order. Tick each item and note any failure.

| # | Scenario | Device | Expected result | ✓ |
|---|---|---|---|---|
| 1 | Turn on Airplane Mode, open app | Phone | App opens offline; welcome dashboard and saved data appear | ☐ |
| 2 | Capture a whiteboard photo offline | Phone | Preview shown, original saved at full resolution, status `Waiting for internet` | ☐ |
| 3 | Force-close app, reopen offline; also restart phone | Phone | Photo and queue entry still present | ☐ |
| 4 | Capture 3 photos, multiple subjects, create a lesson | Phone | All appear in Gallery with correct subject/lesson | ☐ |
| 5 | Reconnect internet and open app | Phone | Connectivity verified, photos upload with progress, status becomes `Synced` | ☐ |
| 6 | Open tablet dashboard online | Tablet | New photos appear under `Incoming` with `New` badge | ☐ |
| 7 | Download one original on tablet | Tablet | File size and image dimensions match the phone original | ☐ |
| 8 | Turn tablet offline, reopen dashboard | Tablet | Cached received photos still viewable | ☐ |
| 9 | Interrupt upload (turn off Wi-Fi mid-upload) | Phone | Status becomes `Waiting for internet` / `Failed`; no duplicate on reconnect | ☐ |
| 10 | Tap Retry / Sync all | Phone | Failed items retry with backoff; no duplicate DB rows or storage files | ☐ |
| 11 | Deny camera permission | Phone | Clear Arabic error; file-input `Pick image` still works | ☐ |
| 12 | Check private access: open storage URL in incognito | Any | No public image access (401/403/404) | ☐ |
| 13 | Sign in with a second account | Any | Cannot see first account's photos, subjects, lessons, or devices | ☐ |
| 14 | Export ZIP backup then restore | Phone | All originals, subjects and lessons restored | ☐ |
| 15 | Export a lesson as PDF offline | Phone | Valid PDF with pages in chosen order and orientation | ☐ |
| 16 | Try optional enhancement and OCR | Phone | Enhanced copy saved separately; original untouched; OCR works when online | ☐ |
| 17 | PWA install AND normal browser mode | Both | Install works where permitted; browser fallback is fully functional | ☐ |
| 18 | Low storage / quota full | Phone | Clear error message; no photo silently discarded | ☐ |
| 19 | Delete a synced photo | Phone | Confirmation required; local copy and cloud object removed | ☐ |
| 20 | Delete cloud account data (type DELETE) | Settings | Cloud photos, metadata and devices removed | ☐ |

---

## 7. Troubleshooting

| Problem | Fix |
|---|---|
| Camera button disabled / "camera unavailable" | Must use **HTTPS** (or localhost). Allow camera permission in Chrome site settings. On restricted tablets use **Pick image**. |
| "Backend not configured" | Enter Project URL + anon key in **Settings → Backend connection** on both devices. |
| Uploads stuck on `Waiting for internet` | Check Wi-Fi, then check **Supabase → Project status** (free projects pause after 7 days idle; open the project to restore). Tap **Sync all**. |
| 403 / RLS error on upload | Re-run `backend/security-policies.sql` completely. Make sure the object path starts with your user UUID (the app does this automatically). |
| 413 Payload too large | Free limit is 50 MB per file; app rejects >48 MB before upload. Try a lower camera resolution or pick a smaller image. |
| Photos not appearing on tablet | Both devices must use the **same account** and be online with the app open. Tap **Refresh** in the tablet dashboard. |
| New phone photos huge (>1 GB cloud) | Export a ZIP backup, delete old synced photos from Gallery, or upgrade Supabase to Pro. |
| Install button missing | Device policy may block PWA installation; use Chrome normally. Check manifest/HTTPS if you expect install. |
| "Site data was cleared" | Browser storage was evicted. Restore from your ZIP backup; enable **Persistent storage** in Settings. |
| Pairing code invalid | Codes expire after 10 minutes, are single-use, and must be redeemed with the **same account**. |

---

## 8. Security & privacy summary

- **Private bucket** (`public = false`), no public URLs ever used; downloads require the signed-in user's short-lived access token.
- **Row Level Security** on every table: `user_id = auth.uid()`. Storage path ownership enforced by the first folder segment `<user_id>/`.
- **No service_role key** or admin secret in frontend code.
- File type/size validation, unique deterministic upload paths (`x-upsert: false`) + DB upsert to prevent duplicates.
- Token refresh handled locally; expired sessions never block local camera saving.
- Account data deletion control in Settings.
- The app only accesses photos you explicitly capture or pick — never your whole gallery or camera in the background.

---

## 9. Project structure

```
StudySync/
├── index.html                  # App shell + local SVG icon sprite
├── manifest.webmanifest        # PWA manifest (RTL, standalone, maskable icons)
├── service-worker.js           # Offline shell cache + background sync trigger
├── assets/icons/               # Generated PNG icons (192, 512, maskable, apple, favicon)
├── css/                        # themes, main, components, responsive
├── js/
│   ├── app.js                  # Router, dashboard, subjects/lessons/sync views, PWA install
│   ├── config.js               # Config & preferences (defaults only)
│   ├── api.js                  # Supabase Auth/REST/Storage client (fetch + XHR progress)
│   ├── auth.js                 # Session & token refresh
│   ├── database.js             # IndexedDB schema & helpers
│   ├── storage.js              # Thumbnails, quota, persistent storage, downloads
│   ├── cloud.js                # Cloud catalog & image metadata sync
│   ├── sync.js                 # Persistent queue, backoff, connectivity, duplicate prevention
│   ├── camera.js               # Camera / ImageCapture / file fallback
│   ├── subjects.js             # Subject CRUD + defaults
│   ├── lessons.js              # Lesson CRUD + active lesson
│   ├── gallery.js              # Gallery, viewer, enhancement, OCR, PDF export
│   ├── tablet.js               # Tablet receiving dashboard
│   ├── devices.js              # Device registration, pairing codes, devices screen
│   ├── processing.js           # Heuristic detection, perspective warp, contrast, OCR, rules
│   ├── pdf.js                  # Offline JPEG-to-PDF writer
│   ├── zip.js                  # Offline ZIP backup/restore
│   ├── notifications.js        # Optional notifications
│   ├── settings.js             # Settings, account, backup/restore, config
│   ├── i18n.js                 # Arabic/English dictionaries
│   └── ui.js                   # Toasts, modals, viewer, formatting
├── backend/
│   ├── schema.sql              # Tables, indexes, private bucket
│   └── security-policies.sql   # RLS, storage policies, pairing RPC
└── .gitignore
```

---

## 10. Future development roadmap

**v1.1** — Batch background upload resumption using resumable storage sessions; optional lower-resolution upload copy for saving cloud quota while keeping full original on device.

**v1.2** — Export PDF with OCR text layer and lesson header; per-subject cloud quota indicator.

**v1.3** — Optional on-device ML whiteboard corner detection (TensorFlow.js / MediaPipe, bundled offline) with honest model-size warnings for older tablets.

**v1.4** — Encrypted local backup option (WebCrypto AES-GCM password-protected ZIP).

**v1.5** — Smart revision reminders and lesson timeline grouping by school week.
