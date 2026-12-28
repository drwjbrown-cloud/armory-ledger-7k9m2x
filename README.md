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

### Step 2: Create a Private Encrypted Data Repository (for Multi-Device Sync)
1. Create a **Private** GitHub repository (e.g., `armory-vault-data`).
2. In GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, create a token scoped **only** to:
   - Your private data repository (`armory-vault-data`) → **Contents: Read and write**
   - (Optional) Your app repository → **Contents: Read and write** (so you can push the privacy-safe `data/valuation-watchlist.json` in one click)
3. Open your unlisted Armory Ledger URL, choose your **Master Password**, go to **Vault Security & GitHub Sync**, and enter your GitHub username, private repo name, and fine-grained token.
   - Your token is stored **encrypted inside your vault**—never in source code.
   - Every time you save or click **Sync GitHub**, your browser encrypts the entire inventory locally with AES-256-GCM and pushes only ciphertext (`vault.enc.json`) to your private repo.
4. On any new phone, tablet, or computer, open your unlisted URL, click **Open Vault from GitHub**, enter your repo + token + Master Password, and your full inventory unlocks immediately.

### Step 3: Enable Automated 90-Day Background Market Value Research
1. Inside Armory Ledger, open the **90-Day Valuations** tab and click **Push Watchlist to GitHub** (or download `valuation-watchlist.json` and place it at `data/valuation-watchlist.json` in your app repository).
   - Verify the file contains **only** Make, Model, Caliber, Condition, and anonymous `watchId`—never serial numbers or purchase details.
2. In your GitHub app repository → **Settings → Secrets and variables → Actions**, add a repository secret:
   - **`GEMINI_API_KEY`** (recommended — uses Gemini 2.5 Flash with live Google Search grounding to check current TrueGunValue / GunBroker / secondary market comps), **or**
   - **`OPENAI_API_KEY`** (optional fallback).
3. In the **Actions** tab, enable workflows. The **90-Day Background Market Valuation Research** workflow runs automatically every Sunday at 06:00 UTC and updates any firearm whose last research date is ≥ 90 days old (you can also trigger it anytime via **Run workflow**).
4. Next time you open and unlock Armory Ledger, click **Review & Apply** on the banner to log the updated market values into your encrypted vault history.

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
