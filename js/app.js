/**
 * Armory Ledger — Main Application Controller
 * Manages vault lifecycle, encryption/decryption, inventory CRUD, 90-day valuations,
 * accessories roll-up, printable PDF insurance reports, and GitHub cloud sync.
 */
(function (global) {
  'use strict';

  const { VaultCrypto, VaultStorage, VaultValuation, VaultGoogleDrive } = global;

  const state = {
    unlocked: false,
    password: null,
    vault: null,
    activeTab: 'inventory',
    viewMode: 'table', // 'table' | 'cards'
    maskSerials: false,
    selectedFirearmId: null,
    pendingUpdates: [],
    lastAutoAppliedUpdates: [],
    hostedValuationsDoc: null,
    filters: {
      search: '',
      category: 'ALL',
      status: 'ACTIVE',
      sort: 'make-asc',
    },
    editingAccessories: [],
    editingPhotoDataUrl: '',
    idleTimer: null,
  };

  // =========================================================================
  // Utilities
  // =========================================================================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMoney(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '$0';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: num % 1 === 0 ? 0 : 2,
    }).format(num);
  }

  function formatMoneyPrecise(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '$0.00';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  }

  function formatDate(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr.length === 10 ? dateStr + 'T12:00:00' : dateStr);
    if (Number.isNaN(d.getTime())) return escapeHtml(dateStr);
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function displaySerial(serial) {
    if (!serial) return '—';
    if (!state.maskSerials) return serial;
    if (serial.length <= 4) return '••••';
    return '••••-' + serial.slice(-4);
  }

  function getAccessoriesTotal(firearm) {
    if (!Array.isArray(firearm.accessories)) return 0;
    return firearm.accessories.reduce((sum, a) => sum + (Number(a.value) || 0), 0);
  }

  function showToast(message, durationMs = 3400) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, durationMs);
  }

  function initTheme() {
    const saved = VaultStorage.safeStore.getItem(VaultStorage.THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    VaultStorage.safeStore.setItem(VaultStorage.THEME_KEY, theme);
    const icon = $('theme-icon');
    if (icon) {
      icon.innerHTML =
        theme === 'dark'
          ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
          : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }
  }

  // =========================================================================
  // Auto-Lock Idle Monitor
  // =========================================================================
  function resetIdleTimer() {
    if (state.idleTimer) clearTimeout(state.idleTimer);
    if (!state.unlocked || !state.vault || !state.password) return;
    const mins = Number(state.vault.settings?.autoLockMinutes ?? 15);
    if (mins <= 0) return;
    state.idleTimer = setTimeout(() => {
      lockVault('Vault auto-locked due to inactivity.');
    }, mins * 60 * 1000);
  }

  ['pointerdown', 'keydown', 'scroll'].forEach((evt) => {
    window.addEventListener(evt, resetIdleTimer, { passive: true });
  });

  // =========================================================================
  // Vault Encryption & Persistence
  // =========================================================================
  async function persistVault(options = { pushIfEnabled: true }) {
    if (!state.unlocked || !state.vault) return;
    state.vault.updatedAt = new Date().toISOString();

    const gh = state.vault.settings?.githubSync;
    if (gh?.owner && gh?.repo) {
      VaultStorage.saveSyncHint(gh);
    }

    // Concept Review / Open Mode (password deferred until concept approval)
    if (!state.password) {
      VaultStorage.saveOpenVaultData(state.vault);
      return;
    }

    // Password-Protected AES-256-GCM Mode
    const existingEnv = VaultStorage.getLocalEnvelope();
    const envelope = await VaultCrypto.encryptVault(
      state.vault,
      state.password,
      existingEnv?.salt || null
    );
    VaultStorage.saveLocalEnvelope(envelope);

    // Optional Google Drive auto-sync (ciphertext only)
    const gd = state.vault.settings?.googleDriveSync;
    const gdClientId = VaultGoogleDrive?.getConfiguredClientId(state.vault.settings);
    if (options.pushIfEnabled && gd?.enabled && gd?.autoPushOnSave && gdClientId && VaultGoogleDrive.isTokenValid()) {
      try {
        await VaultGoogleDrive.pushEncryptedVault(gdClientId, envelope);
        updateHeaderStatus(`Synced to Google Drive${gd.accountEmail ? ` (${gd.accountEmail})` : ''}`);
      } catch (err) {
        updateHeaderStatus('Local saved (Drive sync paused)');
        showToast('Saved locally. Google Drive sync error: ' + err.message, 5000);
      }
    }

    // Optional GitHub private repo auto-sync (ciphertext only)
    if (options.pushIfEnabled && gh?.enabled && gh?.autoPushOnSave && gh?.token && gh?.owner && gh?.repo) {
      try {
        await VaultStorage.githubPutFile({
          owner: gh.owner,
          repo: gh.repo,
          branch: gh.branch || 'main',
          path: gh.vaultPath || 'vault.enc.json',
          token: gh.token,
          contentText: JSON.stringify(envelope, null, 2),
          commitMessage: `Sync encrypted vault (${new Date().toISOString().slice(0, 16)}Z)`,
        });
        updateHeaderStatus('Synced with GitHub');
      } catch (err) {
        updateHeaderStatus('Local saved (GitHub sync failed)');
        showToast('Saved locally. GitHub sync error: ' + err.message, 5000);
      }
    }
  }

  function updateHeaderStatus(text) {
    const el = $('header-sync-status');
    if (el) el.textContent = text;
  }

  // =========================================================================
  // Gate Views (Setup / Unlock / GitHub Pull / Restore File)
  // =========================================================================
  function showGateView(mode) {
    $('vault-gate').classList.remove('hidden');
    $('app-shell').classList.add('hidden');
    $('gate-setup-view').classList.toggle('hidden', mode !== 'setup');
    $('gate-unlock-view').classList.toggle('hidden', mode !== 'unlock');
    $('gate-github-view').classList.toggle('hidden', mode !== 'github');

    $('setup-error').classList.add('hidden');
    $('unlock-error').classList.add('hidden');
    $('gh-gate-error').classList.add('hidden');

    if (mode === 'unlock') {
      const env = VaultStorage.getLocalEnvelope();
      $('gate-vault-timestamp').textContent = env?.updatedAt
        ? `Encrypted local vault last saved ${formatDate(env.updatedAt)}`
        : '';
      setTimeout(() => $('unlock-password')?.focus(), 50);
    } else if (mode === 'setup') {
      setTimeout(() => $('setup-password')?.focus(), 50);
    } else if (mode === 'github') {
      const hint = VaultStorage.getSyncHint();
      if (hint) {
        $('gh-gate-owner').value = hint.owner || '';
        $('gh-gate-repo').value = hint.repo || '';
        $('gh-gate-branch').value = hint.branch || 'main';
        $('gh-gate-path').value = hint.vaultPath || 'vault.enc.json';
      }
    }
  }

  async function enterUnlockedApp(vaultData, password = null) {
    state.vault = normalizeVaultData(vaultData);
    state.password = password;
    state.unlocked = true;
    state.maskSerials = Boolean(state.vault.settings?.maskSerialsByDefault);
    state.selectedFirearmId = null;

    $('vault-gate').classList.add('hidden');
    $('app-shell').classList.remove('hidden');

    // Clear password fields
    ['setup-password', 'setup-password-confirm', 'unlock-password', 'gh-gate-password'].forEach((id) => {
      const el = $(id);
      if (el) el.value = '';
    });

    resetIdleTimer();
    renderAll();
    await checkHostedValuations();
  }

  function normalizeVaultData(raw) {
    const base = VaultStorage.createEmptyVaultData();
    const merged = {
      ...base,
      ...raw,
      settings: {
        ...base.settings,
        ...(raw?.settings || {}),
        googleDriveSync: {
          ...base.settings.googleDriveSync,
          ...(raw?.settings?.googleDriveSync || {}),
        },
        githubSync: {
          ...base.settings.githubSync,
          ...(raw?.settings?.githubSync || {}),
        },
      },
      firearms: Array.isArray(raw?.firearms) ? raw.firearms : [],
    };
    return merged;
  }

  function lockVault(reasonMsg = 'Vault locked.') {
    state.unlocked = false;
    state.password = null;
    state.vault = null;
    state.selectedFirearmId = null;
    state.pendingUpdates = [];
    state.lastAutoAppliedUpdates = [];
    VaultGoogleDrive?.clearSessionToken();
    if (state.idleTimer) clearTimeout(state.idleTimer);
    closeDrawer();
    closeFirearmModal();
    closeSecondaryModal();
    showGateView(VaultStorage.hasLocalVault() ? 'unlock' : 'setup');
    if (reasonMsg) showToast(reasonMsg);
  }

  /**
   * Applies an array of valuation updates to the unlocked vault, appends each
   * snapshot to valuationHistory, resets the 90-day timer, and persists.
   */
  async function applyValuationUpdatesList(updates) {
    if (!state.vault || !Array.isArray(updates) || updates.length === 0) return [];
    const applied = [];
    updates.forEach((u) => {
      const f = state.vault.firearms.find((x) => x.id === u.firearmId);
      if (!f) return;
      f.marketValue = u.newValue;
      f.marketValueLow = u.lowValue;
      f.marketValueHigh = u.highValue;
      f.marketValueLastChecked = u.researchedAt;
      f.marketValueSource = u.source;
      if (!Array.isArray(f.valuationHistory)) f.valuationHistory = [];
      f.valuationHistory.push({ date: u.researchedAt, value: u.newValue, source: u.source });
      applied.push(u);
    });
    if (applied.length > 0) {
      await persistVault();
    }
    return applied;
  }

  async function checkHostedValuations() {
    if (window.location.protocol === 'file:') return;
    const doc = await VaultValuation.fetchHostedValuations();
    state.hostedValuationsDoc = doc;
    if (doc && state.vault) {
      const updates = VaultValuation.findPendingUpdates(state.vault.firearms, doc);
      if (updates.length > 0 && state.vault.settings?.autoApplyValuationsOnLogin !== false) {
        const applied = await applyValuationUpdatesList(updates);
        state.pendingUpdates = [];
        state.lastAutoAppliedUpdates = applied;
        renderAll();
        if (applied.length > 0) {
          showToast(`Automatically updated ${applied.length} market value${applied.length === 1 ? '' : 's'} on login.`);
        }
      } else {
        state.pendingUpdates = updates;
        renderPendingBanner();
        if (state.activeTab === 'valuations') renderValuationsView();
      }
    }
  }

  function openAutoAppliedSummaryModal() {
    const items = state.lastAutoAppliedUpdates;
    if (!items || items.length === 0) return;

    const rows = items
      .map(
        (u) => `
          <div class="accessory-row" style="align-items:flex-start;">
            <div>
              <div style="font-weight:600;font-size:0.88rem;">${escapeHtml(u.title)}</div>
              <div class="field-hint">${escapeHtml(u.source)} · ${formatDate(u.researchedAt)}</div>
              ${u.notes ? `<div class="field-hint">${escapeHtml(u.notes)}</div>` : ''}
            </div>
            <div style="text-align:right;" class="mono">
              <div style="font-size:0.78rem;color:var(--ink-muted);text-decoration:line-through;">${formatMoney(u.oldValue)}</div>
              <div style="font-weight:600;color:var(--status-ok);">${formatMoney(u.newValue)}</div>
            </div>
          </div>
        `
      )
      .join('');

    openSecondaryModal({
      title: '90-Day Market Values Updated on Login',
      wide: true,
      bodyHtml: `<p class="field-hint" style="margin-bottom:0.85rem;">The following firearms were automatically updated with fresh 90-day market values when you unlocked your vault. Previous values remain saved in each firearm's history chart.</p>${rows}`,
      footerHtml: `<button id="aa-close" type="button" class="btn btn-primary">Done</button>`,
      onMount: () => {
        $('aa-close').addEventListener('click', closeSecondaryModal);
      },
    });
  }

  // =========================================================================
  // Master Render Functions
  // =========================================================================
  function renderAll() {
    if (!state.unlocked || !state.vault) return;

    const hasPassword = Boolean(state.password);
    const ownerLabel = state.vault.settings?.ownerLabel?.trim();
    $('header-owner-label').textContent =
      ownerLabel || (hasPassword ? 'Encrypted Personal Vault' : 'Concept Review Mode');

    const gd = state.vault.settings?.googleDriveSync;
    const gh = state.vault.settings?.githubSync;
    const gdLinked = Boolean(gd?.enabled);
    const ghReady = Boolean(hasPassword && gh?.enabled && gh?.owner && gh?.repo && gh?.token);
    const syncQuickAvailable = Boolean(hasPassword && (gdLinked || ghReady));

    $('btn-sync-quick').classList.toggle('hidden', !syncQuickAvailable);
    const quickLabel = $('btn-sync-quick')?.querySelector('span');
    if (quickLabel) {
      quickLabel.textContent = gdLinked ? 'Sync Drive' : 'Sync GitHub';
    }
    $('btn-lock-vault').classList.toggle('hidden', !hasPassword);

    if (!hasPassword) {
      updateHeaderStatus('Password Lock Paused (Set Later)');
    } else if (gdLinked) {
      updateHeaderStatus(`Google Drive Sync${gd.accountEmail ? ': ' + gd.accountEmail : ''}`);
    } else if (ghReady) {
      updateHeaderStatus(`GitHub Sync: ${gh.owner}/${gh.repo}`);
    } else {
      updateHeaderStatus('Local AES-256 Vault');
    }

    $('mask-btn-label').textContent = state.maskSerials ? 'Reveal Serials' : 'Mask Serials';

    // Banners
    const hasDemo = state.vault.firearms.some((f) => f.isDemo);
    $('demo-banner').classList.toggle('hidden', !hasDemo);

    const showOnboard = !state.vault.settings?.storageSetupDismissed && !gdLinked && !ghReady;
    $('storage-onboarding-banner').classList.toggle('hidden', !showOnboard);

    const autoCount = state.lastAutoAppliedUpdates.length;
    $('auto-applied-banner').classList.toggle('hidden', autoCount === 0);
    if (autoCount > 0) {
      $('auto-applied-text').textContent = `${autoCount} firearm market value${autoCount === 1 ? '' : 's'} automatically updated upon login from your 90-day review.`;
    }

    renderSummaryMetrics();
    renderPendingBanner();
    renderActiveTab();
  }

  function renderPendingBanner() {
    const count = state.pendingUpdates.length;
    $('pending-updates-banner').classList.toggle('hidden', count === 0);
    if (count > 0) {
      $('pending-updates-text').textContent = `${count} automated 90-day market valuation update${count === 1 ? '' : 's'} available from GitHub Actions.`;
    }
  }

  function renderSummaryMetrics() {
    const firearms = state.vault.firearms;
    const interval = Number(state.vault.settings?.valuationIntervalDays || 90);

    const active = firearms.filter((f) => f.status !== 'Sold / Disposed');
    const sold = firearms.filter((f) => f.status === 'Sold / Disposed');
    const categories = new Set(active.map((f) => f.category)).size;

    const firearmsCost = active.reduce((s, f) => s + (Number(f.purchasePrice) || 0), 0);
    const accCost = active.reduce((s, f) => s + getAccessoriesTotal(f), 0);
    const totalCost = firearmsCost + accCost;

    const firearmsMarket = active.reduce((s, f) => s + (Number(f.marketValue) || Number(f.purchasePrice) || 0), 0);
    const totalMarket = firearmsMarket + accCost;
    const unrealized = totalMarket - totalCost;
    const unrealizedPct = totalCost > 0 ? (unrealized / totalCost) * 100 : 0;

    let overdue = 0;
    let dueSoon = 0;
    active.forEach((f) => {
      const st = VaultValuation.getValuationStatus(f, interval);
      if (st.state === 'overdue') overdue++;
      else if (st.state === 'due-soon') dueSoon++;
    });

    const totalAccessoriesCount = firearms.reduce(
      (s, f) => s + (Array.isArray(f.accessories) ? f.accessories.length : 0),
      0
    );

    $('metric-active-count').textContent = String(active.length);
    $('metric-active-sub').textContent = `${categories} ${categories === 1 ? 'category' : 'categories'} · ${sold.length} sold`;

    $('metric-cost-basis').textContent = formatMoney(totalCost);
    $('metric-cost-sub').textContent = `Firearms ${formatMoney(firearmsCost)} + Accessories ${formatMoney(accCost)}`;

    $('metric-market-value').textContent = formatMoney(totalMarket);
    const deltaClass = unrealized >= 0 ? 'delta-pos' : 'delta-neg';
    const sign = unrealized >= 0 ? '+' : '';
    $('metric-market-sub').innerHTML = `Equity: <span class="${deltaClass}">${sign}${formatMoney(unrealized)} (${sign}${unrealizedPct.toFixed(1)}%)</span>`;

    if (active.length === 0) {
      $('metric-val-health').textContent = 'Ready';
      $('metric-val-sub').textContent = '90-day schedule starts when firearms are added';
    } else if (overdue > 0) {
      $('metric-val-health').textContent = `${overdue} Overdue`;
      $('metric-val-health').style.color = 'var(--status-danger)';
      $('metric-val-sub').textContent = `${dueSoon} due within 14d · ${active.length - overdue - dueSoon} current`;
    } else if (dueSoon > 0) {
      $('metric-val-health').textContent = `${dueSoon} Due Soon`;
      $('metric-val-health').style.color = 'var(--status-warn)';
      $('metric-val-sub').textContent = `0 overdue · ${active.length - dueSoon} current`;
    } else {
      $('metric-val-health').textContent = 'Up to Date';
      $('metric-val-health').style.color = 'var(--status-ok)';
      $('metric-val-sub').textContent = `All ${active.length} active firearms within 90d cycle`;
    }

    // Tab counters
    $('tab-count-inventory').textContent = String(firearms.length);
    const dueBadge = $('tab-count-due');
    dueBadge.textContent = String(overdue + dueSoon);
    dueBadge.classList.toggle('alert', overdue + dueSoon > 0);
    $('tab-count-accessories').textContent = String(totalAccessoriesCount);
  }

  function renderActiveTab() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });
    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${state.activeTab}`);
    });

    if (state.activeTab === 'inventory') renderInventoryView();
    else if (state.activeTab === 'valuations') renderValuationsView();
    else if (state.activeTab === 'accessories') renderAccessoriesView();
    else if (state.activeTab === 'reports') renderReportsView();
    else if (state.activeTab === 'security') renderSecurityView();
  }

  // =========================================================================
  // TAB 1: INVENTORY LEDGER
  // =========================================================================
  function getFilteredFirearms() {
    const interval = Number(state.vault.settings?.valuationIntervalDays || 90);
    const q = state.filters.search.trim().toLowerCase();

    let list = state.vault.firearms.filter((f) => {
      if (state.filters.category !== 'ALL' && f.category !== state.filters.category) return false;
      if (state.filters.status === 'ACTIVE' && f.status === 'Sold / Disposed') return false;
      if (state.filters.status !== 'ALL' && state.filters.status !== 'ACTIVE' && f.status !== state.filters.status) {
        return false;
      }
      if (q) {
        const accText = (f.accessories || []).map((a) => `${a.name} ${a.notes || ''}`).join(' ');
        const haystack = [
          f.category,
          f.make,
          f.model,
          f.variant,
          f.caliber,
          f.serialNumber,
          f.purchasedFrom,
          f.storageLocation,
          f.comments,
          accText,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (state.filters.sort) {
        case 'purchase-desc':
          return String(b.purchaseDate || '').localeCompare(String(a.purchaseDate || ''));
        case 'market-desc':
          return (Number(b.marketValue) || 0) - (Number(a.marketValue) || 0);
        case 'cost-desc':
          return (Number(b.purchasePrice) || 0) - (Number(a.purchasePrice) || 0);
        case 'due-asc': {
          const da = VaultValuation.getValuationStatus(a, interval).daysRemaining ?? 9999;
          const db = VaultValuation.getValuationStatus(b, interval).daysRemaining ?? 9999;
          return da - db;
        }
        case 'make-asc':
        default:
          return `${a.make} ${a.model}`.localeCompare(`${b.make} ${b.model}`);
      }
    });

    return list;
  }

  function renderValuationBadge(valStatus) {
    if (valStatus.state === 'archived') {
      return '<span class="badge badge-neutral">Sold</span>';
    }
    if (valStatus.state === 'overdue') {
      return `<span class="badge badge-danger">${escapeHtml(valStatus.label)}</span>`;
    }
    if (valStatus.state === 'due-soon') {
      return `<span class="badge badge-warn">${escapeHtml(valStatus.label)}</span>`;
    }
    return `<span class="badge badge-ok">${escapeHtml(valStatus.label)}</span>`;
  }

  function shortCategoryLabel(cat) {
    const map = {
      'Handgun / Pistol': 'Handgun',
      'Rifle (Bolt / Lever / Single-Shot)': 'Bolt / Lever Rifle',
      'Modern Sporting Rifle (AR / Tactical)': 'MSR / Tactical',
      'Muzzleloader / Black Powder': 'Muzzleloader',
      'Antique / Curio & Relic (C&R)': 'Antique / C&R',
    };
    return map[cat] || cat;
  }

  function renderInventoryView() {
    const container = $('inventory-container');
    const allFirearms = state.vault.firearms;

    if (allFirearms.length === 0) {
      container.innerHTML = `
        <div class="panel">
          <div class="empty-state">
            <div class="empty-icon" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>
            </div>
            <h2>${state.password ? 'Your Encrypted Vault Is Ready' : 'Your Armory Ledger Is Ready'}</h2>
            <p>
              No firearms have been entered yet. Start building your permanent inventory ledger with weapon categorization, serial numbers, purchase &amp; selling prices, accessories, comments, and automated 90-day market valuation tracking.
            </p>
            <div class="empty-actions">
              <button id="btn-empty-add" type="button" class="btn btn-primary">+ Add First Firearm</button>
              <button id="btn-empty-load-demo" type="button" class="btn">Preview with Sample Collection</button>
            </div>
          </div>
        </div>
      `;
      $('btn-empty-add')?.addEventListener('click', () => openFirearmModal(null));
      $('btn-empty-load-demo')?.addEventListener('click', loadDemoCollection);
      return;
    }

    const filtered = getFilteredFirearms();
    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="panel">
          <div class="empty-state" style="padding:2.5rem 1.5rem;">
            <h2>No Matching Firearms</h2>
            <p>Adjust your search term, category, or status filter to see your inventory entries.</p>
            <button id="btn-clear-filters" type="button" class="btn">Clear Filters</button>
          </div>
        </div>
      `;
      $('btn-clear-filters')?.addEventListener('click', () => {
        state.filters = { search: '', category: 'ALL', status: 'ALL', sort: 'make-asc' };
        $('filter-search').value = '';
        $('filter-category').value = 'ALL';
        $('filter-status').value = 'ALL';
        $('filter-sort').value = 'make-asc';
        renderInventoryView();
      });
      return;
    }

    const interval = Number(state.vault.settings?.valuationIntervalDays || 90);

    if (state.viewMode === 'table') {
      const rows = filtered
        .map((f) => {
          const accVal = getAccessoriesTotal(f);
          const accCount = (f.accessories || []).length;
          const valStatus = VaultValuation.getValuationStatus(f, interval);
          const mkt = Number(f.marketValue) || 0;
          const cost = Number(f.purchasePrice) || 0;
          const diff = mkt - cost;
          const diffHtml =
            f.status === 'Sold / Disposed' && f.sellingPrice
              ? `<div class="firearm-cell-sub">Sold: ${formatMoney(f.sellingPrice)}</div>`
              : mkt > 0 && cost > 0
              ? `<div class="firearm-cell-sub ${diff >= 0 ? 'delta-pos' : 'delta-neg'}">${diff >= 0 ? '+' : ''}${formatMoney(diff)}</div>`
              : '';

          return `
            <tr data-open-id="${escapeHtml(f.id)}">
              <td>
                <div class="firearm-cell-title">
                  <span>${escapeHtml(f.make)} ${escapeHtml(f.model)}</span>
                  ${f.isDemo ? '<span class="badge badge-brass">Sample</span>' : ''}
                </div>
                <div class="firearm-cell-sub">${escapeHtml(f.caliber)}${f.variant ? ' · ' + escapeHtml(f.variant) : ''}</div>
              </td>
              <td><span class="badge badge-neutral" title="${escapeHtml(f.category)}">${escapeHtml(shortCategoryLabel(f.category))}</span></td>
              <td><span class="serial-chip">${escapeHtml(displaySerial(f.serialNumber))}</span></td>
              <td class="mono" style="font-size:0.82rem;white-space:nowrap;">${formatDate(f.purchaseDate)}</td>
              <td class="col-right mono">${f.purchasePrice !== '' && f.purchasePrice != null ? formatMoney(f.purchasePrice) : '—'}</td>
              <td class="col-right">
                <div class="mono" style="font-weight:600;">${mkt > 0 ? formatMoney(mkt) : '—'}</div>
                ${diffHtml}
              </td>
              <td>
                <div style="font-size:0.83rem;">${accCount} ${accCount === 1 ? 'item' : 'items'}</div>
                <div class="firearm-cell-sub mono">${accVal > 0 ? formatMoney(accVal) : '—'}</div>
              </td>
              <td>${renderValuationBadge(valStatus)}</td>
            </tr>
          `;
        })
        .join('');

      container.innerHTML = `
        <div class="panel">
          <div class="table-wrap">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>Firearm &amp; Caliber</th>
                  <th>Category</th>
                  <th>Serial Number</th>
                  <th>Purchased</th>
                  <th class="col-right">Purchase Price</th>
                  <th class="col-right">Market Value</th>
                  <th>Accessories</th>
                  <th>90-Day Valuation</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      const cards = filtered
        .map((f) => {
          const accVal = getAccessoriesTotal(f);
          const accCount = (f.accessories || []).length;
          const valStatus = VaultValuation.getValuationStatus(f, interval);
          return `
            <article class="firearm-card" data-open-id="${escapeHtml(f.id)}">
              <div class="card-top">
                <div>
                  <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.35rem;">
                    <span class="badge badge-neutral">${escapeHtml(shortCategoryLabel(f.category))}</span>
                    ${f.status !== 'Owned' ? `<span class="badge badge-info">${escapeHtml(f.status)}</span>` : ''}
                    ${f.isDemo ? '<span class="badge badge-brass">Sample</span>' : ''}
                  </div>
                  <h3 style="font-family:var(--font-serif);font-size:1.15rem;">${escapeHtml(f.make)} ${escapeHtml(f.model)}</h3>
                  <div class="firearm-cell-sub">${escapeHtml(f.caliber)}${f.variant ? ' · ' + escapeHtml(f.variant) : ''}</div>
                </div>
                ${renderValuationBadge(valStatus)}
              </div>

              <div>
                <span class="serial-chip">S/N: ${escapeHtml(displaySerial(f.serialNumber))}</span>
              </div>

              <div class="card-metrics">
                <div>
                  <div class="card-metric-label">Purchase</div>
                  <div class="card-metric-val mono">${f.purchasePrice ? formatMoney(f.purchasePrice) : '—'}</div>
                </div>
                <div>
                  <div class="card-metric-label">Market Val</div>
                  <div class="card-metric-val mono">${f.marketValue ? formatMoney(f.marketValue) : '—'}</div>
                </div>
                <div>
                  <div class="card-metric-label">Accessories</div>
                  <div class="card-metric-val mono">${accVal > 0 ? formatMoney(accVal) : '$0'}</div>
                </div>
              </div>

              ${
                f.comments
                  ? `<p class="field-hint" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(f.comments)}</p>`
                  : ''
              }

              <div class="card-footer">
                <span>Purchased ${formatDate(f.purchaseDate)}</span>
                <span>${accCount} ${accCount === 1 ? 'accessory' : 'accessories'}</span>
              </div>
            </article>
          `;
        })
        .join('');

      container.innerHTML = `<div class="cards-grid">${cards}</div>`;
    }

    container.querySelectorAll('[data-open-id]').forEach((el) => {
      el.addEventListener('click', () => openDrawer(el.dataset.openId));
    });
  }

  // =========================================================================
  // SLIDE-OVER DETAIL DRAWER
  // =========================================================================
  function openDrawer(firearmId) {
    const f = state.vault?.firearms.find((item) => item.id === firearmId);
    if (!f) return;
    state.selectedFirearmId = firearmId;

    const interval = Number(state.vault.settings?.valuationIntervalDays || 90);
    const valStatus = VaultValuation.getValuationStatus(f, interval);
    const accs = Array.isArray(f.accessories) ? f.accessories : [];
    const accVal = getAccessoriesTotal(f);
    const mkt = Number(f.marketValue) || 0;
    const cost = Number(f.purchasePrice) || 0;
    const totalConfigured = mkt + accVal;
    const gain = mkt - cost;
    const gainPct = cost > 0 ? (gain / cost) * 100 : 0;

    $('drawer-badges').innerHTML = `
      <span class="badge badge-neutral">${escapeHtml(f.category)}</span>
      <span class="badge ${f.status === 'Sold / Disposed' ? 'badge-info' : 'badge-ok'}">${escapeHtml(f.status)}</span>
      ${renderValuationBadge(valStatus)}
      ${f.isDemo ? '<span class="badge badge-brass">Sample</span>' : ''}
    `;

    $('drawer-title').textContent = `${f.make} ${f.model}`;
    $('drawer-subtitle').textContent = [f.variant, f.caliber, f.condition].filter(Boolean).join(' · ');

    const researchLinks = VaultValuation.buildResearchLinks(f)
      .map(
        (lnk) => `
          <a href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm" title="${escapeHtml(lnk.hint)}">
            ${escapeHtml(lnk.name)} ↗
          </a>
        `
      )
      .join('');

    const accHtml =
      accs.length === 0
        ? '<p class="field-hint">No accessories recorded for this firearm.</p>'
        : accs
            .map(
              (a) => `
                <div class="accessory-row">
                  <div>
                    <div style="font-size:0.87rem;font-weight:500;">${escapeHtml(a.name)}</div>
                    <div class="field-hint">${escapeHtml(a.category || 'Accessory')}${a.notes ? ' · ' + escapeHtml(a.notes) : ''}</div>
                  </div>
                  <div class="mono" style="font-size:0.86rem;font-weight:600;">${a.value ? formatMoney(a.value) : '—'}</div>
                </div>
              `
            )
            .join('');

    $('drawer-body').innerHTML = `
      ${f.photoDataUrl ? `<img src="${escapeHtml(f.photoDataUrl)}" alt="Photo of ${escapeHtml(f.make)} ${escapeHtml(f.model)}" class="photo-preview-img" />` : ''}

      <div class="financial-strip">
        <div>
          <div class="spec-label">Purchase Price</div>
          <div class="spec-val mono" style="font-size:1.1rem;">${cost ? formatMoneyPrecise(cost) : '—'}</div>
          <div class="field-hint">${formatDate(f.purchaseDate)}</div>
        </div>
        <div>
          <div class="spec-label">Current Market Value</div>
          <div class="spec-val mono" style="font-size:1.1rem;">${mkt ? formatMoneyPrecise(mkt) : '—'}</div>
          <div class="field-hint ${gain >= 0 ? 'delta-pos' : 'delta-neg'}">${cost && mkt ? `${gain >= 0 ? '+' : ''}${formatMoney(gain)} (${gainPct.toFixed(1)}%)` : 'Not priced yet'}</div>
        </div>
        <div>
          <div class="spec-label">${f.sellingPrice ? 'Selling Price' : 'Configured Value'}</div>
          <div class="spec-val mono" style="font-size:1.1rem;">${f.sellingPrice ? formatMoneyPrecise(f.sellingPrice) : formatMoneyPrecise(totalConfigured)}</div>
          <div class="field-hint">${f.sellingPrice ? (f.soldDate ? 'Sold ' + formatDate(f.soldDate) : 'Asking / Target') : 'Firearm + Accessories'}</div>
        </div>
      </div>

      <div>
        <div class="detail-section-title">Identification &amp; Specifications</div>
        <div class="spec-grid">
          <div class="spec-item">
            <span class="spec-label">Serial Number</span>
            <div style="display:flex;align-items:center;gap:0.4rem;">
              <span id="drawer-serial-val" class="serial-chip">${escapeHtml(displaySerial(f.serialNumber))}</span>
              ${
                state.maskSerials && f.serialNumber
                  ? `<button id="btn-drawer-reveal-sn" type="button" class="btn btn-ghost btn-sm">Reveal</button>`
                  : ''
              }
              ${
                f.serialNumber
                  ? `<button id="btn-drawer-copy-sn" type="button" class="btn btn-ghost btn-sm">Copy</button>`
                  : ''
              }
            </div>
          </div>
          <div class="spec-item">
            <span class="spec-label">Condition Grade</span>
            <span class="spec-val">${escapeHtml(f.condition || '—')}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">Barrel / Finish</span>
            <span class="spec-val">${escapeHtml([f.barrelLength, f.finish].filter(Boolean).join(' · ') || '—')}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">Storage Location</span>
            <span class="spec-val">${escapeHtml(f.storageLocation || '—')}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">Purchased From / FFL</span>
            <span class="spec-val">${escapeHtml(f.purchasedFrom || '—')}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">Receipt / 4473 Ref · Rounds</span>
            <span class="spec-val mono">${escapeHtml(f.receiptRef || '—')} · ${Number(f.roundCount || 0).toLocaleString()} rds</span>
          </div>
          ${
            f.soldTo || f.soldDate
              ? `<div class="spec-item" style="grid-column:1/-1;">
                  <span class="spec-label">Disposition / Transfer Record</span>
                  <span class="spec-val">${escapeHtml(f.soldTo || 'Disposed')} (${formatDate(f.soldDate)})</span>
                </div>`
              : ''
          }
        </div>
      </div>

      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.6rem;">
          <div class="detail-section-title" style="margin-bottom:0;">90-Day Market Valuation History</div>
          <button id="btn-drawer-quick-val" type="button" class="btn btn-sm">Log Market Check</button>
        </div>
        <div style="padding:0.9rem;border:1px solid var(--border-hairline);border-radius:var(--radius-sm);background:var(--bg-inset);margin-bottom:0.75rem;">
          <div style="display:flex;justify-content:space-between;font-size:0.8rem;color:var(--ink-secondary);margin-bottom:0.6rem;">
            <span>Last Checked: <strong>${formatDate(f.marketValueLastChecked)}</strong></span>
            <span>Next 90-Day Due: <strong>${formatDate(valStatus.nextDueDate)}</strong></span>
          </div>
          ${VaultValuation.renderHistoryChartSvg(f.valuationHistory, f.purchasePrice)}
          ${f.marketValueSource ? `<div class="field-hint" style="margin-top:0.5rem;">Source: ${escapeHtml(f.marketValueSource)}</div>` : ''}
        </div>
        <div class="field-hint" style="margin-bottom:0.45rem;">Direct Market Research Lookups:</div>
        <div class="research-links">${researchLinks}</div>
      </div>

      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.55rem;">
          <div class="detail-section-title" style="margin-bottom:0;">Accessories (${accs.length})</div>
          <span class="mono" style="font-size:0.84rem;font-weight:600;">Subtotal: ${formatMoney(accVal)}</span>
        </div>
        ${accHtml}
      </div>

      <div>
        <div class="detail-section-title">Comments &amp; Notes</div>
        <div style="padding:0.85rem;background:var(--bg-inset);border:1px solid var(--border-hairline);border-radius:var(--radius-sm);font-size:0.88rem;white-space:pre-wrap;line-height:1.55;">
          ${f.comments ? escapeHtml(f.comments) : '<span class="field-hint">No comments recorded.</span>'}
        </div>
      </div>
    `;

    $('drawer-footer').innerHTML = `
      <button id="btn-drawer-delete" type="button" class="btn btn-danger btn-sm">Delete Entry</button>
      <div style="display:flex;gap:0.5rem;">
        <button id="btn-drawer-edit" type="button" class="btn btn-primary btn-sm">Edit Firearm</button>
      </div>
    `;

    $('btn-drawer-reveal-sn')?.addEventListener('click', (e) => {
      $('drawer-serial-val').textContent = f.serialNumber;
      e.target.remove();
    });
    $('btn-drawer-copy-sn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(f.serialNumber);
        showToast('Serial number copied to clipboard.');
      } catch (_e) {
        showToast('Unable to copy to clipboard.');
      }
    });
    $('btn-drawer-quick-val')?.addEventListener('click', () => openQuickValuationModal(f.id));
    $('btn-drawer-edit')?.addEventListener('click', () => {
      closeDrawer();
      openFirearmModal(f.id);
    });
    $('btn-drawer-delete')?.addEventListener('click', () => confirmDeleteFirearm(f.id));

    $('detail-drawer-backdrop').classList.remove('hidden');
  }

  function closeDrawer() {
    $('detail-drawer-backdrop').classList.add('hidden');
    state.selectedFirearmId = null;
  }

  // =========================================================================
  // ADD / EDIT FIREARM MODAL
  // =========================================================================
  function openFirearmModal(firearmId = null) {
    const isEdit = Boolean(firearmId);
    const f = isEdit ? state.vault.firearms.find((x) => x.id === firearmId) : null;

    $('firearm-modal-title').textContent = isEdit ? `Edit ${f.make} ${f.model}` : 'Add Firearm to Vault';
    $('f-id').value = f ? f.id : '';
    $('f-category').value = f?.category || VaultStorage.WEAPON_CATEGORIES[0];
    $('f-status').value = f?.status || 'Owned';
    $('f-make').value = f?.make || '';
    $('f-model').value = f?.model || '';
    $('f-variant').value = f?.variant || '';
    $('f-caliber').value = f?.caliber || '';
    $('f-serial').value = f?.serialNumber || '';
    $('f-condition').value = f?.condition || 'Excellent (98%)';
    $('f-barrel').value = f?.barrelLength || '';
    $('f-finish').value = f?.finish || '';
    $('f-storage').value = f?.storageLocation || '';

    $('f-purchase-date').value = f?.purchaseDate || '';
    $('f-purchase-price').value = f?.purchasePrice ?? '';
    $('f-purchased-from').value = f?.purchasedFrom || '';

    $('f-market-value').value = f?.marketValue ?? '';
    $('f-market-checked').value = f?.marketValueLastChecked || new Date().toISOString().slice(0, 10);
    $('f-market-source').value = f?.marketValueSource || '';

    $('f-selling-price').value = f?.sellingPrice ?? '';
    $('f-sold-date').value = f?.soldDate || '';
    $('f-sold-to').value = f?.soldTo || '';

    $('f-receipt-ref').value = f?.receiptRef || '';
    $('f-round-count').value = f?.roundCount ?? '';
    $('f-comments').value = f?.comments || '';

    state.editingAccessories = f && Array.isArray(f.accessories)
      ? f.accessories.map((a) => ({ ...a }))
      : [];
    renderAccessoriesEditor();

    state.editingPhotoDataUrl = f?.photoDataUrl || '';
    $('f-photo').value = '';
    updatePhotoPreview();

    $('firearm-modal-backdrop').classList.remove('hidden');
    setTimeout(() => $('f-make').focus(), 60);
  }

  function closeFirearmModal() {
    $('firearm-modal-backdrop').classList.add('hidden');
  }

  function renderAccessoriesEditor() {
    const listEl = $('accessories-editor-list');
    if (state.editingAccessories.length === 0) {
      listEl.innerHTML = '<div class="field-hint" style="margin-bottom:0.5rem;">No accessories added yet. Click "+ Add Accessory" above to track optics, lights, holsters, or magazines.</div>';
      return;
    }

    const catOptions = VaultStorage.ACCESSORY_CATEGORIES.map(
      (c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`
    ).join('');

    listEl.innerHTML = state.editingAccessories
      .map(
        (acc, idx) => `
          <div class="accessory-editor-row" data-acc-idx="${idx}">
            <input type="text" class="input acc-name" placeholder="Accessory name" value="${escapeHtml(acc.name || '')}" />
            <select class="select acc-cat">${catOptions}</select>
            <input type="number" step="0.01" min="0" class="input mono acc-val" placeholder="Value ($)" value="${acc.value ?? ''}" />
            <input type="text" class="input acc-notes" placeholder="Notes / Serial" value="${escapeHtml(acc.notes || '')}" />
            <button type="button" class="btn btn-ghost btn-icon acc-remove" aria-label="Remove accessory" title="Remove">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        `
      )
      .join('');

    listEl.querySelectorAll('.accessory-editor-row').forEach((row) => {
      const idx = Number(row.dataset.accIdx);
      const sel = row.querySelector('.acc-cat');
      sel.value = state.editingAccessories[idx].category || VaultStorage.ACCESSORY_CATEGORIES[0];

      row.querySelector('.acc-name').addEventListener('input', (e) => {
        state.editingAccessories[idx].name = e.target.value;
      });
      sel.addEventListener('change', (e) => {
        state.editingAccessories[idx].category = e.target.value;
      });
      row.querySelector('.acc-val').addEventListener('input', (e) => {
        state.editingAccessories[idx].value = e.target.value === '' ? '' : Number(e.target.value);
      });
      row.querySelector('.acc-notes').addEventListener('input', (e) => {
        state.editingAccessories[idx].notes = e.target.value;
      });
      row.querySelector('.acc-remove').addEventListener('click', () => {
        state.editingAccessories.splice(idx, 1);
        renderAccessoriesEditor();
      });
    });
  }

  function updatePhotoPreview() {
    const img = $('f-photo-preview');
    const clearBtn = $('btn-clear-photo');
    if (state.editingPhotoDataUrl) {
      img.src = state.editingPhotoDataUrl;
      img.classList.remove('hidden');
      clearBtn.classList.remove('hidden');
    } else {
      img.src = '';
      img.classList.add('hidden');
      clearBtn.classList.add('hidden');
    }
  }

  async function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 760;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function handleSaveFirearm(e) {
    e.preventDefault();
    const existingId = $('f-id').value.trim();
    const existing = existingId ? state.vault.firearms.find((x) => x.id === existingId) : null;

    const serialVal = $('f-serial').value.trim();
    // Duplicate serial check warning
    const dup = state.vault.firearms.find(
      (x) => x.id !== existingId && x.serialNumber && x.serialNumber.toLowerCase() === serialVal.toLowerCase()
    );
    if (dup) {
      showToast(`Warning: Serial number "${serialVal}" already exists on ${dup.make} ${dup.model}. Saved anyway.`, 5000);
    }

    const marketValNum = $('f-market-value').value === '' ? '' : Number($('f-market-value').value);
    const checkedDate = $('f-market-checked').value || new Date().toISOString().slice(0, 10);
    const sourceVal = $('f-market-source').value.trim() || 'Manual Entry';

    const history = existing && Array.isArray(existing.valuationHistory) ? existing.valuationHistory.slice() : [];
    if (marketValNum !== '' && Number.isFinite(marketValNum)) {
      const lastEntry = history[history.length - 1];
      if (!lastEntry || Number(lastEntry.value) !== marketValNum || lastEntry.date !== checkedDate) {
        history.push({ date: checkedDate, value: marketValNum, source: sourceVal });
      }
    }

    const cleanAccessories = state.editingAccessories
      .filter((a) => a.name && a.name.trim())
      .map((a) => ({
        id: a.id || VaultCrypto.generateId('acc'),
        name: a.name.trim(),
        category: a.category || VaultStorage.ACCESSORY_CATEGORIES[0],
        value: a.value === '' || a.value == null ? '' : Number(a.value),
        notes: (a.notes || '').trim(),
      }));

    const record = {
      id: existing ? existing.id : VaultCrypto.generateId('fa'),
      watchId: existing?.watchId || VaultCrypto.generateId('w'),
      isDemo: false,
      category: $('f-category').value,
      status: $('f-status').value,
      make: $('f-make').value.trim(),
      model: $('f-model').value.trim(),
      variant: $('f-variant').value.trim(),
      caliber: $('f-caliber').value.trim(),
      serialNumber: serialVal,
      condition: $('f-condition').value,
      barrelLength: $('f-barrel').value.trim(),
      finish: $('f-finish').value.trim(),
      storageLocation: $('f-storage').value.trim(),
      purchaseDate: $('f-purchase-date').value,
      purchasePrice: $('f-purchase-price').value === '' ? '' : Number($('f-purchase-price').value),
      purchasedFrom: $('f-purchased-from').value.trim(),
      marketValue: marketValNum,
      marketValueLastChecked: marketValNum !== '' ? checkedDate : existing?.marketValueLastChecked || '',
      marketValueSource: sourceVal,
      valuationHistory: history,
      sellingPrice: $('f-selling-price').value === '' ? '' : Number($('f-selling-price').value),
      soldDate: $('f-sold-date').value,
      soldTo: $('f-sold-to').value.trim(),
      receiptRef: $('f-receipt-ref').value.trim(),
      roundCount: $('f-round-count').value === '' ? 0 : Number($('f-round-count').value),
      comments: $('f-comments').value.trim(),
      accessories: cleanAccessories,
      photoDataUrl: state.editingPhotoDataUrl || '',
      updatedAt: new Date().toISOString(),
    };

    if (existing) {
      const idx = state.vault.firearms.findIndex((x) => x.id === existing.id);
      state.vault.firearms[idx] = record;
    } else {
      state.vault.firearms.push(record);
    }

    await persistVault();
    closeFirearmModal();
    renderAll();
    showToast(
      existing
        ? state.password
          ? 'Firearm updated and re-encrypted.'
          : 'Firearm updated.'
        : state.password
        ? 'Firearm added to encrypted vault.'
        : 'Firearm added to ledger.'
    );
  }

  function confirmDeleteFirearm(firearmId) {
    const f = state.vault.firearms.find((x) => x.id === firearmId);
    if (!f) return;
    openSecondaryModal({
      title: 'Delete Firearm Entry',
      bodyHtml: `<p style="font-size:0.9rem;color:var(--ink-secondary);line-height:1.55;">Are you sure you want to permanently remove <strong>${escapeHtml(f.make)} ${escapeHtml(f.model)}</strong> (S/N: <span class="mono">${escapeHtml(displaySerial(f.serialNumber))}</span>) from your vault? Tip: If you sold this firearm, change its status to <strong>Sold / Disposed</strong> instead to keep a permanent transfer history.</p>`,
      footerHtml: `
        <button id="sec-cancel" type="button" class="btn">Cancel</button>
        <button id="sec-confirm-del" type="button" class="btn btn-danger">Permanently Delete</button>
      `,
      onMount: () => {
        $('sec-cancel').addEventListener('click', closeSecondaryModal);
        $('sec-confirm-del').addEventListener('click', async () => {
          state.vault.firearms = state.vault.firearms.filter((x) => x.id !== firearmId);
          await persistVault();
          closeSecondaryModal();
          closeDrawer();
          renderAll();
          showToast('Firearm deleted from vault.');
        });
      },
    });
  }

  // =========================================================================
  // TAB 2: 90-DAY VALUATIONS HUB
  // =========================================================================
  function renderValuationsView() {
    const container = $('valuations-container');
    const interval = Number(state.vault.settings?.valuationIntervalDays || 90);
    const active = state.vault.firearms.filter((f) => f.status !== 'Sold / Disposed');

    const sorted = active
      .map((f) => ({ f, st: VaultValuation.getValuationStatus(f, interval) }))
      .sort((a, b) => (a.st.daysRemaining ?? 9999) - (b.st.daysRemaining ?? 9999));

    const gh = state.vault.settings?.githubSync;
    const canPushWatchlist = Boolean(gh?.token && (gh.watchlistRepoName || gh.repo));

    const rowsHtml =
      sorted.length === 0
        ? `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--ink-muted);">Add active firearms to track their 90-day market valuation schedule.</td></tr>`
        : sorted
            .map(({ f, st }) => {
              const fillColor =
                st.state === 'overdue'
                  ? 'var(--status-danger)'
                  : st.state === 'due-soon'
                  ? 'var(--status-warn)'
                  : 'var(--status-ok)';
              const links = VaultValuation.buildResearchLinks(f).slice(0, 2);
              return `
                <tr>
                  <td>
                    <div class="firearm-cell-title">${escapeHtml(f.make)} ${escapeHtml(f.model)}</div>
                    <div class="firearm-cell-sub">${escapeHtml(f.caliber)} · ${escapeHtml(f.condition || 'Standard')}</div>
                  </td>
                  <td class="col-right mono" style="font-weight:600;">${f.marketValue ? formatMoney(f.marketValue) : '—'}</td>
                  <td class="mono" style="font-size:0.82rem;">${formatDate(f.marketValueLastChecked)}</td>
                  <td class="mono" style="font-size:0.82rem;">${formatDate(st.nextDueDate)}</td>
                  <td>
                    <div style="display:flex;align-items:center;gap:0.55rem;">
                      <span class="cycle-track"><span class="cycle-fill" style="width:${st.progressPct}%;background:${fillColor};"></span></span>
                      ${renderValuationBadge(st)}
                    </div>
                  </td>
                  <td class="col-right">
                    <div style="display:inline-flex;gap:0.35rem;flex-wrap:wrap;justify-content:flex-end;">
                      ${links.map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">${escapeHtml(l.name.split(' ')[0])} ↗</a>`).join('')}
                      <button type="button" class="btn btn-sm" data-quick-val-id="${escapeHtml(f.id)}">Update Value</button>
                    </div>
                  </td>
                </tr>
              `;
            })
            .join('');

    container.innerHTML = `
      <div class="stack">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Automated 90-Day Background Valuation Process</h2>
              <p class="panel-subtitle">Privacy-safe GitHub Actions pipeline researches market values every 90 days without ever seeing your serial numbers or private vault.</p>
            </div>
            <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
              <button id="btn-export-watchlist" type="button" class="btn btn-sm">Download Watchlist JSON</button>
              ${canPushWatchlist ? '<button id="btn-push-watchlist-gh" type="button" class="btn btn-primary btn-sm">Push Watchlist to GitHub</button>' : ''}
              <button id="btn-import-valuations-json" type="button" class="btn btn-sm">Import Valuations File</button>
              <input id="input-import-valuations" type="file" accept=".json" class="hidden" />
            </div>
          </div>
          <div class="panel-body">
            <ol class="step-list">
              <li class="step-item">
                <span class="step-num">1</span>
                <div><strong>Zero-PII Watchlist Sync:</strong> Export or push <code class="mono">data/valuation-watchlist.json</code> containing <em>only</em> anonymous watch IDs, Make, Model, Caliber, and NRA Condition Grade. Serial numbers, prices, and notes stay strictly inside your AES-256 vault.</div>
              </li>
              <li class="step-item">
                <span class="step-num">2</span>
                <div><strong>90-Day GitHub Actions Background Job:</strong> The included workflow (<code class="mono">.github/workflows/market-valuation-90day.yml</code>) automatically checks every item whose last research date is ≥ 90 days old, queries configured valuation sources (Gemini/OpenAI grounded search or market references), and commits updated figures to <code class="mono">data/market-valuations.json</code>.</div>
              </li>
              <li class="step-item">
                <span class="step-num">3</span>
                <div><strong>Automatic Update on Login:</strong> Next time you unlock Armory Ledger after a 90-day refresh, updated market values apply automatically to your firearms (preserving previous prices in each firearm's history chart) and display a brief summary of what changed.</div>
              </li>
            </ol>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Collection 90-Day Valuation Schedule</h2>
              <p class="panel-subtitle">Sorted by most urgent research date first.</p>
            </div>
            ${
              state.pendingUpdates.length > 0
                ? `<button id="btn-val-tab-apply" type="button" class="btn btn-primary btn-sm">Review ${state.pendingUpdates.length} Pending Updates</button>`
                : ''
            }
          </div>
          <div class="table-wrap">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>Firearm</th>
                  <th class="col-right">Current Value</th>
                  <th>Last Researched</th>
                  <th>Next Due (+90d)</th>
                  <th>Cycle Status</th>
                  <th class="col-right">Actions</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    $('btn-export-watchlist')?.addEventListener('click', () => {
      const wl = VaultValuation.buildPrivacySafeWatchlist(state.vault.firearms, interval);
      VaultStorage.downloadTextFile('valuation-watchlist.json', JSON.stringify(wl, null, 2));
      showToast(`Exported privacy-safe watchlist (${wl.items.length} firearms, zero serial numbers).`);
    });

    $('btn-push-watchlist-gh')?.addEventListener('click', pushWatchlistToGitHub);

    $('btn-import-valuations-json')?.addEventListener('click', () => $('input-import-valuations').click());
    $('input-import-valuations')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const doc = JSON.parse(await file.text());
        state.pendingUpdates = VaultValuation.findPendingUpdates(state.vault.firearms, doc);
        renderPendingBanner();
        if (state.pendingUpdates.length > 0) {
          openReviewPendingUpdatesModal();
        } else {
          showToast('No newer valuation updates found matching your active firearms.');
        }
      } catch (_err) {
        showToast('Invalid market-valuations.json file.');
      }
      e.target.value = '';
    });

    $('btn-val-tab-apply')?.addEventListener('click', openReviewPendingUpdatesModal);

    container.querySelectorAll('[data-quick-val-id]').forEach((btn) => {
      btn.addEventListener('click', () => openQuickValuationModal(btn.dataset.quickValId));
    });
  }

  function openQuickValuationModal(firearmId) {
    const f = state.vault.firearms.find((x) => x.id === firearmId);
    if (!f) return;
    const today = new Date().toISOString().slice(0, 10);

    openSecondaryModal({
      title: `Log Market Valuation`,
      bodyHtml: `
        <p class="field-hint" style="margin-bottom:1rem;"><strong>${escapeHtml(f.make)} ${escapeHtml(f.model)}</strong> (${escapeHtml(f.caliber)})</p>
        <div class="vault-form">
          <div class="field-group">
            <label class="field-label" for="qv-value">Updated Market Value ($)</label>
            <input id="qv-value" type="number" step="0.01" min="0" class="input mono" value="${f.marketValue ?? ''}" required />
          </div>
          <div class="field-group">
            <label class="field-label" for="qv-date">Research Date</label>
            <input id="qv-date" type="date" class="input mono" value="${today}" required />
            <span class="field-hint">Resets the 90-day cycle automatically from this date.</span>
          </div>
          <div class="field-group">
            <label class="field-label" for="qv-source">Source / Basis</label>
            <input id="qv-source" type="text" class="input" value="${escapeHtml(f.marketValueSource || 'TrueGunValue / GunBroker Completed')}" />
          </div>
        </div>
      `,
      footerHtml: `
        <button id="qv-cancel" type="button" class="btn">Cancel</button>
        <button id="qv-save" type="button" class="btn btn-primary">Save Valuation</button>
      `,
      onMount: () => {
        $('qv-cancel').addEventListener('click', closeSecondaryModal);
        $('qv-save').addEventListener('click', async () => {
          const val = Number($('qv-value').value);
          const date = $('qv-date').value || today;
          const source = $('qv-source').value.trim() || 'Manual Check';
          if (!Number.isFinite(val) || val < 0) {
            showToast('Enter a valid dollar amount.');
            return;
          }
          f.marketValue = val;
          f.marketValueLastChecked = date;
          f.marketValueSource = source;
          if (!Array.isArray(f.valuationHistory)) f.valuationHistory = [];
          f.valuationHistory.push({ date, value: val, source });
          await persistVault();
          closeSecondaryModal();
          renderAll();
          if (state.selectedFirearmId === f.id) openDrawer(f.id);
          showToast('Market value updated and next 90-day check scheduled.');
        });
      },
    });
  }

  function openReviewPendingUpdatesModal() {
    if (state.pendingUpdates.length === 0) return;

    const rows = state.pendingUpdates
      .map(
        (u, idx) => `
          <div class="accessory-row" style="align-items:flex-start;">
            <label style="display:flex;gap:0.65rem;align-items:flex-start;cursor:pointer;flex:1;">
              <input type="checkbox" class="pending-upd-chk" data-idx="${idx}" checked style="margin-top:3px;" />
              <div>
                <div style="font-weight:600;font-size:0.88rem;">${escapeHtml(u.title)}</div>
                <div class="field-hint">Source: ${escapeHtml(u.source)} · ${formatDate(u.researchedAt)} (${escapeHtml(u.confidence)} confidence)</div>
                ${u.notes ? `<div class="field-hint">${escapeHtml(u.notes)}</div>` : ''}
              </div>
            </label>
            <div style="text-align:right;" class="mono">
              <div style="font-size:0.78rem;color:var(--ink-muted);text-decoration:line-through;">${formatMoney(u.oldValue)}</div>
              <div style="font-weight:600;color:var(--accent-brass);">${formatMoney(u.newValue)}</div>
            </div>
          </div>
        `
      )
      .join('');

    openSecondaryModal({
      title: 'Apply 90-Day Market Valuation Updates',
      wide: true,
      bodyHtml: `<p class="field-hint" style="margin-bottom:0.85rem;">Select the researched market values you want to apply to your encrypted vault. Previous values remain preserved in each firearm's valuation history.</p>${rows}`,
      footerHtml: `
        <button id="pu-cancel" type="button" class="btn">Later</button>
        <button id="pu-apply" type="button" class="btn btn-primary">Apply Selected Updates</button>
      `,
      onMount: () => {
        $('pu-cancel').addEventListener('click', closeSecondaryModal);
        $('pu-apply').addEventListener('click', async () => {
          const checks = Array.from(document.querySelectorAll('.pending-upd-chk:checked'));
          let applied = 0;
          checks.forEach((chk) => {
            const u = state.pendingUpdates[Number(chk.dataset.idx)];
            const f = state.vault.firearms.find((x) => x.id === u.firearmId);
            if (!f) return;
            f.marketValue = u.newValue;
            f.marketValueLow = u.lowValue;
            f.marketValueHigh = u.highValue;
            f.marketValueLastChecked = u.researchedAt;
            f.marketValueSource = u.source;
            if (!Array.isArray(f.valuationHistory)) f.valuationHistory = [];
            f.valuationHistory.push({ date: u.researchedAt, value: u.newValue, source: u.source });
            applied++;
          });
          state.pendingUpdates = [];
          await persistVault();
          closeSecondaryModal();
          renderAll();
          showToast(`Applied ${applied} market valuation update${applied === 1 ? '' : 's'}.`);
        });
      },
    });
  }

  // =========================================================================
  // TAB 3: ACCESSORIES & GEAR ROLL-UP
  // =========================================================================
  function renderAccessoriesView() {
    const container = $('accessories-container');
    const items = [];
    state.vault.firearms.forEach((f) => {
      (f.accessories || []).forEach((a) => {
        items.push({ ...a, firearmId: f.id, firearmName: `${f.make} ${f.model}`, firearmStatus: f.status });
      });
    });

    const totalVal = items.reduce((s, a) => s + (Number(a.value) || 0), 0);

    const rows =
      items.length === 0
        ? `<tr><td colspan="5" style="text-align:center;padding:2.5rem;color:var(--ink-muted);">No accessories recorded yet. Add optics, lights, holsters, slings, or suppressors inside any firearm entry.</td></tr>`
        : items
            .map(
              (a) => `
                <tr data-open-id="${escapeHtml(a.firearmId)}">
                  <td style="font-weight:500;">${escapeHtml(a.name)}</td>
                  <td><span class="badge badge-neutral">${escapeHtml(a.category || 'Accessory')}</span></td>
                  <td>${escapeHtml(a.firearmName)}</td>
                  <td class="field-hint">${escapeHtml(a.notes || '—')}</td>
                  <td class="col-right mono" style="font-weight:600;">${a.value ? formatMoney(a.value) : '—'}</td>
                </tr>
              `
            )
            .join('');

    container.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Accessories &amp; Mounted Gear Ledger</h2>
            <p class="panel-subtitle">${items.length} tracked accessories across your collection · Combined value: <strong class="mono">${formatMoney(totalVal)}</strong></p>
          </div>
        </div>
        <div class="table-wrap">
          <table class="ledger-table">
            <thead>
              <tr>
                <th>Accessory</th>
                <th>Category</th>
                <th>Assigned Firearm</th>
                <th>Notes / Serial</th>
                <th class="col-right">Value</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-open-id]').forEach((row) => {
      row.addEventListener('click', () => openDrawer(row.dataset.openId));
    });
  }

  // =========================================================================
  // TAB 4: INSURANCE & REPORTS
  // =========================================================================
  function renderReportsView() {
    const container = $('reports-container');
    const firearms = state.vault.firearms;
    const active = firearms.filter((f) => f.status !== 'Sold / Disposed');
    const sold = firearms.filter((f) => f.status === 'Sold / Disposed');

    // Category Breakdown
    const byCat = {};
    let totalActiveVal = 0;
    active.forEach((f) => {
      const val = (Number(f.marketValue) || Number(f.purchasePrice) || 0) + getAccessoriesTotal(f);
      totalActiveVal += val;
      if (!byCat[f.category]) byCat[f.category] = { count: 0, value: 0 };
      byCat[f.category].count++;
      byCat[f.category].value += val;
    });

    const catEntries = Object.entries(byCat).sort((a, b) => b[1].value - a[1].value);
    const barsHtml =
      catEntries.length === 0
        ? '<p class="field-hint">Add firearms to see your collection breakdown by category.</p>'
        : catEntries
            .map(([cat, info]) => {
              const pct = totalActiveVal > 0 ? Math.round((info.value / totalActiveVal) * 100) : 0;
              return `
                <div class="bar-row">
                  <div class="bar-meta">
                    <span><strong>${escapeHtml(cat)}</strong> (${info.count})</span>
                    <span class="mono">${formatMoney(info.value)} (${pct}%)</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
                </div>
              `;
            })
            .join('');

    const soldRows =
      sold.length === 0
        ? `<tr><td colspan="6" style="text-align:center;padding:1.75rem;color:var(--ink-muted);">No sold or disposed firearms recorded.</td></tr>`
        : sold
            .map((f) => {
              const buy = Number(f.purchasePrice) || 0;
              const sell = Number(f.sellingPrice) || 0;
              const net = sell - buy;
              return `
                <tr data-open-id="${escapeHtml(f.id)}">
                  <td style="font-weight:500;">${escapeHtml(f.make)} ${escapeHtml(f.model)}</td>
                  <td class="mono" style="font-size:0.82rem;">${escapeHtml(displaySerial(f.serialNumber))}</td>
                  <td class="mono" style="font-size:0.82rem;">${formatDate(f.soldDate)}</td>
                  <td class="col-right mono">${formatMoney(buy)}</td>
                  <td class="col-right mono">${formatMoney(sell)}</td>
                  <td class="col-right mono ${net >= 0 ? 'delta-pos' : 'delta-neg'}">${net >= 0 ? '+' : ''}${formatMoney(net)}</td>
                </tr>
              `;
            })
            .join('');

    container.innerHTML = `
      <div class="stack">
        <div class="grid-2">
          <div class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Insurance &amp; Estate PDF Schedule</h2>
                <p class="panel-subtitle">Generates a clean printable ledger for insurers, estate attorneys, or offline safe deposit storage.</p>
              </div>
            </div>
            <div class="panel-body stack" style="gap:0.9rem;">
              <label style="display:flex;align-items:center;gap:0.55rem;font-size:0.88rem;cursor:pointer;">
                <input id="rep-include-serials" type="checkbox" checked />
                <span>Include full unmasked serial numbers</span>
              </label>
              <label style="display:flex;align-items:center;gap:0.55rem;font-size:0.88rem;cursor:pointer;">
                <input id="rep-include-accessories" type="checkbox" checked />
                <span>Include itemized accessories &amp; values</span>
              </label>
              <label style="display:flex;align-items:center;gap:0.55rem;font-size:0.88rem;cursor:pointer;">
                <input id="rep-include-sold" type="checkbox" />
                <span>Include sold / disposed firearms history</span>
              </label>
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;padding-top:0.35rem;">
                <button id="btn-print-insurance" type="button" class="btn btn-primary">Print / Save Insurance PDF</button>
                <button id="btn-export-csv" type="button" class="btn">Export CSV Spreadsheet</button>
                <button id="btn-export-csv-masked" type="button" class="btn">Export Redacted CSV</button>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Value by Weapon Category</h2>
                <p class="panel-subtitle">Includes firearm market value + mounted accessories.</p>
              </div>
            </div>
            <div class="panel-body">${barsHtml}</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Disposed &amp; Sold Firearms Ledger</h2>
              <p class="panel-subtitle">Permanent audit trail of selling prices, dates sold, and realized gain/loss.</p>
            </div>
          </div>
          <div class="table-wrap">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>Firearm</th>
                  <th>Serial Number</th>
                  <th>Date Sold</th>
                  <th class="col-right">Purchase Price</th>
                  <th class="col-right">Selling Price</th>
                  <th class="col-right">Realized Net</th>
                </tr>
              </thead>
              <tbody>${soldRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    $('btn-print-insurance')?.addEventListener('click', printInsuranceReport);
    $('btn-export-csv')?.addEventListener('click', () => {
      const csv = VaultStorage.buildCsvExport(state.vault.firearms, { maskSerials: false });
      VaultStorage.downloadTextFile(`armory-ledger-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
      showToast('Exported CSV spreadsheet.');
    });
    $('btn-export-csv-masked')?.addEventListener('click', () => {
      const csv = VaultStorage.buildCsvExport(state.vault.firearms, { maskSerials: true });
      VaultStorage.downloadTextFile(`armory-ledger-redacted-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
      showToast('Exported CSV with redacted serial numbers.');
    });
    container.querySelectorAll('[data-open-id]').forEach((row) => {
      row.addEventListener('click', () => openDrawer(row.dataset.openId));
    });
  }

  function printInsuranceReport() {
    const includeSerials = $('rep-include-serials')?.checked ?? true;
    const includeAccs = $('rep-include-accessories')?.checked ?? true;
    const includeSold = $('rep-include-sold')?.checked ?? false;

    const list = state.vault.firearms.filter((f) => includeSold || f.status !== 'Sold / Disposed');
    const totalCost = list.reduce((s, f) => s + (Number(f.purchasePrice) || 0), 0);
    const totalMkt = list.reduce((s, f) => s + (Number(f.marketValue) || Number(f.purchasePrice) || 0), 0);
    const totalAcc = list.reduce((s, f) => s + getAccessoriesTotal(f), 0);

    const rows = list
      .map((f) => {
        const sn = includeSerials ? f.serialNumber || '—' : f.serialNumber ? '••••-' + f.serialNumber.slice(-4) : '—';
        const accs = Array.isArray(f.accessories) ? f.accessories : [];
        const accCell =
          includeAccs && accs.length > 0
            ? accs.map((a) => `${escapeHtml(a.name)} (${a.value ? formatMoney(a.value) : '$0'})`).join('<br/>')
            : '—';
        return `
          <tr>
            <td><strong>${escapeHtml(f.make)} ${escapeHtml(f.model)}</strong><br/><small>${escapeHtml(f.category)} · ${escapeHtml(f.caliber)} · ${escapeHtml(f.condition || '')}</small></td>
            <td class="mono">${escapeHtml(sn)}</td>
            <td>${formatDate(f.purchaseDate)}<br/><small>${escapeHtml(f.purchasedFrom || '')}</small></td>
            <td class="mono">${f.purchasePrice ? formatMoney(f.purchasePrice) : '—'}</td>
            <td class="mono">${f.marketValue ? formatMoney(f.marketValue) : '—'}<br/><small>${formatDate(f.marketValueLastChecked)}</small></td>
            ${includeAccs ? `<td>${accCell}</td>` : ''}
            <td>${escapeHtml(f.comments || '—')}</td>
          </tr>
        `;
      })
      .join('');

    $('print-report-root').innerHTML = `
      <div class="print-header">
        <div>
          <h1>Armory Ledger — Firearms Valuation &amp; Insurance Schedule</h1>
          <div>${escapeHtml(state.vault.settings?.ownerLabel || 'Private Collection Inventory')}</div>
        </div>
        <div style="text-align:right;font-size:9.5pt;">
          <div>Generated: ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</div>
          <div>Serial Numbers: ${includeSerials ? 'Unmasked (Confidential)' : 'Redacted'}</div>
        </div>
      </div>

      <div class="print-summary-grid">
        <div><small>Items Listed</small><br/><strong>${list.length}</strong></div>
        <div><small>Firearm Cost Basis</small><br/><strong>${formatMoney(totalCost)}</strong></div>
        <div><small>Firearm Market Value</small><br/><strong>${formatMoney(totalMkt)}</strong></div>
        <div><small>Total Insured Value (+Acc.)</small><br/><strong>${formatMoney(totalMkt + (includeAccs ? totalAcc : 0))}</strong></div>
      </div>

      <table class="print-table">
        <thead>
          <tr>
            <th>Firearm &amp; Details</th>
            <th>Serial Number</th>
            <th>Acquired</th>
            <th>Purchase</th>
            <th>Market Value</th>
            ${includeAccs ? '<th>Accessories</th>' : ''}
            <th>Comments</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>

      <div class="print-footer">
        Confidential personal property schedule generated locally by Armory Ledger. Keep printed copies in a locked safe or with your insurance broker / estate plan.
      </div>
    `;

    window.print();
  }

  // =========================================================================
  // TAB 5: VAULT SECURITY, PASSWORD & GITHUB SYNC
  // =========================================================================
  function renderSecurityView() {
    const container = $('security-container');
    const s = state.vault.settings;
    const gh = s.githubSync;
    const hasDemo = state.vault.firearms.some((f) => f.isDemo);
    const hasPassword = Boolean(state.password);
    const cryptoReady = VaultCrypto.isCryptoAvailable();

    const passwordPanelHtml = hasPassword
      ? `
          <div class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Master Password Protection (Active)</h2>
                <p class="panel-subtitle">Your vault is encrypted with AES-256-GCM (600,000 PBKDF2-SHA256 iterations).</p>
              </div>
              <span class="badge badge-ok">Protected</span>
            </div>
            <form id="form-change-password" class="panel-body vault-form" autocomplete="off">
              <div class="field-group">
                <label class="field-label" for="pw-current">Current Master Password</label>
                <input id="pw-current" type="password" class="input" required />
              </div>
              <div class="field-group">
                <label class="field-label" for="pw-new">New Master Password</label>
                <input id="pw-new" type="password" class="input" minlength="8" required />
              </div>
              <div class="field-group">
                <label class="field-label" for="pw-confirm">Confirm New Password</label>
                <input id="pw-confirm" type="password" class="input" minlength="8" required />
              </div>
              <div id="pw-change-msg" class="alert-inline hidden"></div>
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                <button type="submit" class="btn btn-primary">Update &amp; Re-Encrypt Vault</button>
                <button id="btn-disable-password" type="button" class="btn btn-danger">Pause Password Lock</button>
              </div>
            </form>
          </div>
        `
      : `
          <div class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Master Password Protection (Paused for Review)</h2>
                <p class="panel-subtitle">Open access is enabled while reviewing the concept. Set your password anytime once approved.</p>
              </div>
              <span class="badge badge-warn">Not Set Yet</span>
            </div>
            <form id="form-enable-password" class="panel-body vault-form" autocomplete="off">
              ${
                !cryptoReady
                  ? `<div class="alert-inline alert-info">
                      <span><strong>Local File Preview Note:</strong> Your browser disables Web Crypto encryption on local <code class="mono">file://</code> pages. Once hosted on HTTPS (GitHub Pages), setting a password here enables full AES-256-GCM encryption automatically.</span>
                    </div>`
                  : `<div class="alert-inline alert-info">
                      <span>No password is required right now. When you are ready to lock your vault and encrypt all serial numbers, set your master password below.</span>
                    </div>`
              }
              <div class="field-group">
                <label class="field-label" for="pw-enable-new">Choose Master Password</label>
                <input id="pw-enable-new" type="password" class="input" placeholder="Minimum 8 characters" minlength="8" required ${!cryptoReady ? 'disabled' : ''} />
              </div>
              <div class="field-group">
                <label class="field-label" for="pw-enable-confirm">Confirm Master Password</label>
                <input id="pw-enable-confirm" type="password" class="input" placeholder="Re-enter password" minlength="8" required ${!cryptoReady ? 'disabled' : ''} />
              </div>
              <div id="pw-enable-msg" class="alert-inline hidden"></div>
              <button type="submit" class="btn btn-primary" ${!cryptoReady ? 'disabled' : ''}>Enable Password &amp; Encrypt Vault</button>
            </form>
          </div>
        `;

    container.innerHTML = `
      <div class="stack">
        <div class="grid-2">
          ${passwordPanelHtml}

          <!-- Vault Preferences & Backups -->
          <div class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Vault Preferences &amp; Backups</h2>
                <p class="panel-subtitle">Configure auto-lock, 90-day auto-update on login, and offline backups.</p>
              </div>
            </div>
            <div class="panel-body stack" style="gap:1rem;">
              <form id="form-vault-prefs" class="vault-form">
                <div class="field-group">
                  <label class="field-label" for="pref-owner">Vault / Collector Label (shown on reports)</label>
                  <input id="pref-owner" type="text" class="input" placeholder="e.g., Family Collection — Confidential" value="${escapeHtml(s.ownerLabel || '')}" />
                </div>
                <div class="form-grid-2">
                  <div class="field-group">
                    <label class="field-label" for="pref-autolock">Auto-Lock Inactivity</label>
                    <select id="pref-autolock" class="select">
                      <option value="5">5 minutes</option>
                      <option value="15">15 minutes</option>
                      <option value="30">30 minutes</option>
                      <option value="0">Never (manual lock)</option>
                    </select>
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="pref-interval">Valuation Cycle (Days)</label>
                    <input id="pref-interval" type="number" min="15" max="365" class="input mono" value="${Number(s.valuationIntervalDays || 90)}" />
                  </div>
                </div>
                <label style="display:flex;align-items:center;gap:0.5rem;font-size:0.86rem;cursor:pointer;">
                  <input id="pref-auto-apply-val" type="checkbox" ${s.autoApplyValuationsOnLogin !== false ? 'checked' : ''} />
                  <span>Automatically update market values on login after 90-day reviews</span>
                </label>
                <label style="display:flex;align-items:center;gap:0.5rem;font-size:0.86rem;cursor:pointer;">
                  <input id="pref-mask-default" type="checkbox" ${s.maskSerialsByDefault ? 'checked' : ''} />
                  <span>Mask serial numbers by default</span>
                </label>
                <button type="submit" class="btn">Save Preferences</button>
              </form>

              <div style="border-top:1px solid var(--border-hairline);padding-top:1rem;display:flex;gap:0.5rem;flex-wrap:wrap;">
                <button id="btn-download-enc-backup" type="button" class="btn btn-primary btn-sm">${hasPassword ? 'Download Encrypted Vault (.enc.json)' : 'Download Vault Backup (.json)'}</button>
                <button id="btn-restore-enc-backup" type="button" class="btn btn-sm">Restore Backup File</button>
                <input id="input-restore-backup" type="file" accept=".json,.enc.json,.armoryvault" class="hidden" />
              </div>
            </div>
          </div>
        </div>

        <!-- Google Drive Personal Cloud Sync (Recommended for Everyday Owners) -->
        <div class="panel" id="panel-gdrive-sync">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Google Drive Personal Sync (Recommended)</h2>
              <p class="panel-subtitle">Link the owner's own Google Drive so an AES-256 encrypted copy (<code class="mono">armory-ledger-vault.enc.json</code>) stays synced across phone, tablet, and computer.</p>
            </div>
            <span class="badge ${s.googleDriveSync?.enabled ? 'badge-ok' : 'badge-neutral'}">${s.googleDriveSync?.enabled ? (s.googleDriveSync.accountEmail ? 'Linked: ' + escapeHtml(s.googleDriveSync.accountEmail) : 'Linked') : 'Not Linked'}</span>
          </div>
          <div class="panel-body stack" style="gap:0.9rem;">
            <div class="alert-inline alert-info">
              <span><strong>Private by Design:</strong> Uses Google's minimal <code class="mono">drive.file</code> permission—Armory Ledger can only access its own single encrypted vault file and can never see any other files in the owner's Google Drive.</span>
            </div>

            <form id="form-gdrive-sync" class="vault-form">
              <div class="field-group">
                <label class="field-label" for="gd-client-id">
                  <span>Google OAuth Web Client ID (one-time host setup)</span>
                  <span class="field-hint">${window.ARMORY_CONFIG?.googleClientId ? 'Pre-configured by site host' : 'Optional — free in Google Cloud Console'}</span>
                </label>
                <input id="gd-client-id" type="text" class="input mono" placeholder="1234567890-xxxxxxxx.apps.googleusercontent.com" value="${escapeHtml(VaultGoogleDrive?.getConfiguredClientId(s) || '')}" />
                <span class="field-hint">Once set by the person hosting the GitHub Pages site, the owner simply clicks <strong>Link My Google Drive</strong> and signs into their Google account—no technical setup needed.</span>
              </div>

              <label style="display:flex;align-items:center;gap:0.5rem;font-size:0.86rem;cursor:pointer;">
                <input id="gd-autopush" type="checkbox" ${s.googleDriveSync?.autoPushOnSave !== false ? 'checked' : ''} />
                <span>Auto-sync encrypted vault to Google Drive on every change</span>
              </label>

              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;padding-top:0.25rem;">
                <button id="btn-gd-connect" type="button" class="btn btn-primary">${s.googleDriveSync?.enabled ? 'Reconnect Google Drive' : 'Link My Google Drive'}</button>
                <button id="btn-gd-push-now" type="button" class="btn">Push Vault to Drive Now</button>
                <button id="btn-gd-pull-now" type="button" class="btn">Pull Latest from Drive</button>
                ${s.googleDriveSync?.enabled ? '<button id="btn-gd-disconnect" type="button" class="btn btn-danger">Unlink Google Drive</button>' : ''}
              </div>
            </form>
          </div>
        </div>

        <!-- GitHub Encrypted Cloud Sync (Alternative for Technical Users) -->
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">GitHub Private Repo Sync (Optional Alternative)</h2>
              <p class="panel-subtitle">Sync your AES-256 encrypted vault in a private GitHub repository and push your privacy-safe 90-day valuation watchlist.</p>
            </div>
          </div>
          <div class="panel-body">
            <form id="form-github-sync" class="vault-form">
              <div class="form-grid-3">
                <div class="field-group">
                  <label class="field-label" for="gh-owner">GitHub Username</label>
                  <input id="gh-owner" type="text" class="input" placeholder="drwjbrown-cloud" value="${escapeHtml(gh.owner || '')}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="gh-repo">Private Data Repository</label>
                  <input id="gh-repo" type="text" class="input" placeholder="armory-vault-data" value="${escapeHtml(gh.repo || '')}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="gh-branch">Branch</label>
                  <input id="gh-branch" type="text" class="input" value="${escapeHtml(gh.branch || 'main')}" />
                </div>
              </div>

              <div class="form-grid-3">
                <div class="field-group">
                  <label class="field-label" for="gh-vault-path">Encrypted Vault File Path</label>
                  <input id="gh-vault-path" type="text" class="input mono" value="${escapeHtml(gh.vaultPath || 'vault.enc.json')}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="gh-wl-repo">Watchlist / App Repo (optional)</label>
                  <input id="gh-wl-repo" type="text" class="input" placeholder="Defaults to Data Repo" value="${escapeHtml(gh.watchlistRepoName || '')}" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="gh-wl-path">Watchlist JSON Path</label>
                  <input id="gh-wl-path" type="text" class="input mono" value="${escapeHtml(gh.watchlistPath || 'data/valuation-watchlist.json')}" />
                </div>
              </div>

              <div class="field-group">
                <label class="field-label" for="gh-token">GitHub Personal Access Token (stored encrypted once password is set)</label>
                <input id="gh-token" type="password" class="input mono" placeholder="github_pat_..." value="${escapeHtml(gh.token || '')}" />
                <span class="field-hint">Scope this token ONLY to Contents (Read &amp; Write) on your private data repo and app repo.</span>
              </div>

              <div style="display:flex;gap:1.25rem;flex-wrap:wrap;">
                <label style="display:flex;align-items:center;gap:0.5rem;font-size:0.86rem;cursor:pointer;">
                  <input id="gh-enabled" type="checkbox" ${gh.enabled ? 'checked' : ''} />
                  <span>Enable GitHub Cloud Sync</span>
                </label>
                <label style="display:flex;align-items:center;gap:0.5rem;font-size:0.86rem;cursor:pointer;">
                  <input id="gh-autopush" type="checkbox" ${gh.autoPushOnSave ? 'checked' : ''} />
                  <span>Auto-push encrypted vault on every change</span>
                </label>
              </div>

              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;padding-top:0.25rem;">
                <button type="submit" class="btn btn-primary">Save Sync Settings</button>
                <button id="btn-gh-push-now" type="button" class="btn">Push Vault to GitHub Now</button>
                <button id="btn-gh-pull-now" type="button" class="btn">Pull Vault from GitHub Now</button>
                <button id="btn-gh-push-wl" type="button" class="btn">Push 90-Day Watchlist Now</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Testing / Sample Data Controls -->
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Testing &amp; Sample Data</h2>
              <p class="panel-subtitle">Use sample entries to test filters, PDF reports, and overdue 90-day alerts before loading your real firearms.</p>
            </div>
            <div style="display:flex;gap:0.5rem;">
              ${
                hasDemo
                  ? '<button id="btn-sec-clear-demo" type="button" class="btn btn-danger btn-sm">Remove All Sample Entries</button>'
                  : '<button id="btn-sec-load-demo" type="button" class="btn btn-sm">Load Sample Collection (5 Entries)</button>'
              }
            </div>
          </div>
        </div>
      </div>
    `;

    $('pref-autolock').value = String(s.autoLockMinutes ?? 15);

    $('form-change-password')?.addEventListener('submit', handleChangePassword);
    $('form-enable-password')?.addEventListener('submit', handleEnablePassword);
    $('btn-disable-password')?.addEventListener('click', handleDisablePassword);
    $('form-vault-prefs').addEventListener('submit', handleSavePreferences);

    // Google Drive sync bindings
    $('btn-gd-connect')?.addEventListener('click', () => connectAndSyncGoogleDrive());
    $('btn-gd-push-now')?.addEventListener('click', pushVaultToGoogleDriveNow);
    $('btn-gd-pull-now')?.addEventListener('click', pullVaultFromGoogleDriveNow);
    $('btn-gd-disconnect')?.addEventListener('click', disconnectGoogleDrive);
    $('gd-autopush')?.addEventListener('change', async (e) => {
      state.vault.settings.googleDriveSync.autoPushOnSave = e.target.checked;
      await persistVault({ pushIfEnabled: false });
      showToast('Google Drive auto-sync preference saved.');
    });

    $('form-github-sync').addEventListener('submit', handleSaveGitHubSync);
    $('btn-gh-push-now').addEventListener('click', pushVaultToGitHubNow);
    $('btn-gh-pull-now').addEventListener('click', pullVaultFromGitHubNow);
    $('btn-gh-push-wl').addEventListener('click', pushWatchlistToGitHub);

    $('btn-download-enc-backup').addEventListener('click', async () => {
      await persistVault({ pushIfEnabled: false });
      const dateStamp = new Date().toISOString().slice(0, 10);
      if (state.password) {
        const env = VaultStorage.getLocalEnvelope();
        VaultStorage.downloadTextFile(
          `armory-ledger-backup-${dateStamp}.enc.json`,
          JSON.stringify(env, null, 2)
        );
        showToast('Downloaded AES-256 encrypted vault backup.');
      } else {
        VaultStorage.downloadTextFile(
          `armory-ledger-backup-${dateStamp}.json`,
          JSON.stringify(state.vault, null, 2)
        );
        showToast('Downloaded vault backup (.json). Enable password lock before cloud storage.');
      }
    });

    $('btn-restore-enc-backup').addEventListener('click', () => $('input-restore-backup').click());
    $('input-restore-backup').addEventListener('change', (e) => {
      if (e.target.files[0]) handleRestoreBackupFile(e.target.files[0]);
      e.target.value = '';
    });

    $('btn-sec-load-demo')?.addEventListener('click', loadDemoCollection);
    $('btn-sec-clear-demo')?.addEventListener('click', clearDemoCollection);
  }

  async function connectAndSyncGoogleDrive() {
    if (!state.password) {
      showToast('Set your Master Password first so your vault is AES-256 encrypted before linking Google Drive.', 5000);
      state.activeTab = 'security';
      renderAll();
      return;
    }

    const inputEl = $('gd-client-id');
    const clientId = (inputEl?.value || VaultGoogleDrive.getConfiguredClientId(state.vault.settings) || '').trim();
    if (!clientId) {
      state.activeTab = 'security';
      renderAll();
      showToast('Enter a Google OAuth Web Client ID in Security & Cloud Sync (see README.md for the free 2-minute setup).', 5500);
      setTimeout(() => $('gd-client-id')?.focus(), 80);
      return;
    }

    try {
      const conn = await VaultGoogleDrive.connectGoogleDrive(clientId, 'select_account');
      state.vault.settings.googleDriveSync = {
        ...state.vault.settings.googleDriveSync,
        enabled: true,
        clientId,
        accountEmail: conn.accountEmail || '',
        autoPushOnSave: $('gd-autopush') ? $('gd-autopush').checked : true,
      };
      state.vault.settings.storageSetupDismissed = true;

      // Check if an encrypted vault already exists in the owner's Drive
      const existing = await VaultGoogleDrive.pullEncryptedVault(clientId);
      if (existing.exists && existing.envelope && state.vault.firearms.length === 0) {
        try {
          const decrypted = await VaultCrypto.decryptVault(existing.envelope, state.password);
          VaultStorage.saveLocalEnvelope(existing.envelope);
          const merged = normalizeVaultData(decrypted);
          merged.settings.googleDriveSync = state.vault.settings.googleDriveSync;
          merged.settings.storageSetupDismissed = true;
          state.vault = merged;
          renderAll();
          showToast(`Linked Google Drive (${conn.accountEmail || 'connected'}) and restored your existing vault.`);
          return;
        } catch (_pwErr) {
          // Existing Drive file uses a different password; fall through to notify cleanly
          showToast('Found an existing vault in Google Drive with a different password. Use Pull Latest from Drive or push to overwrite.', 6000);
        }
      }

      await persistVault({ pushIfEnabled: false });
      const env = VaultStorage.getLocalEnvelope();
      await VaultGoogleDrive.pushEncryptedVault(clientId, env);
      renderAll();
      showToast(`Google Drive linked (${conn.accountEmail || 'connected'}) and encrypted vault synced.`);
    } catch (err) {
      showToast('Google Drive connection failed: ' + err.message, 5500);
    }
  }

  async function pushVaultToGoogleDriveNow() {
    if (!state.password) {
      showToast('Set your Master Password first so only encrypted data is uploaded to Google Drive.', 5000);
      return;
    }
    const clientId = ($('gd-client-id')?.value || VaultGoogleDrive.getConfiguredClientId(state.vault.settings) || '').trim();
    if (!clientId) {
      showToast('Enter your Google OAuth Web Client ID first.');
      return;
    }
    try {
      state.vault.settings.googleDriveSync.clientId = clientId;
      state.vault.settings.googleDriveSync.enabled = true;
      await persistVault({ pushIfEnabled: false });
      const env = VaultStorage.getLocalEnvelope();
      await VaultGoogleDrive.pushEncryptedVault(clientId, env);
      renderAll();
      showToast('Encrypted vault synced to Google Drive.');
    } catch (err) {
      showToast('Google Drive push failed: ' + err.message, 5000);
    }
  }

  async function pullVaultFromGoogleDriveNow() {
    if (!state.password) {
      showToast('Unlock with your Master Password first to decrypt a vault from Google Drive.', 5000);
      return;
    }
    const clientId = ($('gd-client-id')?.value || VaultGoogleDrive.getConfiguredClientId(state.vault.settings) || '').trim();
    if (!clientId) {
      showToast('Enter your Google OAuth Web Client ID first.');
      return;
    }
    try {
      const res = await VaultGoogleDrive.pullEncryptedVault(clientId);
      if (!res.exists || !res.envelope) {
        showToast('No armory-ledger-vault.enc.json file found in Google Drive yet. Push your current vault first.');
        return;
      }
      const decrypted = await VaultCrypto.decryptVault(res.envelope, state.password);
      VaultStorage.saveLocalEnvelope(res.envelope);
      state.vault = normalizeVaultData(decrypted);
      renderAll();
      showToast('Pulled and decrypted latest vault from Google Drive.');
    } catch (err) {
      showToast('Google Drive pull failed: ' + err.message, 5000);
    }
  }

  async function disconnectGoogleDrive() {
    VaultGoogleDrive.clearSessionToken();
    state.vault.settings.googleDriveSync.enabled = false;
    state.vault.settings.googleDriveSync.accountEmail = '';
    await persistVault({ pushIfEnabled: false });
    renderAll();
    showToast('Unlinked Google Drive from this vault. Your existing Drive file was not deleted.');
  }

  async function openVaultFromGoogleDriveAtGate() {
    const savedClientId = VaultGoogleDrive.getConfiguredClientId(null);
    openSecondaryModal({
      title: 'Open Encrypted Vault from Google Drive',
      bodyHtml: `
        <p class="field-hint" style="margin-bottom:0.9rem;">Sign into your personal Google Account to download your encrypted <code class="mono">armory-ledger-vault.enc.json</code> file, then enter your master password to unlock it on this device.</p>
        <div class="vault-form">
          <div class="field-group ${window.ARMORY_CONFIG?.googleClientId ? 'hidden' : ''}">
            <label class="field-label" for="gd-gate-client">Google OAuth Web Client ID</label>
            <input id="gd-gate-client" type="text" class="input mono" placeholder="xxxx.apps.googleusercontent.com" value="${escapeHtml(savedClientId)}" />
          </div>
          <div class="field-group">
            <label class="field-label" for="gd-gate-pw">Vault Master Password</label>
            <input id="gd-gate-pw" type="password" class="input" placeholder="Enter your master password" required />
          </div>
          <div id="gd-gate-err" class="alert-inline alert-danger hidden"></div>
        </div>
      `,
      footerHtml: `
        <button id="gd-gate-cancel" type="button" class="btn">Cancel</button>
        <button id="gd-gate-go" type="button" class="btn btn-primary">Sign In &amp; Unlock</button>
      `,
      onMount: () => {
        $('gd-gate-cancel').addEventListener('click', closeSecondaryModal);
        $('gd-gate-go').addEventListener('click', async () => {
          const errEl = $('gd-gate-err');
          errEl.classList.add('hidden');
          const clientId = (window.ARMORY_CONFIG?.googleClientId || $('gd-gate-client')?.value || '').trim();
          const pw = $('gd-gate-pw').value;
          if (!clientId) {
            errEl.textContent = 'Google OAuth Web Client ID is required to connect Google Drive.';
            errEl.classList.remove('hidden');
            return;
          }
          if (!pw) {
            errEl.textContent = 'Enter your vault master password.';
            errEl.classList.remove('hidden');
            return;
          }
          const btn = $('gd-gate-go');
          btn.disabled = true;
          btn.textContent = 'Connecting...';
          try {
            const conn = await VaultGoogleDrive.connectGoogleDrive(clientId, 'select_account');
            const res = await VaultGoogleDrive.pullEncryptedVault(clientId);
            if (!res.exists || !res.envelope) {
              throw new Error('No Armory Ledger vault file found in this Google Drive account.');
            }
            const decrypted = await VaultCrypto.decryptVault(res.envelope, pw);
            VaultStorage.saveLocalEnvelope(res.envelope);
            const normalized = normalizeVaultData(decrypted);
            normalized.settings.googleDriveSync = {
              ...normalized.settings.googleDriveSync,
              enabled: true,
              clientId,
              accountEmail: conn.accountEmail || '',
            };
            normalized.settings.storageSetupDismissed = true;
            closeSecondaryModal();
            await enterUnlockedApp(normalized, pw);
            showToast(`Unlocked vault from Google Drive (${conn.accountEmail || 'connected'}).`);
          } catch (err) {
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
          } finally {
            btn.disabled = false;
            btn.textContent = 'Sign In & Unlock';
          }
        });
      },
    });
  }

  async function handleEnablePassword(e) {
    e.preventDefault();
    const next = $('pw-enable-new').value;
    const conf = $('pw-enable-confirm').value;
    const msg = $('pw-enable-msg');

    const showMsg = (text, ok) => {
      msg.textContent = text;
      msg.className = `alert-inline ${ok ? 'alert-ok' : 'alert-danger'}`;
      msg.classList.remove('hidden');
    };

    if (next.length < 8) {
      showMsg('Master password must be at least 8 characters.', false);
      return;
    }
    if (next !== conf) {
      showMsg('Passwords do not match.', false);
      return;
    }
    try {
      const envelope = await VaultCrypto.encryptVault(state.vault, next, null);
      state.password = next;
      VaultStorage.saveLocalEnvelope(envelope);
      VaultStorage.clearOpenVaultData();
      resetIdleTimer();
      renderAll();
      showToast('Master password enabled and vault encrypted with AES-256-GCM.');
    } catch (err) {
      showMsg(err.message, false);
    }
  }

  function handleDisablePassword() {
    openSecondaryModal({
      title: 'Pause Password Protection',
      bodyHtml:
        '<p style="font-size:0.88rem;color:var(--ink-secondary);line-height:1.55;">Return this browser to open Concept Review Mode without a password prompt? You can re-enable password protection anytime in Vault Security.</p>',
      footerHtml: `
        <button id="dp-cancel" type="button" class="btn">Cancel</button>
        <button id="dp-confirm" type="button" class="btn btn-danger">Pause Password Lock</button>
      `,
      onMount: () => {
        $('dp-cancel').addEventListener('click', closeSecondaryModal);
        $('dp-confirm').addEventListener('click', () => {
          state.password = null;
          VaultStorage.clearLocalVault();
          VaultStorage.saveOpenVaultData(state.vault);
          if (state.idleTimer) clearTimeout(state.idleTimer);
          closeSecondaryModal();
          renderAll();
          showToast('Password lock paused. App is now in open review mode.');
        });
      },
    });
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    const cur = $('pw-current').value;
    const next = $('pw-new').value;
    const conf = $('pw-confirm').value;
    const msg = $('pw-change-msg');

    const showMsg = (text, ok) => {
      msg.textContent = text;
      msg.className = `alert-inline ${ok ? 'alert-ok' : 'alert-danger'}`;
      msg.classList.remove('hidden');
    };

    if (cur !== state.password) {
      showMsg('Current master password is incorrect.', false);
      return;
    }
    if (next.length < 8) {
      showMsg('New password must be at least 8 characters.', false);
      return;
    }
    if (next !== conf) {
      showMsg('New password and confirmation do not match.', false);
      return;
    }

    state.password = next;
    // Force a fresh random salt on password rotation
    const envelope = await VaultCrypto.encryptVault(state.vault, state.password, null);
    VaultStorage.saveLocalEnvelope(envelope);
    await persistVault({ pushIfEnabled: true });

    $('pw-current').value = '';
    $('pw-new').value = '';
    $('pw-confirm').value = '';
    showMsg('Master password updated and vault re-encrypted with a fresh salt.', true);
    showToast('Master password changed successfully.');
  }

  async function handleSavePreferences(e) {
    e.preventDefault();
    state.vault.settings.ownerLabel = $('pref-owner').value.trim();
    state.vault.settings.autoLockMinutes = Number($('pref-autolock').value);
    state.vault.settings.valuationIntervalDays = Math.max(15, Number($('pref-interval').value) || 90);
    state.vault.settings.autoApplyValuationsOnLogin = $('pref-auto-apply-val').checked;
    state.vault.settings.maskSerialsByDefault = $('pref-mask-default').checked;
    await persistVault();
    resetIdleTimer();
    renderAll();
    showToast('Vault preferences saved.');
  }

  async function handleSaveGitHubSync(e) {
    e.preventDefault();
    state.vault.settings.githubSync = {
      enabled: $('gh-enabled').checked,
      owner: $('gh-owner').value.trim(),
      repo: $('gh-repo').value.trim(),
      branch: $('gh-branch').value.trim() || 'main',
      vaultPath: $('gh-vault-path').value.trim() || 'vault.enc.json',
      watchlistRepoOwner: $('gh-owner').value.trim(),
      watchlistRepoName: $('gh-wl-repo').value.trim(),
      watchlistPath: $('gh-wl-path').value.trim() || 'data/valuation-watchlist.json',
      token: $('gh-token').value.trim(),
      autoPushOnSave: $('gh-autopush').checked,
    };
    await persistVault({ pushIfEnabled: false });
    renderAll();
    showToast('GitHub sync settings encrypted and saved.');
  }

  async function pushVaultToGitHubNow() {
    if (!state.password) {
      showToast('Set a Master Password above first so your vault is AES-256 encrypted before pushing to GitHub.', 5000);
      return;
    }
    const gh = state.vault.settings.githubSync;
    if (!gh.owner || !gh.repo || !gh.token) {
      showToast('Enter and save your GitHub username, private repo, and PAT first.');
      return;
    }
    try {
      await persistVault({ pushIfEnabled: false });
      const env = VaultStorage.getLocalEnvelope();
      await VaultStorage.githubPutFile({
        owner: gh.owner,
        repo: gh.repo,
        branch: gh.branch || 'main',
        path: gh.vaultPath || 'vault.enc.json',
        token: gh.token,
        contentText: JSON.stringify(env, null, 2),
        commitMessage: `Sync encrypted Armory Ledger vault (${new Date().toISOString().slice(0, 16)}Z)`,
      });
      updateHeaderStatus(`Synced: ${gh.owner}/${gh.repo}`);
      showToast('Encrypted vault pushed to GitHub.');
    } catch (err) {
      showToast('GitHub push failed: ' + err.message, 5000);
    }
  }

  async function pullVaultFromGitHubNow() {
    const gh = state.vault.settings.githubSync;
    if (!gh.owner || !gh.repo || !gh.token) {
      showToast('Enter and save your GitHub username, private repo, and PAT first.');
      return;
    }
    try {
      const res = await VaultStorage.githubGetFile({
        owner: gh.owner,
        repo: gh.repo,
        branch: gh.branch || 'main',
        path: gh.vaultPath || 'vault.enc.json',
        token: gh.token,
      });
      if (!res.exists) {
        showToast('No remote vault.enc.json found yet. Push your current vault first.');
        return;
      }
      const env = JSON.parse(res.content);
      const decrypted = await VaultCrypto.decryptVault(env, state.password);
      VaultStorage.saveLocalEnvelope(env);
      state.vault = normalizeVaultData(decrypted);
      renderAll();
      showToast('Pulled and decrypted latest vault from GitHub.');
    } catch (err) {
      showToast('GitHub pull failed: ' + err.message, 5000);
    }
  }

  async function pushWatchlistToGitHub() {
    const gh = state.vault.settings.githubSync;
    const targetRepo = gh.watchlistRepoName || gh.repo;
    if (!gh.owner || !targetRepo || !gh.token) {
      showToast('Configure your GitHub sync details first.');
      return;
    }
    try {
      const interval = Number(state.vault.settings?.valuationIntervalDays || 90);
      const wl = VaultValuation.buildPrivacySafeWatchlist(state.vault.firearms, interval);
      await VaultStorage.githubPutFile({
        owner: gh.owner,
        repo: targetRepo,
        branch: gh.branch || 'main',
        path: gh.watchlistPath || 'data/valuation-watchlist.json',
        token: gh.token,
        contentText: JSON.stringify(wl, null, 2),
        commitMessage: `Update privacy-safe 90-day valuation watchlist (${wl.items.length} items)`,
      });
      showToast(`Pushed privacy-safe watchlist (${wl.items.length} items) to ${gh.owner}/${targetRepo}.`);
    } catch (err) {
      showToast('Watchlist push failed: ' + err.message, 5000);
    }
  }

  async function loadDemoCollection() {
    const demos = VaultStorage.createDemoFirearms();
    // Avoid duplicating existing demo entries
    const existingIds = new Set(state.vault.firearms.map((f) => f.id));
    demos.forEach((d) => {
      if (!existingIds.has(d.id)) state.vault.firearms.push(d);
    });
    await persistVault();
    renderAll();
    showToast('Loaded 5 sample firearms so you can explore every workflow.');
  }

  async function clearDemoCollection() {
    state.vault.firearms = state.vault.firearms.filter((f) => !f.isDemo);
    await persistVault();
    closeDrawer();
    renderAll();
    showToast('Cleared all sample entries. Your vault is clean and ready.');
  }

  // =========================================================================
  // Secondary Modal & Backup Restore Helper
  // =========================================================================
  function openSecondaryModal({ title, bodyHtml, footerHtml, wide = false, onMount }) {
    $('secondary-modal-title').textContent = title;
    $('secondary-modal-body').innerHTML = bodyHtml;
    $('secondary-modal-footer').innerHTML = footerHtml;
    $('secondary-modal-box').classList.toggle('modal-sm', !wide);
    $('secondary-modal-backdrop').classList.remove('hidden');
    if (typeof onMount === 'function') onMount();
  }

  function closeSecondaryModal() {
    $('secondary-modal-backdrop').classList.add('hidden');
  }

  async function handleRestoreBackupFile(file) {
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (_err) {
      showToast('Could not read JSON backup file.');
      return;
    }

    // Plaintext concept-mode backup
    if (parsed && Array.isArray(parsed.firearms) && parsed.format !== VaultCrypto.VAULT_FORMAT) {
      await enterUnlockedApp(parsed, state.password);
      await persistVault({ pushIfEnabled: false });
      showToast('Vault backup restored.');
      return;
    }

    if (!parsed || parsed.format !== VaultCrypto.VAULT_FORMAT) {
      showToast('Not a valid Armory Ledger backup file.');
      return;
    }

    const envelope = parsed;
    openSecondaryModal({
      title: 'Decrypt Backup File',
      bodyHtml: `
        <p class="field-hint" style="margin-bottom:0.9rem;">Enter the master password for <strong>${escapeHtml(file.name)}</strong> to restore and unlock this vault.</p>
        <div class="field-group">
          <label class="field-label" for="restore-pw">Backup Master Password</label>
          <input id="restore-pw" type="password" class="input" placeholder="Enter password" required />
        </div>
        <div id="restore-err" class="alert-inline alert-danger hidden" style="margin-top:0.75rem;"></div>
      `,
      footerHtml: `
        <button id="restore-cancel" type="button" class="btn">Cancel</button>
        <button id="restore-submit" type="button" class="btn btn-primary">Decrypt &amp; Restore</button>
      `,
      onMount: () => {
        $('restore-cancel').addEventListener('click', closeSecondaryModal);
        $('restore-submit').addEventListener('click', async () => {
          const pw = $('restore-pw').value;
          try {
            const decrypted = await VaultCrypto.decryptVault(envelope, pw);
            VaultStorage.saveLocalEnvelope(envelope);
            closeSecondaryModal();
            await enterUnlockedApp(decrypted, pw);
            showToast('Encrypted vault backup restored.');
          } catch (err) {
            const errEl = $('restore-err');
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
          }
        });
      },
    });
  }

  // =========================================================================
  // Initialization & Event Wiring
  // =========================================================================
  function populateSelects() {
    const catFilter = $('filter-category');
    const fCat = $('f-category');
    VaultStorage.WEAPON_CATEGORIES.forEach((c) => {
      catFilter.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`);
      fCat.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`);
    });

    const fStatus = $('f-status');
    VaultStorage.OWNERSHIP_STATUSES.forEach((s) => {
      fStatus.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`);
    });

    const fCond = $('f-condition');
    VaultStorage.CONDITION_GRADES.forEach((g) => {
      fCond.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`);
    });
  }

  function wireEvents() {
    // Password visibility toggles
    document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.togglePw);
        if (!input) return;
        input.type = input.type === 'password' ? 'text' : 'password';
      });
    });

    // Setup password strength meter
    $('setup-password').addEventListener('input', (e) => {
      const res = VaultCrypto.evaluatePasswordStrength(e.target.value);
      $('setup-strength-label').textContent = res.label;
      $('setup-strength-label').style.color = res.color;
      $('setup-strength-fill').style.width = `${res.percent}%`;
      $('setup-strength-fill').style.backgroundColor = res.color;
    });

    // Create new vault
    $('form-setup-vault').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = $('setup-password').value;
      const conf = $('setup-password-confirm').value;
      const errEl = $('setup-error');
      errEl.classList.add('hidden');

      if (pw.length < 8) {
        errEl.textContent = 'Please choose a master password of at least 8 characters.';
        errEl.classList.remove('hidden');
        return;
      }
      if (pw !== conf) {
        errEl.textContent = 'Passwords do not match. Please re-enter to confirm.';
        errEl.classList.remove('hidden');
        return;
      }

      const btn = $('btn-create-vault');
      btn.disabled = true;
      btn.textContent = 'Encrypting Vault...';
      try {
        const emptyVault = VaultStorage.createEmptyVaultData();
        const envelope = await VaultCrypto.encryptVault(emptyVault, pw);
        VaultStorage.saveLocalEnvelope(envelope);
        await enterUnlockedApp(emptyVault, pw);
        showToast('Encrypted vault created. Ready for your firearms inventory.');
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Initialize Encrypted Vault';
      }
    });

    // Unlock existing vault
    $('form-unlock-vault').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = $('unlock-password').value;
      const errEl = $('unlock-error');
      errEl.classList.add('hidden');

      const btn = $('btn-unlock-vault');
      btn.disabled = true;
      btn.textContent = 'Decrypting...';
      try {
        const env = VaultStorage.getLocalEnvelope();
        const decrypted = await VaultCrypto.decryptVault(env, pw);
        await enterUnlockedApp(decrypted, pw);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Unlock Vault';
      }
    });

    // Gate alternative actions
    $('btn-gate-pull-gdrive')?.addEventListener('click', openVaultFromGoogleDriveAtGate);
    $('btn-unlock-pull-gdrive')?.addEventListener('click', openVaultFromGoogleDriveAtGate);

    $('btn-gate-import-file').addEventListener('click', () => $('gate-file-input').click());
    $('btn-unlock-import-file').addEventListener('click', () => $('gate-file-input').click());
    $('gate-file-input').addEventListener('change', (e) => {
      if (e.target.files[0]) handleRestoreBackupFile(e.target.files[0]);
      e.target.value = '';
    });

    $('btn-gate-pull-github').addEventListener('click', () => showGateView('github'));
    $('btn-unlock-pull-github').addEventListener('click', () => showGateView('github'));
    $('btn-gate-github-back').addEventListener('click', () =>
      showGateView(VaultStorage.hasLocalVault() ? 'unlock' : 'setup')
    );

    $('form-gate-github').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('gh-gate-error');
      errEl.classList.add('hidden');
      const btn = $('btn-gate-github-submit');
      btn.disabled = true;
      btn.textContent = 'Fetching & Decrypting...';

      const owner = $('gh-gate-owner').value.trim();
      const repo = $('gh-gate-repo').value.trim();
      const branch = $('gh-gate-branch').value.trim() || 'main';
      const path = $('gh-gate-path').value.trim() || 'vault.enc.json';
      const token = $('gh-gate-token').value.trim();
      const pw = $('gh-gate-password').value;

      try {
        const res = await VaultStorage.githubGetFile({ owner, repo, branch, path, token });
        if (!res.exists) {
          throw new Error(`File "${path}" was not found in ${owner}/${repo} (${branch}).`);
        }
        const env = JSON.parse(res.content);
        const decrypted = await VaultCrypto.decryptVault(env, pw);
        VaultStorage.saveLocalEnvelope(env);
        VaultStorage.saveSyncHint({ owner, repo, branch, vaultPath: path });
        // Ensure token & repo config are kept in session
        const normalized = normalizeVaultData(decrypted);
        normalized.settings.githubSync = {
          ...normalized.settings.githubSync,
          enabled: true,
          owner,
          repo,
          branch,
          vaultPath: path,
          token,
        };
        await enterUnlockedApp(normalized, pw);
        showToast(`Unlocked vault from GitHub (${owner}/${repo}).`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Fetch & Unlock';
      }
    });

    $('btn-unlock-reset').addEventListener('click', () => {
      openSecondaryModal({
        title: 'Reset Local Vault',
        bodyHtml:
          '<p style="font-size:0.88rem;color:var(--ink-secondary);line-height:1.55;">This clears the encrypted vault stored in <strong>this browser only</strong>. Make sure you have a backup file or Google Drive / GitHub sync copy before resetting.</p>',
        footerHtml: `
          <button id="rst-cancel" type="button" class="btn">Cancel</button>
          <button id="rst-confirm" type="button" class="btn btn-danger">Erase Local Vault</button>
        `,
        onMount: () => {
          $('rst-cancel').addEventListener('click', closeSecondaryModal);
          $('rst-confirm').addEventListener('click', () => {
            VaultStorage.clearLocalVault();
            closeSecondaryModal();
            showGateView('setup');
            showToast('Local vault cleared. You can initialize a new vault password.');
          });
        },
      });
    });

    // Header actions
    $('btn-toggle-theme').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });

    $('btn-toggle-mask').addEventListener('click', () => {
      state.maskSerials = !state.maskSerials;
      renderAll();
      if (state.selectedFirearmId) openDrawer(state.selectedFirearmId);
    });

    $('btn-lock-vault').addEventListener('click', () => lockVault('Vault locked.'));
    $('btn-add-firearm').addEventListener('click', () => openFirearmModal(null));
    $('btn-sync-quick').addEventListener('click', () => {
      if (state.vault?.settings?.googleDriveSync?.enabled) {
        pushVaultToGoogleDriveNow();
      } else {
        pushVaultToGitHubNow();
      }
    });
    $('btn-review-pending-updates').addEventListener('click', openReviewPendingUpdatesModal);
    $('btn-clear-demo-banner').addEventListener('click', clearDemoCollection);

    // Auto-applied 90-day updates banner
    $('btn-view-auto-applied')?.addEventListener('click', openAutoAppliedSummaryModal);
    $('btn-dismiss-auto-applied')?.addEventListener('click', () => {
      state.lastAutoAppliedUpdates = [];
      renderAll();
    });

    // Post-login Cloud Storage onboarding banner
    $('btn-onboard-gdrive')?.addEventListener('click', () => {
      if (state.password && VaultGoogleDrive.getConfiguredClientId(state.vault?.settings)) {
        connectAndSyncGoogleDrive();
      } else {
        state.activeTab = 'security';
        renderAll();
        setTimeout(() => $('panel-gdrive-sync')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    });
    $('btn-onboard-sync-options')?.addEventListener('click', () => {
      state.activeTab = 'security';
      renderAll();
    });
    $('btn-onboard-dismiss')?.addEventListener('click', async () => {
      if (state.vault) {
        state.vault.settings.storageSetupDismissed = true;
        await persistVault({ pushIfEnabled: false });
        renderAll();
        showToast('Keeping vault local for now. You can link Google Drive anytime under Security & Cloud Sync.');
      }
    });

    // Navigation Tabs
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.activeTab = tab.dataset.tab;
        renderActiveTab();
      });
    });

    // Inventory filters & view toggle
    $('filter-search').addEventListener('input', (e) => {
      state.filters.search = e.target.value;
      renderInventoryView();
    });
    $('filter-category').addEventListener('change', (e) => {
      state.filters.category = e.target.value;
      renderInventoryView();
    });
    $('filter-status').addEventListener('change', (e) => {
      state.filters.status = e.target.value;
      renderInventoryView();
    });
    $('filter-sort').addEventListener('change', (e) => {
      state.filters.sort = e.target.value;
      renderInventoryView();
    });

    $('btn-view-table').addEventListener('click', () => {
      state.viewMode = 'table';
      $('btn-view-table').classList.add('active');
      $('btn-view-cards').classList.remove('active');
      renderInventoryView();
    });
    $('btn-view-cards').addEventListener('click', () => {
      state.viewMode = 'cards';
      $('btn-view-cards').classList.add('active');
      $('btn-view-table').classList.remove('active');
      renderInventoryView();
    });

    // Drawer & Modals
    $('btn-close-drawer').addEventListener('click', closeDrawer);
    $('detail-drawer-backdrop').addEventListener('click', (e) => {
      if (e.target === $('detail-drawer-backdrop')) closeDrawer();
    });

    $('btn-close-firearm-modal').addEventListener('click', closeFirearmModal);
    $('btn-cancel-firearm-modal').addEventListener('click', closeFirearmModal);
    $('firearm-modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('firearm-modal-backdrop')) closeFirearmModal();
    });

    $('btn-close-secondary-modal').addEventListener('click', closeSecondaryModal);
    $('secondary-modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('secondary-modal-backdrop')) closeSecondaryModal();
    });

    // Firearm form & accessories
    $('form-firearm').addEventListener('submit', handleSaveFirearm);
    $('btn-add-accessory-row').addEventListener('click', () => {
      state.editingAccessories.push({
        id: VaultCrypto.generateId('acc'),
        name: '',
        category: VaultStorage.ACCESSORY_CATEGORIES[0],
        value: '',
        notes: '',
      });
      renderAccessoriesEditor();
    });

    $('f-photo').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        state.editingPhotoDataUrl = await compressImageFile(file);
        updatePhotoPreview();
      } catch (_err) {
        showToast('Could not process image file.');
      }
    });

    $('btn-clear-photo').addEventListener('click', () => {
      state.editingPhotoDataUrl = '';
      $('f-photo').value = '';
      updatePhotoPreview();
    });

    // Escape closes active modal or drawer
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('secondary-modal-backdrop').classList.contains('hidden')) closeSecondaryModal();
      else if (!$('firearm-modal-backdrop').classList.contains('hidden')) closeFirearmModal();
      else if (!$('detail-drawer-backdrop').classList.contains('hidden')) closeDrawer();
    });
  }

  async function init() {
    initTheme();
    populateSelects();
    wireEvents();
    const requirePw =
      Boolean(global.ARMORY_CONFIG?.requirePasswordOnStart) &&
      VaultCrypto.isCryptoAvailable() &&
      window.location.protocol !== 'file:';

    if (VaultStorage.hasLocalVault()) {
      showGateView('unlock');
    } else if (requirePw) {
      showGateView('setup');
    } else {
      const savedOpen = VaultStorage.getOpenVaultData() || VaultStorage.createEmptyVaultData();
      await enterUnlockedApp(savedOpen, null);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
