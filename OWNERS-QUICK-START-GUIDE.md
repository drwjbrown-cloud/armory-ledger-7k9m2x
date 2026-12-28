# Armory Ledger — Owner's Quick-Start Guide

Welcome to **Armory Ledger**, your private personal firearms inventory and valuation notebook. This guide walks you step by step through first-time setup, linking your personal Google Drive, adding firearms, and printing insurance reports—no technical background required.

---

## 1. First-Time Setup: Choose Your Master Password

The first time you open your private webpage link, you will be asked to create your own **Master Password**:

1. Type a password you will remember (at least 8 characters—a 3- or 4-word phrase like `BlueRiver-Cedar-1974` is easy to remember and very strong).
2. Re-type the same password in the confirmation box and click **Initialize Encrypted Vault**.
3. **Important — Store Your Password Safely:** Your password is never sent to any company or server, which keeps your serial numbers completely private. Because of this, there is **no "Forgot Password" reset email**. Write your password down and keep a copy inside your physical gun safe (or in a password manager).
4. **Your password never expires:** Armory Ledger will **never** force you to change your password. You only ever change it if *you* choose to under **Security & Cloud Sync**.

---

## 2. Link Your Personal Google Drive (Step-by-Step)

Linking your personal Google Drive keeps one encrypted backup file (`armory-ledger-vault.enc.json`) automatically synced across your phone, tablet, and computer. Armory Ledger **cannot** see or touch any other files in your Google Drive, and the synced file is scrambled with your Master Password.

Follow these exact steps right after you create your Master Password (or anytime later from the **Security & Cloud Sync** tab):

1. Click **Link Google Drive** on the banner at the top of the screen *(or open **Security & Cloud Sync** and click **Link My Google Drive**)*.
2. **Allow the Google Sign-In popup** if your browser asks (especially on Safari or iPhone).
3. In the Google popup window, **choose your personal Gmail account** (and sign in if prompted).
4. **If Google displays a private-app notice ("Google hasn't verified this app"):**
   - This is normal for a private personal tool—click **Continue** *(or click **Advanced → Go to Armory Ledger / drwjbrown-cloud.github.io**)*.
5. On the **permissions screen**, review the single permission ("See, edit, create, and delete only the specific Google Drive files you use with this app"), **check the box** if unchecked, and click **Continue / Allow**.
6. Wait a few seconds for the popup to close. Confirm success by checking:
   - The top bar shows **Google Drive Sync: your-email@gmail.com**, and
   - A confirmation message appears at the bottom-right saying your encrypted vault was synced.
7. From now on, every firearm or accessory you add automatically syncs an encrypted copy to your Google Drive.

### Opening Your Vault on a Second Phone or Computer
1. Open the same private webpage link on your new device.
2. On the lock screen, click **Open from Google Drive** (below the password form).
3. Enter your **Master Password** and click **Sign In & Unlock**.
4. Choose the same Google account in the popup and click **Continue**. Your full firearms inventory unlocks immediately on that device.

### Prefer Not to Use Google Drive?
- Click **Keep Local Only** on the top banner. Your encrypted inventory stays inside your browser on that device.
- Whenever you add or edit entries, go to **Security & Cloud Sync** and click **Download Encrypted Vault (.enc.json)** to save a backup copy to a USB drive or your computer.

---

## 3. Adding Your Firearms & Accessories

1. Click the gold **+ Add Firearm** button in the top-right corner.
2. Fill in the details you have (you can always edit or add details later):
   - **Category** (Handgun, Revolver, Bolt/Lever Rifle, Modern Sporting Rifle, Shotgun, NFA/Class III, Rimfire, Muzzleloader, Antique/C&R, Other)
   - **Make, Model, Variant, Caliber/Gauge, and Serial Number**
   - **Condition Grade (NRA standard)** — helps estimate fair market value accurately
   - **Date of Purchase**, **Purchasing Price**, and **Purchased From / FFL**
   - **Current Market Value** (your starting estimate—updated every 90 days)
   - **Selling Price & Date Sold** (only needed if you later sell or dispose of a firearm—change its status to **Sold / Disposed** to keep a permanent transfer and gain/loss record)
   - **Accessories:** Click **+ Add Accessory** to record optics, red dots, lights, holsters, magazines, slings, or suppressors along with their values. Armory Ledger totals both the firearm and its accessories automatically for insurance coverage.
   - **Comments & Photo:** Record preferred ammo, zeroing distance, gunsmith work, safe slot, provenance, or attach a reference photo (encrypted inside your vault).
3. Click **Save Firearm**.

**Viewing & Editing:** Click any firearm row or card in **Inventory Ledger** to open its detail sheet, view its historical valuation chart, copy its serial number, or edit details.

---

## 4. How the 90-Day Market Value Updates Work

- **Each firearm has its own 90-day clock:** When you add a firearm, its 90-day countdown starts on the date you enter it (or whatever Last Researched Date you choose). Different firearms—and different people using the webpage—each stay on their own independent 90-day schedule.
- **Weekly Sunday Background Check:** Every **Sunday morning** (6:00 AM UTC), the automated background checker looks for any firearm that has reached **90 days or more** since its last check.
  - Firearms under 90 days are skipped until their own 90-day mark arrives.
  - Once a firearm reaches Day 90, its updated market price is researched on the very next Sunday using **only** Make, Model, Caliber, and Condition—**never** your serial number, purchase price, or personal notes.
- **Automatic Update When You Log In:** The next time you open the webpage and enter your Master Password after that Sunday refresh, updated market values apply automatically and a banner at the top lets you click **View Changes** to see what went up or down. Previous prices stay saved in each firearm's **Valuation History chart**.
- **Spot-Checking Anytime:** Inside any firearm's detail panel (or the **90-Day Valuations** tab), you can click direct lookup links for **TrueGunValue**, **GunBroker Completed Sales**, and **GunsInternational**, or click **Log Market Check** to enter an appraisal yourself.

---

## 5. Printing an Insurance or Estate Schedule

1. Click the **Insurance & Reports** tab.
2. Choose whether to include **full unmasked serial numbers** (or redacted `••••-1234` serials), **itemized accessories**, and **sold firearms**.
3. Click **Print / Save Insurance PDF** (choose **Save as PDF** in your print dialog, or print a hard copy for your safe).
4. You can also download a spreadsheet anytime using **Export CSV Spreadsheet** or **Export Redacted CSV**.

---

## 6. Everyday Privacy & Safety Tips

- **Mask Serial Numbers:** Click **Mask Serials** in the top bar whenever someone is nearby or you are taking a screenshot. Serial numbers immediately switch to `••••-1234`.
- **Lock When Finished:** Click **Lock** in the top bar before stepping away from a shared computer. The vault also auto-locks after 15 minutes of inactivity (adjustable in **Security & Cloud Sync**).
- **Dark Mode:** Click the moon/sun icon in the top bar to switch between light archival paper mode and dark gunmetal mode.
