# Armory Ledger — Private Firearms Inventory & 90-Day Valuation Vault

A long-term, zero-knowledge, password-encrypted firearms inventory and valuation ledger designed to be hosted as an **unlisted GitHub Pages** web application and accessed securely from any device.

---

## Core Capabilities

- **User-Provided Master Password & Real AES-256-GCM Encryption**
  - Uses the browser's native Web Crypto API (`PBKDF2-HMAC-SHA256`, 600,000 iterations + `AES-256-GCM` authenticated encryption with fresh random 96-bit IVs).
  - Your password is **never hardcoded** in the repository, never stored in plaintext, and can be set or changed anytime directly inside the app.
  - Includes configurable inactivity auto-lock and a one-click **Mask Serials** privacy shield.
- **Complete Firearms Data Model**
  - Weapon category/type (Handgun, Revolver, Bolt/Lever Rifle, Modern Sporting Rifle, Shotgun, NFA/Class III, Rimfire, Muzzleloader, Antique/C&R, Other)
  - Make, Model, Variant, Caliber/Gauge, Barrel Length, Finish, NRA Condition Grade, Storage Location, Round Count
  - Serial Number (with duplicate detection, masking, and one-click copy)
  - Date of Purchase, Purchased From / FFL, Receipt / Form 4473 Reference #
  - Purchasing Price, Selling Price, Date Sold, Buyer / Transfer FFL, and realized gain/loss tracking
  - Current Market Value, Historical Valuation Timeline chart, and 90-day cycle tracking
  - **Structured Accessories Manager** per firearm (optics, lights, holsters, magazines, triggers, suppressors, etc.) with itemized values and collection-wide roll-up
  - Comments / provenance notes and optional encrypted reference photo attachment
- **Automated 90-Day Background Market Valuation Process (Privacy-Safe)**
  - Separates anonymous valuation research (`data/valuation-watchlist.json`: Make, Model, Caliber, Condition only — **zero serial numbers or private details**) from your encrypted vault (`vault.enc.json`).
  - GitHub Actions workflow (`.github/workflows/market-valuation-90day.yml`) automatically checks weekly for any firearm ≥ 90 days since its last market check, researches updated US secondary market values, and commits results to `data/market-valuations.json`.
  - When you unlock the webpage, pending updates appear automatically for one-click review and history logging.
- **Insurance, Estate & Portability Suite**
  - One-click **Print / Save PDF Insurance Schedule** (optionally masked or unmasked serials, itemized accessories, total insured value).
  - **CSV Export** (standard or redacted serials).
  - **Portable Encrypted Backups** (`.enc.json`) safe to store in Google Drive, iCloud, or offline drives.

---

## Recommended GitHub Unlisted Hosting & Anywhere-Access Architecture

To combine **unlisted web access from anywhere** with **maximum privacy for your serial numbers**, use a **two-repo pattern** (or a single private repo if you have GitHub Pro):

### Step 1: Publish the Unlisted App on GitHub Pages
1. Create a GitHub repository with an **unguessable unlisted slug** (for example, `vault-7k9m2x-ledger`) and push the files in this directory to `main`.
2. In GitHub → **Settings → Pages**, set **Source** to **Deploy from a branch** (`main` / `/ (root)`).
3. Your app is now live at `https://<your-username>.github.io/<unlisted-repo-name>/`.
4. `robots.txt` (`Disallow: /`) and `<meta name="robots" content="noindex, nofollow">` are preconfigured to prevent search engine indexing.
5. **Important:** Never commit real firearms data or plaintext exports to the public Pages repository—only the empty app code and (optionally) the non-identifying `data/valuation-watchlist.json`.

### Step 2: Enable Anywhere-Access Sync (Choose Google Drive OR Private GitHub Repo)

#### Option A (Recommended for Everyday Owners): Owner's Own Google Drive Sync
Each user can link their own personal Google Drive directly after entering their Master Password—creating one AES-256 encrypted file (`armory-ledger-vault.enc.json`) using Google's minimal, non-sensitive `drive.file` permission (the app cannot see any other Drive files).

**One-time free host setup in Google Cloud Console (no billing or credit card required):**
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a free project (for example, `Armory Ledger`).
2. **Enable the Google Drive API (Required!):**
   - Search for **`Google Drive API`** in the top search bar (or visit `https://console.cloud.google.com/apis/library/drive.googleapis.com`), open it, and click **Enable**.
   - *Important:* Skipping this step causes a `Google Drive API has not been used in project ... or it is disabled` error when users connect.
3. **Configure Google Auth Platform (`Menu → Google Auth platform → Overview`):**
   - Click **Get Started**, enter your App name (`Armory Ledger`), User support email, select **External** audience, enter your developer contact email, agree to the policy, and click **Create**.
4. **Complete Branding (`Google Auth platform → Branding`) — required to unlock Publish App:**
   - Under **App domain**, fill in:
     - **Application home page:** `https://<your-username>.github.io/<unlisted-repo-name>/`
     - **Application privacy policy link:** `https://<your-username>.github.io/<unlisted-repo-name>/privacy.html` *(included in this repo!)*
     - **Authorized domains:** add `<your-username>.github.io` (or `github.io`)
   - Click **Save**.
5. **Declare Scope (`Google Auth platform → Data Access`):**
   - Click **Add or remove scopes**, add `https://www.googleapis.com/auth/drive.file`, click **Update**, then **Save**.
6. **Publish or Add Test Users (`Google Auth platform → Audience`):**
   - Refresh the page and click **Publish app → Confirm** (switches status to **In production** so any user you share the link with can connect without being added manually; no Google verification review is required for the non-sensitive `drive.file` scope).
   - *(Alternatively, to stay in Testing mode, scroll to **Test users**, click **+ Add users**, add each user's Gmail address, and click **Save**.)*
7. **Create OAuth Web Client ID (`Google Auth platform → Clients`):**
   - Click **+ Create client** → **Application type:** `Web application` → **Name:** `Armory Ledger Web`.
   - Under **Authorized JavaScript origins**, click **+ Add URI** and enter `https://<your-username>.github.io` *(no trailing slash)*.
   - Click **Create** and copy the **Client ID** (`xxxx.apps.googleusercontent.com`; the Client Secret is not used).
8. **Configure `index.html`:**
   - Paste the Client ID into `window.ARMORY_CONFIG.googleClientId` near the bottom of `index.html`, confirm `requirePasswordOnStart: true`, commit, and push to `main`.
   - Wait ~1–2 minutes for Google API enablement to propagate before testing **Link Google Drive**.

#### Option B (Alternative): Private Encrypted GitHub Data Repository
1. Create a **Private** GitHub repository (e.g., `armory-vault-data`).
2. Create a GitHub Personal Access Token scoped **only** to your private data repo (and optionally your app repo for pushing the watchlist).
3. Under **Security & Cloud Sync**, enter your GitHub username, private repo name, and token. Every save pushes only AES-256-GCM ciphertext (`vault.enc.json`).

### Step 3: Enable Automated 90-Day Background Market Value Research
1. Inside Armory Ledger, open the **90-Day Valuations** tab and click **Push Watchlist to GitHub** (or download `valuation-watchlist.json` and place it at `data/valuation-watchlist.json` in your app repository).
   - Verify the file contains **only** Make, Model, Caliber, Condition, and anonymous `watchId`—never serial numbers or purchase details.
2. In your GitHub app repository → **Settings → Secrets and variables → Actions**, add a repository secret:
   - **`GEMINI_API_KEY`** (recommended — uses Gemini 2.5 Flash with live Google Search grounding to check current TrueGunValue / GunBroker / secondary market comps), **or**
   - **`OPENAI_API_KEY`** (optional fallback).
3. In the **Actions** tab, enable workflows. The **90-Day Background Market Valuation Research** workflow runs automatically every Sunday at 06:00 UTC and updates any firearm whose last research date is ≥ 90 days old (you can also trigger it anytime via **Run workflow**).
4. **Automatic Update on Login:** Next time the owner unlocks Armory Ledger, updated market values apply automatically to their firearms (preserving prior values in each firearm's valuation history chart) and show a summary banner with a **View Changes** button.

### Handing Off to the Owner
Share the unlisted GitHub Pages URL along with [OWNERS-QUICK-START-GUIDE.md](./OWNERS-QUICK-START-GUIDE.md) (plain-English instructions with no technical jargon).

---

## Repository Structure

```text
armory-ledger/
├── index.html                                  # Main app shell (noindex/nofollow)
├── robots.txt                                  # Blocks search engine crawlers
├── css/
│   └── styles.css                              # Heirloom Ledger light/dark & print CSS
├── js/
│   ├── crypto.js                               # PBKDF2-SHA256 + AES-256-GCM vault engine
│   ├── valuation.js                            # 90-day cycle tracker, watchlist & SVG charts
│   ├── storage.js                              # Encrypted storage, GitHub REST sync, CSV export
│   └── app.js                                  # Complete UI & state controller
├── data/
│   ├── valuation-watchlist.json                # Privacy-safe model/condition list (no serials)
│   └── market-valuations.json                  # Automated 90-day research output
├── scripts/
│   ├── research-market-values.mjs              # Zero-dependency Node.js 90-day valuation script
│   └── build-standalone.mjs                    # Builds single-file standalone HTML copy
└── .github/
    └── workflows/
        └── market-valuation-90day.yml          # Scheduled 90-day background GitHub Action
```

## Local Development & Standalone Build

```bash
# Preview locally over localhost (Web Crypto API requires localhost or HTTPS)
python3 -m http.server 8080

# Dry-run the 90-day market research script locally
node scripts/research-market-values.mjs --dry-run

# Build a single-file standalone HTML copy
node scripts/build-standalone.mjs dist/armory-ledger-standalone.html
```
