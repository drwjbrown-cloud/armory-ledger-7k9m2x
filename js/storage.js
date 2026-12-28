/**
 * Armory Ledger — Encrypted Persistence, GitHub Cloud Sync & Export Engine
 */
(function (global) {
  'use strict';

  const LOCAL_VAULT_KEY = 'armory_ledger_vault_v1';
  const OPEN_VAULT_KEY = 'armory_ledger_open_vault_v1';
  const SYNC_CONFIG_KEY = 'armory_ledger_sync_meta_v1';
  const THEME_KEY = 'armory_ledger_theme_v1';

  // Memory fallback if a browser blocks localStorage on file:// or private mode
  const memoryStore = {};
  const safeStore = {
    getItem(key) {
      try {
        return window.localStorage.getItem(key);
      } catch (_e) {
        return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null;
      }
    },
    setItem(key, val) {
      memoryStore[key] = String(val);
      try {
        window.localStorage.setItem(key, String(val));
      } catch (_e) {
        // Fallback to in-memory store silently
      }
    },
    removeItem(key) {
      delete memoryStore[key];
      try {
        window.localStorage.removeItem(key);
      } catch (_e) {
        // Ignore
      }
    },
  };

  const WEAPON_CATEGORIES = [
    'Handgun / Pistol',
    'Revolver',
    'Rifle (Bolt / Lever / Single-Shot)',
    'Modern Sporting Rifle (AR / Tactical)',
    'Shotgun',
    'NFA / Class III',
    'Rimfire',
    'Muzzleloader / Black Powder',
    'Antique / Curio & Relic (C&R)',
    'Other',
  ];

  const CONDITION_GRADES = [
    'Factory New (100%)',
    'Excellent (98%)',
    'Fine (95%)',
    'Very Good (90%)',
    'Good (80%)',
    'Fair (60%)',
    'Poor (<60%)',
  ];

  const OWNERSHIP_STATUSES = [
    'Owned',
    'Sold / Disposed',
    'Consignment',
    'Inherited / Gift',
    'NFA Pending',
  ];

  const ACCESSORY_CATEGORIES = [
    'Optic / Red Dot / Scope',
    'Weapon Light / Laser',
    'Magazine / Clip',
    'Holster / Sling / Case',
    'Suppressor / Muzzle Device',
    'Trigger / Internal Upgrade',
    'Grip / Stock / Furniture',
    'Bipod / Mount / Rail',
    'Other Accessory',
  ];

  function createEmptyVaultData() {
    return {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: {
        ownerLabel: '',
        valuationIntervalDays: 90,
        autoApplyValuationsOnLogin: true,
        autoLockMinutes: 15,
        maskSerialsByDefault: false,
        storageSetupDismissed: false,
        googleDriveSync: {
          enabled: false,
          clientId: '',
          accountEmail: '',
          autoPushOnSave: true,
        },
        githubSync: {
          enabled: false,
          owner: '',
          repo: '',
          branch: 'main',
          vaultPath: 'vault.enc.json',
          watchlistRepoOwner: '',
          watchlistRepoName: '',
          watchlistPath: 'data/valuation-watchlist.json',
          token: '',
          autoPushOnSave: false,
        },
      },
      firearms: [],
    };
  }

  function hasLocalVault() {
    return Boolean(safeStore.getItem(LOCAL_VAULT_KEY));
  }

  function getLocalEnvelope() {
    const raw = safeStore.getItem(LOCAL_VAULT_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_e) {
      return null;
    }
  }

  function saveLocalEnvelope(envelope) {
    safeStore.setItem(LOCAL_VAULT_KEY, JSON.stringify(envelope));
  }

  function clearLocalVault() {
    safeStore.removeItem(LOCAL_VAULT_KEY);
  }

  function getOpenVaultData() {
    const raw = safeStore.getItem(OPEN_VAULT_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_e) {
      return null;
    }
  }

  function saveOpenVaultData(vaultData) {
    safeStore.setItem(OPEN_VAULT_KEY, JSON.stringify(vaultData));
  }

  function clearOpenVaultData() {
    safeStore.removeItem(OPEN_VAULT_KEY);
  }

  function getSyncHint() {
    try {
      return JSON.parse(safeStore.getItem(SYNC_CONFIG_KEY) || 'null');
    } catch (_e) {
      return null;
    }
  }

  function saveSyncHint(meta) {
    // Only non-secret pointers (owner, repo, branch, vaultPath) are stored unencrypted
    const safe = {
      owner: meta.owner || '',
      repo: meta.repo || '',
      branch: meta.branch || 'main',
      vaultPath: meta.vaultPath || 'vault.enc.json',
    };
    safeStore.setItem(SYNC_CONFIG_KEY, JSON.stringify(safe));
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const clean = b64.replace(/\s/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  /**
   * Pulls a file from a GitHub repository (supports private repos via Fine-Grained PAT).
   */
  async function githubGetFile({ owner, repo, branch = 'main', path, token }) {
    if (!owner || !repo || !path) {
      throw new Error('GitHub owner, repository, and file path are required.');
    }
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }

    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}?ref=${encodeURIComponent(branch)}`;
    const resp = await fetch(url, { headers, cache: 'no-store' });

    if (resp.status === 404) {
      return { exists: false, sha: null, content: null };
    }
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(errBody.message || `GitHub API error (${resp.status})`);
    }
    const data = await resp.json();
    return {
      exists: true,
      sha: data.sha,
      content: base64ToUtf8(data.content || ''),
    };
  }

  /**
   * Creates or updates a file in a GitHub repository via Contents API.
   */
  async function githubPutFile({ owner, repo, branch = 'main', path, token, contentText, commitMessage }) {
    if (!owner || !repo || !path || !token) {
      throw new Error('GitHub owner, repository, path, and Personal Access Token are required to push.');
    }

    // Fetch current SHA if file exists
    const existing = await githubGetFile({ owner, repo, branch, path, token });

    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}`;
    const body = {
      message: commitMessage || `Update ${path} via Armory Ledger`,
      content: utf8ToBase64(contentText),
      branch,
    };
    if (existing.exists && existing.sha) {
      body.sha = existing.sha;
    }

    const resp = await fetch(url, {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token.trim()}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(errBody.message || `GitHub push failed (${resp.status})`);
    }
    return resp.json();
  }

  /**
   * Triggers browser file download.
   */
  function downloadTextFile(filename, text, mimeType = 'application/json') {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * Exports firearms inventory to RFC-4180 CSV.
   */
  function buildCsvExport(firearms, options = { maskSerials: false }) {
    const headers = [
      'Category',
      'Make',
      'Model',
      'Variant',
      'Caliber / Gauge',
      'Serial Number',
      'Status',
      'Condition',
      'Date of Purchase',
      'Purchased From / FFL',
      'Purchase Price',
      'Selling Price',
      'Date Sold',
      'Market Value',
      'Market Value Last Checked',
      'Next 90-Day Check',
      'Accessories Count',
      'Accessories Value',
      'Accessories List',
      'Total Configured Value',
      'Storage Location',
      'Round Count',
      'Comments',
    ];

    const esc = (val) => {
      const s = val == null ? '' : String(val);
      if (/[",\n\r]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const rows = firearms.map((f) => {
      const accs = Array.isArray(f.accessories) ? f.accessories : [];
      const accVal = accs.reduce((sum, a) => sum + (Number(a.value) || 0), 0);
      const accSummary = accs
        .map((a) => `${a.name}${a.value ? ` ($${Number(a.value).toFixed(0)})` : ''}`)
        .join('; ');
      const serial = options.maskSerials && f.serialNumber
        ? '••••-' + f.serialNumber.slice(-4)
        : f.serialNumber || '';
      const valStatus = global.VaultValuation.getValuationStatus(f);
      const configuredVal = (Number(f.marketValue) || 0) + accVal;

      return [
        f.category,
        f.make,
        f.model,
        f.variant,
        f.caliber,
        serial,
        f.status,
        f.condition,
        f.purchaseDate,
        f.purchasedFrom,
        f.purchasePrice !== '' && f.purchasePrice != null ? Number(f.purchasePrice).toFixed(2) : '',
        f.sellingPrice !== '' && f.sellingPrice != null ? Number(f.sellingPrice).toFixed(2) : '',
        f.soldDate,
        f.marketValue !== '' && f.marketValue != null ? Number(f.marketValue).toFixed(2) : '',
        f.marketValueLastChecked,
        valStatus.nextDueDate || '',
        accs.length,
        accVal.toFixed(2),
        accSummary,
        configuredVal.toFixed(2),
        f.storageLocation,
        f.roundCount,
        f.comments,
      ]
        .map(esc)
        .join(',');
    });

    return [headers.map(esc).join(','), ...rows].join('\r\n');
  }

  /**
   * Optional sample data generator so the user can test every workflow before entering real firearms.
   * All demo entries are tagged with isDemo: true for effortless one-click removal.
   */
  function createDemoFirearms() {
    const today = new Date();
    const isoOffset = (daysAgo) => new Date(today.getTime() - daysAgo * 86400000).toISOString().slice(0, 10);

    return [
      {
        id: 'demo_01',
        watchId: 'watch_demo_686',
        isDemo: true,
        category: 'Revolver',
        make: 'Smith & Wesson',
        model: 'Model 686 Plus',
        variant: '4" Stainless 7-Shot',
        caliber: '.357 Magnum / .38 Spl',
        barrelLength: '4.13"',
        finish: 'Satin Stainless',
        condition: 'Excellent (98%)',
        status: 'Owned',
        serialNumber: 'DEMO-SW6861',
        purchaseDate: '2022-05-14',
        purchasedFrom: 'Local FFL Dealer (Sample)',
        receiptRef: '4473-2022-0514',
        purchasePrice: 849,
        sellingPrice: '',
        soldDate: '',
        soldTo: '',
        marketValue: 965,
        marketValueLow: 880,
        marketValueHigh: 1050,
        marketValueLastChecked: isoOffset(96), // Intentionally overdue (>90 days) to demonstrate alert!
        marketValueSource: 'TrueGunValue & GunBroker Comps',
        valuationHistory: [
          { date: '2022-05-14', value: 849, source: 'Initial Purchase' },
          { date: '2024-06-01', value: 910, source: '90-Day Research' },
          { date: isoOffset(186), value: 940, source: '90-Day Research' },
          { date: isoOffset(96), value: 965, source: '90-Day Research' },
        ],
        accessories: [
          { id: 'acc_d1', name: 'Galco Combat Master Leather Holster', category: 'Holster / Sling / Case', value: 95, notes: 'Tan right-hand OWB' },
          { id: 'acc_d2', name: 'HKS 587-A Speedloaders (x3)', category: 'Magazine / Clip', value: 38, notes: '7-shot .357' },
        ],
        storageLocation: 'Primary Safe — Shelf B',
        roundCount: 420,
        comments: 'Sample demo entry. Factory walnut grips stored in original blue box; rubber Hogue grips currently installed.',
        photoDataUrl: '',
      },
      {
        id: 'demo_02',
        watchId: 'watch_demo_p365',
        isDemo: true,
        category: 'Handgun / Pistol',
        make: 'SIG Sauer',
        model: 'P365 XMacro Comp',
        variant: 'Optics Ready',
        caliber: '9mm Luger',
        barrelLength: '3.1"',
        finish: 'Nitron Black',
        condition: 'Excellent (98%)',
        status: 'Owned',
        serialNumber: 'DEMO-66B9042',
        purchaseDate: '2024-09-20',
        purchasedFrom: 'Sportsman Outdoors (Sample)',
        receiptRef: 'INV-88412',
        purchasePrice: 799,
        sellingPrice: '',
        soldDate: '',
        soldTo: '',
        marketValue: 760,
        marketValueLow: 690,
        marketValueHigh: 825,
        marketValueLastChecked: isoOffset(22),
        marketValueSource: '90-Day Automated Research',
        valuationHistory: [
          { date: '2024-09-20', value: 799, source: 'Initial Purchase' },
          { date: isoOffset(112), value: 775, source: '90-Day Research' },
          { date: isoOffset(22), value: 760, source: '90-Day Research' },
        ],
        accessories: [
          { id: 'acc_d3', name: 'Holosun EPS Carry MRS Green', category: 'Optic / Red Dot / Scope', value: 429, notes: 'Zeroed at 15 yards' },
          { id: 'acc_d4', name: 'Streamlight TLR-7 Sub', category: 'Weapon Light / Laser', value: 145, notes: '1913 rail clamp' },
          { id: 'acc_d5', name: 'Tenicor Certum3 IWB Holster', category: 'Holster / Sling / Case', value: 109, notes: 'DCC clips' },
        ],
        storageLocation: 'Quick-Access Bedside Vault',
        roundCount: 850,
        comments: 'Sample demo entry. Zeroed with 124gr HST defensive load. Includes 3x 17-round magazines.',
        photoDataUrl: '',
      },
      {
        id: 'demo_03',
        watchId: 'watch_demo_tikka',
        isDemo: true,
        category: 'Rifle (Bolt / Lever / Single-Shot)',
        make: 'Tikka',
        model: 'T3x Lite Stainless',
        variant: 'Fluted Bolt',
        caliber: '.308 Winchester',
        barrelLength: '22.4"',
        finish: 'Stainless / Synthetic',
        condition: 'Fine (95%)',
        status: 'Owned',
        serialNumber: 'DEMO-TK77109',
        purchaseDate: '2021-10-08',
        purchasedFrom: 'Scheels (Sample)',
        receiptRef: 'SCH-2021-409',
        purchasePrice: 879,
        sellingPrice: '',
        soldDate: '',
        soldTo: '',
        marketValue: 920,
        marketValueLow: 840,
        marketValueHigh: 990,
        marketValueLastChecked: isoOffset(81), // Due soon (within 14 days!)
        marketValueSource: 'TrueGunValue Market Check',
        valuationHistory: [
          { date: '2021-10-08', value: 879, source: 'Initial Purchase' },
          { date: '2023-10-10', value: 895, source: '90-Day Research' },
          { date: isoOffset(81), value: 920, source: '90-Day Research' },
        ],
        accessories: [
          { id: 'acc_d6', name: 'Leupold VX-3HD 3.5-10x40 CDS-ZL', category: 'Optic / Red Dot / Scope', value: 549, notes: 'Duplex reticle, 200yd zero' },
          { id: 'acc_d7', name: 'Talley Lightweight Rings', category: 'Bipod / Mount / Rail', value: 65, notes: 'Low 1-inch' },
        ],
        storageLocation: 'Primary Safe — Rack 2',
        roundCount: 165,
        comments: 'Sample demo entry. Sub-MOA groups with Federal Terminal Ascent 175gr.',
        photoDataUrl: '',
      },
      {
        id: 'demo_04',
        watchId: 'watch_demo_870',
        isDemo: true,
        category: 'Shotgun',
        make: 'Remington',
        model: '870 Wingmaster',
        variant: '28" Vent Rib',
        caliber: '12 Gauge',
        barrelLength: '28"',
        finish: 'High-Gloss Blued / Walnut',
        condition: 'Very Good (90%)',
        status: 'Owned',
        serialNumber: 'DEMO-W33819M',
        purchaseDate: '2018-03-11',
        purchasedFrom: 'Estate Transfer (Sample)',
        receiptRef: 'EST-2018-03',
        purchasePrice: 525,
        sellingPrice: '',
        soldDate: '',
        soldTo: '',
        marketValue: 740,
        marketValueLow: 650,
        marketValueHigh: 850,
        marketValueLastChecked: isoOffset(40),
        marketValueSource: 'GunBroker Completed Sales',
        valuationHistory: [
          { date: '2018-03-11', value: 525, source: 'Initial Purchase' },
          { date: '2022-03-15', value: 640, source: 'Manual Appraisal' },
          { date: isoOffset(40), value: 740, source: '90-Day Research' },
        ],
        accessories: [
          { id: 'acc_d8', name: 'RemChoke Set (IC / Mod / Full)', category: 'Other Accessory', value: 75, notes: 'With choke wrench' },
        ],
        storageLocation: 'Primary Safe — Rack 5',
        roundCount: 600,
        comments: 'Sample demo entry. Classic 1980s production Wingmaster with smooth action.',
        photoDataUrl: '',
      },
      {
        id: 'demo_05',
        watchId: 'watch_demo_g19',
        isDemo: true,
        category: 'Handgun / Pistol',
        make: 'Glock',
        model: '19 Gen 4',
        variant: 'Standard',
        caliber: '9mm Luger',
        barrelLength: '4.02"',
        finish: 'Matte Black',
        condition: 'Very Good (90%)',
        status: 'Sold / Disposed',
        serialNumber: 'DEMO-BXR4102',
        purchaseDate: '2019-06-15',
        purchasedFrom: 'Local FFL Dealer (Sample)',
        receiptRef: '4473-2019-0615',
        purchasePrice: 539,
        sellingPrice: 465,
        soldDate: '2024-08-30',
        soldTo: 'Private Transfer via FFL #1-23-45678',
        marketValue: 465,
        marketValueLow: 420,
        marketValueHigh: 500,
        marketValueLastChecked: '2024-08-30',
        marketValueSource: 'Realized Sale Price',
        valuationHistory: [
          { date: '2019-06-15', value: 539, source: 'Initial Purchase' },
          { date: '2024-08-30', value: 465, source: 'Sold / Disposed' },
        ],
        accessories: [],
        storageLocation: 'Disposed',
        roundCount: 1200,
        comments: 'Sample demo entry showing how sold firearms remain archived in your ledger with realized gain/loss and transfer records.',
        photoDataUrl: '',
      },
    ];
  }

  global.VaultStorage = {
    LOCAL_VAULT_KEY,
    OPEN_VAULT_KEY,
    THEME_KEY,
    safeStore,
    WEAPON_CATEGORIES,
    CONDITION_GRADES,
    OWNERSHIP_STATUSES,
    ACCESSORY_CATEGORIES,
    createEmptyVaultData,
    hasLocalVault,
    getLocalEnvelope,
    saveLocalEnvelope,
    clearLocalVault,
    getOpenVaultData,
    saveOpenVaultData,
    clearOpenVaultData,
    getSyncHint,
    saveSyncHint,
    githubGetFile,
    githubPutFile,
    downloadTextFile,
    buildCsvExport,
    createDemoFirearms,
  };
})(window);
