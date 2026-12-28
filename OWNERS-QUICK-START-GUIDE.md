# Armory Ledger — Owner's Quick-Start Guide

Welcome to **Armory Ledger**, your private personal firearms inventory and valuation notebook. This guide explains everything you need to get started in plain English—no technical background required.

---

## 1. First-Time Setup: Choose Your Master Password

The first time you open your private webpage link, you will be asked to create a **Master Password**:

1. Type a password you will remember (at least 8 characters—a 3- or 4-word phrase like `BlueRiver-Cedar-1974` is both easy to remember and very strong).
2. Re-type it to confirm and click **Initialize Encrypted Vault**.
3. **Important — Save Your Password Safely:** Your password is never sent to any company or server, which keeps your serial numbers completely private. Because of this, there is **no "Forgot Password" reset email**. Write your password down and store it inside your physical gun safe (or in a password manager).
4. **Your password never expires:** The webpage will **never** force you to change your password. You only ever change it if *you* choose to.

---

## 2. Save Your Inventory Anywhere (Link Your Google Drive)

Right after you log in for the first time, a banner at the top invites you to choose where your encrypted inventory is backed up:

- **Option A — Link Your Google Drive (Recommended for Phone + Computer Access):**
  1. Click **Link Google Drive** on the top banner (or open the **Security & Cloud Sync** tab anytime).
  2. Sign in with your personal Google account and click **Allow**.
  3. Armory Ledger creates **one encrypted file** (`armory-ledger-vault.enc.json`) in your Google Drive. It cannot read or touch any of your other Google Drive files, and even inside Google Drive your inventory is scrambled and unreadable without your Master Password.
  4. **Opening on a new phone or computer:** Visit the same webpage link, click **Open from Google Drive**, sign in to your Google account, and enter your Master Password. Your entire inventory appears immediately.

- **Option B — Keep on This Device + Manual Backups (No Google Account Needed):**
  - Click **Keep Local Only**. Your inventory stays encrypted right inside your web browser.
  - Whenever you add or update firearms, open **Security & Cloud Sync** and click **Download Encrypted Vault (.enc.json)** to save a backup copy to a USB drive or your computer.

---

## 3. Adding Your Firearms & Accessories

1. Click the gold **+ Add Firearm** button in the top-right corner.
2. Fill in the details you have (you can always come back and add more later):
   - **Category** (Handgun, Revolver, Rifle, Shotgun, Modern Sporting Rifle, etc.)
   - **Make, Model, Caliber, and Serial Number**
   - **Condition Grade** (helps estimate fair market value accurately)
   - **Date of Purchase**, **Purchasing Price**, and where you bought it
   - **Current Market Value** (your best starting estimate—this gets updated every 90 days)
   - **Selling Price & Date Sold** (only needed if you later sell or transfer a firearm—change its status to **Sold / Disposed** to keep a permanent sales record!)
   - **Accessories:** Click **+ Add Accessory** to list scopes, red dots, lights, holsters, extra magazines, or slings along with what each cost. The app automatically totals both the firearm and its accessories for insurance coverage.
   - **Comments & Photo:** Add notes on ammo preferences, zeroing distance, gunsmith work, safe location, or attach a reference photo (stored encrypted inside your vault).
3. Click **Save Firearm**.

**Viewing & Editing:** Click any firearm row or card in your **Inventory Ledger** to open its full detail sheet, view its value history chart, edit details, or copy its serial number.

---

## 4. How the 90-Day Market Value Updates Work

- **Each firearm has its own 90-day clock:** When you add a firearm, its 90-day countdown begins on the date you enter it (or whatever Last Researched Date you choose). Different firearms—and different people using the webpage—all stay on their own independent 90-day schedules.
- **Weekly Sunday Background Check:** Every **Sunday morning** (6:00 AM UTC), the automated background checker reviews the calendar for any firearm that has reached **90 days or more** since its last check.
  - Firearms under 90 days are skipped until their own 90-day mark arrives.
  - Once a firearm reaches Day 90, its updated market price is researched on the very next Sunday using **only** the firearm's Make, Model, Caliber, and Condition—**never** your serial number, purchase price, or personal notes.
- **Automatic Update When You Log In:** The next time you open the webpage and enter your Master Password after that Sunday refresh, your firearms' **Current Market Values** update automatically and a brief banner at the top lets you click **View Changes** to see what went up or down. Previous prices stay saved in each firearm's **Valuation History chart** so you can watch value trends over the years.
- **Spot-Checking Anytime:** Inside any firearm's detail panel (or in the **90-Day Valuations** tab), you can also click direct lookup buttons for **TrueGunValue**, **GunBroker Completed Sales**, and **GunsInternational**, or click **Log Market Check** to enter an appraisal yourself.

---

## 5. Printing an Insurance or Estate Schedule

Need a clean paper or PDF record for your homeowners insurance, gun insurance policy, or estate folder?

1. Click the **Insurance & Reports** tab.
2. Choose whether to include **full serial numbers** (or redacted `••••-1234` serials), **itemized accessories**, and **sold firearms**.
3. Click **Print / Save Insurance PDF** (choose **Save as PDF** in your print dialog, or print directly for your safe).
4. You can also export an Excel-ready spreadsheet anytime using **Export CSV Spreadsheet** or **Export Redacted CSV**.

---

## 6. Everyday Privacy & Safety Tips

- **Mask Serial Numbers:** Click **Mask Serials** in the top bar whenever someone is nearby or you're taking a screenshot. Serial numbers immediately switch to `••••-1234`.
- **Lock When Finished:** Click **Lock** in the top bar when stepping away from a shared computer. The vault also locks automatically after 15 minutes of inactivity (you can change or turn off this timer in **Security & Cloud Sync**).
- **Dark Mode:** Click the moon/sun button in the top bar anytime to switch between light archival paper mode and dark gunmetal mode.
