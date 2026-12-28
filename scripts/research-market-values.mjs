#!/usr/bin/env node
/**
 * Armory Ledger — Automated 90-Day Background Market Value Researcher
 *
 * Privacy-by-design:
 * - Reads ONLY `data/valuation-watchlist.json` (contains anonymous watchId, Make, Model,
 *   Variant, Caliber, Barrel Length, and NRA Condition Grade — ZERO serial numbers or PII).
 * - Checks each item against its `lastResearched` date and processes items >= 90 days old
 *   (or all items if FORCE_REFRESH=true or --force is passed).
 * - Queries live US secondary market valuation estimates using either:
 *     1. Gemini API with Google Search Grounding (recommended — set GEMINI_API_KEY secret)
 *     2. OpenAI API (optional fallback — set OPENAI_API_KEY secret)
 *     3. Dry-run / no-API mode (logs due items & direct research URLs without inventing prices)
 * - Writes results to `data/market-valuations.json` for one-click review inside Armory Ledger.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WATCHLIST_PATH = path.join(ROOT, 'data', 'valuation-watchlist.json');
const OUTPUT_PATH = path.join(ROOT, 'data', 'market-valuations.json');

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const FORCE = args.has('--force') || process.env.FORCE_REFRESH === 'true';

function daysSince(isoDate) {
  if (!isoDate) return Infinity;
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return Infinity;
  return Math.floor((Date.now() - d.getTime()) / 86400000);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(days) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

function buildPrompt(item) {
  const desc = [
    item.make,
    item.model,
    item.variant,
    item.caliber,
    item.barrelLength ? `${item.barrelLength} barrel` : '',
    `Category: ${item.category || 'Firearm'}`,
    `NRA Condition: ${item.condition || 'Excellent (98%)'}`,
  ]
    .filter(Boolean)
    .join(', ');

  return `You are a firearms market valuation analyst. Research current US secondary/used retail and completed auction prices (such as TrueGunValue, GunBroker completed listings, GunsInternational, and Blue Book of Gun Values) for the following firearm:

Firearm: ${desc}

Return ONLY a valid JSON object (no markdown fences, no commentary) with this exact schema:
{
  "estimatedValue": <number in USD representing realistic midpoint market value>,
  "lowValue": <number in USD representing conservative low comp>,
  "highValue": <number in USD representing strong retail/collector comp>,
  "confidence": "High" | "Medium" | "Low",
  "source": "<concise summary of market sources consulted>",
  "notes": "<1 concise sentence explaining condition/market trend>"
}`;
}

function extractJsonObject(text) {
  const trimmed = String(text || '').trim();
  const match = trimmed.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('Model response did not contain a JSON object.');
  const parsed = JSON.parse(match[0]);
  const est = Number(parsed.estimatedValue);
  if (!Number.isFinite(est) || est <= 0) {
    throw new Error('Invalid estimatedValue returned by model.');
  }
  return {
    estimatedValue: Math.round(est),
    lowValue: Number.isFinite(Number(parsed.lowValue)) ? Math.round(Number(parsed.lowValue)) : Math.round(est * 0.88),
    highValue: Number.isFinite(Number(parsed.highValue)) ? Math.round(Number(parsed.highValue)) : Math.round(est * 1.12),
    confidence: ['High', 'Medium', 'Low'].includes(parsed.confidence) ? parsed.confidence : 'Medium',
    source: String(parsed.source || 'Automated 90-Day Market Research').slice(0, 140),
    notes: String(parsed.notes || '').slice(0, 260),
  };
}

async function queryGemini(item, apiKey) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: buildPrompt(item) }] }],
      tools: [{ google_search: {} }],
      generationConfig: {
        temperature: 0.2,
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
  return extractJsonObject(text);
}

async function queryOpenAI(item, apiKey) {
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You are a precise US firearms market valuation analyst. Output strict JSON.' },
        { role: 'user', content: buildPrompt(item) },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`OpenAI API HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content || '';
  return extractJsonObject(text);
}

async function main() {
  const watchlist = JSON.parse(await fs.readFile(WATCHLIST_PATH, 'utf8'));
  const output = JSON.parse(await fs.readFile(OUTPUT_PATH, 'utf8'));
  const intervalDays = Number(watchlist.intervalDays) || 90;
  const items = Array.isArray(watchlist.items) ? watchlist.items : [];

  if (items.length === 0) {
    console.log('Watchlist is empty. Export/push data/valuation-watchlist.json from Armory Ledger to enable 90-day background research.');
    return;
  }

  const dueItems = items.filter((item) => FORCE || daysSince(item.lastResearched) >= intervalDays);
  console.log(`Found ${items.length} watchlist item(s); ${dueItems.length} due for ${intervalDays}-day market research.`);

  if (dueItems.length === 0) {
    console.log('All items are within their 90-day valuation window. Nothing to update.');
    return;
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();

  if (!geminiKey && !openaiKey) {
    console.log('No GEMINI_API_KEY or OPENAI_API_KEY secret configured.');
    console.log('To enable automated price lookups, add GEMINI_API_KEY (recommended, uses live Google Search grounding) in GitHub Repo -> Settings -> Secrets and variables -> Actions.');
    dueItems.forEach((it) => {
      const q = encodeURIComponent(`${it.make} ${it.model} ${it.caliber}`.trim());
      console.log(`- DUE [${it.watchId}] ${it.make} ${it.model} (${it.condition}): https://truegunvalue.com/search/${q}`);
    });
    return;
  }

  let updatedCount = 0;
  for (const item of dueItems) {
    const label = `${item.make} ${item.model} (${item.caliber || 'N/A'})`;
    try {
      console.log(`Researching: ${label}...`);
      const result = geminiKey
        ? await queryGemini(item, geminiKey)
        : await queryOpenAI(item, openaiKey);

      output.valuations[item.watchId] = {
        ...result,
        researchedAt: todayIso(),
        nextDueAt: addDaysIso(intervalDays),
        provider: geminiKey ? 'Gemini + Google Search Grounding' : 'OpenAI',
      };
      item.lastResearched = todayIso();
      item.currentEstimatedValue = result.estimatedValue;
      updatedCount++;
      console.log(`  -> $${result.estimatedValue} (Range $${result.lowValue}–$${result.highValue}, ${result.confidence})`);
    } catch (err) {
      console.error(`  -> Failed for ${label}: ${err.message}`);
    }
  }

  if (DRY_RUN) {
    console.log(`[Dry Run] Would write ${updatedCount} valuation updates.`);
    return;
  }

  if (updatedCount > 0) {
    output.lastRunAt = new Date().toISOString();
    output.intervalDays = intervalDays;
    watchlist.updatedAt = new Date().toISOString();
    await fs.writeFile(OUTPUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
    await fs.writeFile(WATCHLIST_PATH, JSON.stringify(watchlist, null, 2) + '\n', 'utf8');
    console.log(`Saved ${updatedCount} updated market valuation(s) to data/market-valuations.json.`);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
