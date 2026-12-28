/**
 * Armory Ledger — 90-Day Market Valuation Engine
 * Tracks 90-day research cycles, builds privacy-safe watchlists, fetches/applies
 * GitHub Actions background valuation updates, and builds direct market research links.
 */
(function (global) {
  'use strict';

  const DEFAULT_INTERVAL_DAYS = 90;

  function addDaysIso(dateStr, days) {
    const base = dateStr ? new Date(dateStr) : new Date();
    if (Number.isNaN(base.getTime())) return null;
    const next = new Date(base.getTime() + days * 86400000);
    return next.toISOString().slice(0, 10);
  }

  function daysBetween(dateStrA, dateStrB = null) {
    if (!dateStrA) return null;
    const a = new Date(dateStrA);
    const b = dateStrB ? new Date(dateStrB) : new Date();
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
    return Math.floor((b.getTime() - a.getTime()) / 86400000);
  }

  /**
   * Computes the 90-day valuation cycle status for a firearm.
   */
  function getValuationStatus(firearm, intervalDays = DEFAULT_INTERVAL_DAYS) {
    if (firearm.status === 'Sold / Disposed') {
      return {
        state: 'archived',
        label: 'Sold / Realized',
        daysElapsed: null,
        daysRemaining: null,
        nextDueDate: null,
        progressPct: 100,
      };
    }

    const lastDate = firearm.marketValueLastChecked || firearm.purchaseDate || null;
    if (!lastDate) {
      return {
        state: 'overdue',
        label: 'Research Needed',
        daysElapsed: intervalDays,
        daysRemaining: 0,
        nextDueDate: new Date().toISOString().slice(0, 10),
        progressPct: 100,
      };
    }

    const elapsed = Math.max(0, daysBetween(lastDate));
    const remaining = intervalDays - elapsed;
    const nextDueDate = addDaysIso(lastDate, intervalDays);
    const progressPct = Math.min(100, Math.round((elapsed / intervalDays) * 100));

    if (remaining <= 0) {
      return {
        state: 'overdue',
        label: `Due (${Math.abs(remaining)}d overdue)`,
        daysElapsed: elapsed,
        daysRemaining: remaining,
        nextDueDate,
        progressPct: 100,
      };
    }

    if (remaining <= 14) {
      return {
        state: 'due-soon',
        label: `Due in ${remaining}d`,
        daysElapsed: elapsed,
        daysRemaining: remaining,
        nextDueDate,
        progressPct,
      };
    }

    return {
      state: 'current',
      label: `Next in ${remaining}d`,
      daysElapsed: elapsed,
      daysRemaining: remaining,
      nextDueDate,
      progressPct,
    };
  }

  /**
   * Builds a strictly privacy-safe watchlist JSON for GitHub Actions 90-day background research.
   * ZERO serial numbers, purchase dates, prices, or personal comments are included.
   */
  function buildPrivacySafeWatchlist(firearms, intervalDays = DEFAULT_INTERVAL_DAYS) {
    const active = firearms.filter((f) => f.status !== 'Sold / Disposed');
    return {
      schemaVersion: 1,
      description:
        'Privacy-safe market valuation watchlist. Contains ONLY non-identifying firearm model/condition attributes for automated 90-day market value research. Never store serial numbers, purchase dates, or owner details here.',
      intervalDays,
      updatedAt: new Date().toISOString(),
      items: active.map((f) => ({
        watchId: f.watchId || f.id,
        make: f.make || '',
        model: f.model || '',
        variant: f.variant || '',
        caliber: f.caliber || '',
        category: f.category || '',
        barrelLength: f.barrelLength || '',
        condition: f.condition || 'Excellent (98%)',
        lastResearched: f.marketValueLastChecked || null,
        currentEstimatedValue: Number(f.marketValue) || null,
      })),
    };
  }

  /**
   * Attempts to fetch data/market-valuations.json hosted alongside the app on GitHub Pages.
   */
  async function fetchHostedValuations() {
    try {
      const resp = await fetch('./data/market-valuations.json?t=' + Date.now(), {
        cache: 'no-store',
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data || typeof data.valuations !== 'object') return null;
      return data;
    } catch (_err) {
      return null;
    }
  }

  /**
   * Matches incoming automated valuations against local firearms and finds pending updates
   * that are newer than the firearm's last researched date.
   */
  function findPendingUpdates(firearms, marketValuationsDoc) {
    if (!marketValuationsDoc || !marketValuationsDoc.valuations) return [];
    const updates = [];

    for (const f of firearms) {
      if (f.status === 'Sold / Disposed') continue;
      const key = f.watchId || f.id;
      const incoming = marketValuationsDoc.valuations[key];
      if (!incoming || !incoming.estimatedValue) continue;

      const incomingDate = (incoming.researchedAt || '').slice(0, 10);
      const currentDate = (f.marketValueLastChecked || '').slice(0, 10);
      const isNewer = !currentDate || (incomingDate && incomingDate > currentDate);
      const valueChanged = Number(incoming.estimatedValue) !== Number(f.marketValue || 0);

      if (isNewer || valueChanged) {
        updates.push({
          firearmId: f.id,
          watchId: key,
          title: `${f.make} ${f.model}`.trim(),
          oldValue: Number(f.marketValue) || 0,
          newValue: Number(incoming.estimatedValue),
          lowValue: Number(incoming.lowValue) || null,
          highValue: Number(incoming.highValue) || null,
          researchedAt: incomingDate || new Date().toISOString().slice(0, 10),
          source: incoming.source || '90-Day Automated Research',
          notes: incoming.notes || '',
          confidence: incoming.confidence || 'Medium',
        });
      }
    }
    return updates;
  }

  /**
   * Generates direct, pre-filled market research links for rapid manual verification.
   */
  function buildResearchLinks(firearm) {
    const query = [firearm.make, firearm.model, firearm.caliber].filter(Boolean).join(' ').trim();
    const encoded = encodeURIComponent(query);
    return [
      {
        name: 'TrueGunValue',
        url: `https://truegunvalue.com/search/${encoded}`,
        hint: 'Historical retail & private-party averages',
      },
      {
        name: 'GunBroker Completed',
        url: `https://www.gunbroker.com/All/search/completed?Keywords=${encoded}&Timeframe=1`,
        hint: 'Actual sold auction closing prices',
      },
      {
        name: 'GunsInternational',
        url: `https://www.gunsinternational.com/search-results.cfm?search_text=${encoded}`,
        hint: 'Collector & dealer market comps',
      },
      {
        name: 'Blue Book Search',
        url: `https://www.google.com/search?q=${encodeURIComponent(query + ' blue book of gun values market value')}`,
        hint: 'Condition-graded pricing references',
      },
    ];
  }

  /**
   * Renders a clean, dependency-free SVG sparkline/area chart for a firearm's valuation history.
   */
  function renderHistoryChartSvg(history, purchasePrice) {
    const points = (history || [])
      .filter((h) => h && Number.isFinite(Number(h.value)))
      .slice()
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));

    if (points.length === 0) {
      return '<div class="field-hint">No valuation history recorded yet. Add a market value check to start tracking appreciation over time.</div>';
    }

    const width = 480;
    const height = 140;
    const padX = 36;
    const padY = 20;

    const values = points.map((p) => Number(p.value));
    if (Number(purchasePrice) > 0) values.push(Number(purchasePrice));

    const minVal = Math.min(...values) * 0.92;
    const maxVal = Math.max(...values) * 1.06 || 100;
    const range = Math.max(1, maxVal - minVal);

    const xAt = (i) =>
      points.length === 1
        ? width / 2
        : padX + (i / (points.length - 1)) * (width - padX * 2);
    const yAt = (v) => height - padY - ((v - minVal) / range) * (height - padY * 2);

    const coords = points.map((p, i) => ({ x: xAt(i), y: yAt(Number(p.value)), p }));
    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

    const costLineY = Number(purchasePrice) > 0 ? yAt(Number(purchasePrice)) : null;

    const dots = coords
      .map(
        (c) => `
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="var(--accent-brass)" stroke="var(--bg-surface)" stroke-width="2">
          <title>${c.p.date}: $${Number(c.p.value).toLocaleString()} (${c.p.source || 'Check'})</title>
        </circle>`
      )
      .join('');

    const labels =
      points.length === 1
        ? `<text x="${coords[0].x}" y="${height - 4}" text-anchor="middle" font-size="10" fill="var(--ink-muted)">${points[0].date}</text>`
        : `
          <text x="${padX}" y="${height - 4}" text-anchor="start" font-size="10" fill="var(--ink-muted)">${points[0].date}</text>
          <text x="${width - padX}" y="${height - 4}" text-anchor="end" font-size="10" fill="var(--ink-muted)">${points[points.length - 1].date}</text>
        `;

    return `
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;overflow:visible;" role="img" aria-label="Market value history chart">
        ${
          costLineY !== null
            ? `<line x1="${padX}" y1="${costLineY.toFixed(1)}" x2="${width - padX}" y2="${costLineY.toFixed(1)}" stroke="var(--ink-muted)" stroke-dasharray="4 4" stroke-width="1" opacity="0.6" />
               <text x="${width - padX}" y="${Math.max(11, costLineY - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--ink-muted)">Cost Basis $${Number(purchasePrice).toLocaleString()}</text>`
            : ''
        }
        ${
          points.length > 1
            ? `<polyline fill="none" stroke="var(--accent-brass)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" points="${polyline}" />`
            : ''
        }
        ${dots}
        ${labels}
      </svg>
    `;
  }

  global.VaultValuation = {
    DEFAULT_INTERVAL_DAYS,
    addDaysIso,
    daysBetween,
    getValuationStatus,
    buildPrivacySafeWatchlist,
    fetchHostedValuations,
    findPendingUpdates,
    buildResearchLinks,
    renderHistoryChartSvg,
  };
})(window);
