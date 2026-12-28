/**
 * Armory Ledger — Client-Side Google Drive Encrypted Vault Sync
 *
 * Uses Google Identity Services (GIS) OAuth2 token client with the least-privilege
 * `https://www.googleapis.com/auth/drive.file` scope.
 *
 * Privacy guarantees:
 * - Armory Ledger can ONLY access the single encrypted vault file it creates
 *   (`armory-ledger-vault.enc.json`) — it cannot view or touch any other files
 *   in the owner's Google Drive.
 * - Only AES-256-GCM ciphertext (never plaintext serial numbers or inventory)
 *   is ever uploaded to Google Drive.
 */
(function (global) {
  'use strict';

  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const VAULT_FILENAME = 'armory-ledger-vault.enc.json';
  const DRIVE_META_KEY = 'armory_ledger_gdrive_meta_v1';

  let gisLoadPromise = null;
  let activeAccessToken = null;
  let tokenExpiresAt = 0;

  function getSavedDriveMeta() {
    try {
      const raw = global.VaultStorage?.safeStore?.getItem(DRIVE_META_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_e) {
      return {};
    }
  }

  function saveDriveMeta(meta) {
    const clean = {
      clientId: (meta.clientId || '').trim(),
      fileId: meta.fileId || '',
      accountEmail: meta.accountEmail || '',
      lastSyncedAt: meta.lastSyncedAt || '',
      autoSync: Boolean(meta.autoSync),
    };
    global.VaultStorage?.safeStore?.setItem(DRIVE_META_KEY, JSON.stringify(clean));
    return clean;
  }

  function getConfiguredClientId(vaultSettings) {
    const globalCfg = (global.ARMORY_CONFIG && global.ARMORY_CONFIG.googleClientId) || '';
    const vaultCfg = vaultSettings?.googleDriveSync?.clientId || '';
    const localCfg = getSavedDriveMeta().clientId || '';
    return String(vaultCfg || globalCfg || localCfg || '').trim();
  }

  function isTokenValid() {
    return Boolean(activeAccessToken && Date.now() < tokenExpiresAt - 30000);
  }

  function clearSessionToken() {
    activeAccessToken = null;
    tokenExpiresAt = 0;
  }

  /**
   * Dynamically loads Google Identity Services script on demand.
   */
  function loadGisScript() {
    if (global.google && global.google.accounts && global.google.accounts.oauth2) {
      return Promise.resolve();
    }
    if (gisLoadPromise) return gisLoadPromise;

    gisLoadPromise = new Promise((resolve, reject) => {
      if (window.location.protocol === 'file:') {
        reject(
          new Error(
            'Google Drive direct sign-in requires the live HTTPS webpage (such as GitHub Pages). While testing locally from a downloaded file, use Download / Restore Backup File instead.'
          )
        );
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('Could not load Google Sign-In script. Check your internet connection.'));
      };
      document.head.appendChild(script);
    });
    return gisLoadPromise;
  }

  /**
   * Prompts the owner to sign in with their personal Google Account and authorize
   * access ONLY to the encrypted vault file created by Armory Ledger.
   */
  async function connectGoogleDrive(clientId, promptMode = 'select_account') {
    const trimmedId = String(clientId || '').trim();
    if (!trimmedId) {
      throw new Error(
        'A Google OAuth Web Client ID is required before connecting Google Drive. Paste it in Vault Security & Cloud Sync (see README.md for the 2-minute free setup).'
      );
    }

    await loadGisScript();

    return new Promise((resolve, reject) => {
      try {
        const tokenClient = global.google.accounts.oauth2.initTokenClient({
          client_id: trimmedId,
          scope: DRIVE_SCOPE,
          callback: async (response) => {
            if (response.error) {
              reject(new Error(response.error_description || response.error || 'Google sign-in canceled.'));
              return;
            }
            activeAccessToken = response.access_token;
            const expiresInSec = Number(response.expires_in) || 3500;
            tokenExpiresAt = Date.now() + expiresInSec * 1000;

            let accountEmail = '';
            try {
              const aboutResp = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
                headers: { Authorization: `Bearer ${activeAccessToken}` },
              });
              if (aboutResp.ok) {
                const about = await aboutResp.json();
                accountEmail = about?.user?.emailAddress || '';
              }
            } catch (_e) {
              // Non-fatal
            }

            const meta = saveDriveMeta({
              ...getSavedDriveMeta(),
              clientId: trimmedId,
              accountEmail,
            });
            resolve({ accessToken: activeAccessToken, accountEmail, meta });
          },
          error_callback: (err) => {
            reject(new Error(err?.message || 'Google sign-in popup was closed or blocked.'));
          },
        });

        tokenClient.requestAccessToken({ prompt: promptMode });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function ensureAccessToken(clientId) {
    if (isTokenValid()) return activeAccessToken;
    const res = await connectGoogleDrive(clientId, '');
    return res.accessToken;
  }

  /**
   * Finds the existing encrypted vault file in the owner's Google Drive.
   */
  async function findVaultFile(accessToken) {
    const q = encodeURIComponent(`name = '${VAULT_FILENAME}' and trashed = false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Google Drive search failed (${resp.status})`);
    }
    const data = await resp.json();
    const files = Array.isArray(data.files) ? data.files : [];
    return files.length > 0 ? files[0] : null;
  }

  /**
   * Downloads the encrypted vault JSON from the owner's Google Drive.
   */
  async function pullEncryptedVault(clientId) {
    const token = await ensureAccessToken(clientId);
    const file = await findVaultFile(token);
    if (!file) {
      return { exists: false, fileId: null, envelope: null };
    }
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!resp.ok) {
      throw new Error(`Could not download vault from Google Drive (${resp.status})`);
    }
    const envelope = await resp.json();
    saveDriveMeta({
      ...getSavedDriveMeta(),
      clientId,
      fileId: file.id,
      lastSyncedAt: new Date().toISOString(),
    });
    return { exists: true, fileId: file.id, modifiedTime: file.modifiedTime, envelope };
  }

  /**
   * Uploads or updates the AES-256-GCM encrypted vault file in the owner's Google Drive.
   */
  async function pushEncryptedVault(clientId, envelope) {
    const token = await ensureAccessToken(clientId);
    const existing = await findVaultFile(token);

    const metadata = {
      name: VAULT_FILENAME,
      mimeType: 'application/json',
      description: 'Armory Ledger AES-256-GCM encrypted firearms inventory vault. Safe to store in Google Drive; requires your master password to decrypt.',
    };

    const boundary = 'armory_ledger_boundary_' + Date.now();
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(envelope, null, 2)}\r\n` +
      `--${boundary}--`;

    const isUpdate = Boolean(existing && existing.id);
    const url = isUpdate
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=multipart&fields=id,name,modifiedTime`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime`;

    const resp = await fetch(url, {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Google Drive upload failed (${resp.status})`);
    }

    const result = await resp.json();
    saveDriveMeta({
      ...getSavedDriveMeta(),
      clientId,
      fileId: result.id,
      lastSyncedAt: new Date().toISOString(),
    });
    return result;
  }

  global.VaultGoogleDrive = {
    DRIVE_SCOPE,
    VAULT_FILENAME,
    getSavedDriveMeta,
    saveDriveMeta,
    getConfiguredClientId,
    isTokenValid,
    clearSessionToken,
    connectGoogleDrive,
    pullEncryptedVault,
    pushEncryptedVault,
  };
})(window);
