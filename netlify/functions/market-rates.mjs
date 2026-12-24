// Serves the latest Optimal Blue market averages (OBMMI, published on FRED) and the 30-day average SOFR (NY Fed)
// at /api/market-rates. The calculator page calls this on load and from its "Pull Optimal Blue averages" button,
// because browsers can't read FRED directly.
//
// Two ways to read FRED:
//  1. FRED's official data API, used when the Netlify environment variable FRED_API_KEY is set (free key from
//     fredaccount.stlouisfed.org). This is the dependable route for a server.
//  2. Otherwise FRED's public CSV download, asked once for all five series, the way a browser would.
// Both run at once (Netlify allows a function about 10 seconds). If both fail, the reply says why in "errors" (open /api/market-rates in a browser to read it).

const OBMMI = { CONV: 'OBMMIC30YF', FHA: 'OBMMIFHA30YF', VA: 'OBMMIVA30YF', USDA: 'OBMMIUSDA30YF', JUMBO: 'OBMMIJUMBO30YF' };
const FRED_API = 'https://api.stlouisfed.org/fred/series/observations';
const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const SOFR_URL = 'https://markets.newyorkfed.org/api/rates/secured/sofrai/last/1.json';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function getText(url, label, ms = 7000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': BROWSER_UA, Accept: 'text/csv,application/json,text/plain,*/*' } });
    if (!r.ok) throw new Error(label + ' answered HTTP ' + r.status);
    return await r.text();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error(label + ' took longer than ' + ms / 1000 + 's');
    throw e instanceof Error && e.message.startsWith(label) ? e : new Error(label + ': ' + (e && e.message || e));
  } finally { clearTimeout(t); }
}

const since = days => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);

async function viaApi(key) {
  const market = {}, dates = {}, errors = [];
  await Promise.all(Object.entries(OBMMI).map(async ([prog, id]) => {
    try {
      const q = new URLSearchParams({ series_id: id, api_key: key, file_type: 'json', sort_order: 'desc', limit: '15', observation_start: since(45) });
      const j = JSON.parse(await getText(FRED_API + '?' + q, 'FRED API (' + id + ')', 8500));
      const o = (j.observations || []).find(x => parseFloat(x.value) > 0);
      if (o) { market[prog] = parseFloat(o.value); dates[prog] = o.date; } else errors.push('FRED API (' + id + '): no recent value');
    } catch (e) { errors.push(String(e.message || e)); }
  }));
  return { market, dates, errors };
}

async function viaCsv() {
  const market = {}, dates = {}, errors = [];
  try {
    const txt = await getText(FRED_CSV + '?id=' + Object.values(OBMMI).join(',') + '&cosd=' + since(45), 'FRED download', 8500);
    const rows = txt.trim().split(/\r?\n/).map(l => l.split(',').map(c => c.trim()));
    if (rows.length < 2 || !/^\d{4}-\d{2}-\d{2}/.test(rows[rows.length - 1][0] || '')) throw new Error('FRED download: unexpected reply (' + txt.slice(0, 60).replace(/\s+/g, ' ') + ')');
    const head = rows[0];
    for (const [prog, id] of Object.entries(OBMMI)) {
      const c = head.indexOf(id); if (c < 0) continue;
      for (let i = rows.length - 1; i > 0; i--) { const x = parseFloat(rows[i][c]); if (x > 0) { market[prog] = x; dates[prog] = rows[i][0]; break; } }
    }
  } catch (e) { errors.push(String(e.message || e)); }
  return { market, dates, errors };
}

async function sofr30() {
  try {
    const j = JSON.parse(await getText(SOFR_URL, 'NY Fed SOFR', 5000)), x = j && j.refRates && j.refRates[0], v = x && parseFloat(x.average30day);
    return v > 0 ? { sofr: v, sofrDate: x.effectiveDate || '' } : {};
  } catch (e) { return { sofrError: String(e.message || e) }; }
}

// the key from FRED_API_KEY, or from any other variable whose name mentions FRED (a typo or space in the name);
// a FRED key is 32 letters and numbers. Only variable names are ever shown, never values.
function findKey() {
  const env = { ...process.env };
  try { if (globalThis.Netlify && Netlify.env && Netlify.env.toObject) Object.assign(env, Netlify.env.toObject()); } catch (e) {}
  const fredNames = Object.keys(env).filter(n => /fred/i.test(n));
  const names = ['FRED_API_KEY', ...fredNames.filter(n => n !== 'FRED_API_KEY')];
  for (const n of names) { const v = String(env[n] || '').trim(); if (/^[A-Za-z0-9]{20,64}$/.test(v)) return { key: v, keyName: n, fredNames }; }
  return { key: '', keyName: '', fredNames };
}

export default async () => {
  const t0 = Date.now(), { key, keyName, fredNames } = findKey();
  // Netlify stops a function at about 10 seconds, so every lookup runs at the same time and gets under 9
  const sP = sofr30(), cP = viaCsv(), a = key ? await viaApi(key) : { market: {}, dates: {}, errors: [] };
  // the official API is enough when it answers; the download is only waited for when it didn't
  const c = Object.keys(a.market).length ? { market: {}, dates: {}, errors: [] } : await cP, s = await sP;
  const m = { market: { ...c.market, ...a.market }, dates: { ...c.dates, ...a.dates }, errors: [...a.errors, ...c.errors] };
  const ok = Object.keys(m.market).length > 0;
  const body = { market: ok ? m.market : null, marketDate: Object.values(m.dates).sort().pop() || '', marketDates: m.dates,
    source: 'Optimal Blue OBMMI via FRED' + (key ? ' (API key from ' + keyName + ')' : ' (no API key: ' + (fredNames.length ? 'found ' + fredNames.join(', ') + ' but no usable key' : 'no FRED_API_KEY reached this function') + ')'), ...s, fetchedAt: new Date().toISOString(), ms: Date.now() - t0 };
  if (m.errors.length) body.errors = m.errors.map(e => key ? e.split(key).join('***') : e);
  return new Response(JSON.stringify(body, null, 1), {
    status: ok ? 200 : 502,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': ok ? 'public, max-age=3600, stale-while-revalidate=3600' : 'no-store'
    }
  });
};

export const config = { path: '/api/market-rates' };
