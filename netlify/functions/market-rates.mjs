// Serves the latest Optimal Blue market averages (OBMMI, published on FRED) and the 30-day average SOFR (NY Fed)
// at /api/market-rates. The calculator page calls this on load and from its "Pull Optimal Blue averages" button,
// because browsers can't read FRED directly. No API key is needed.

const OBMMI = { CONV: 'OBMMIC30YF', FHA: 'OBMMIFHA30YF', VA: 'OBMMIVA30YF', USDA: 'OBMMIUSDA30YF', JUMBO: 'OBMMIJUMBO30YF' };
const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const SOFR_URL = 'https://markets.newyorkfed.org/api/rates/secured/sofrai/last/1.json';

async function getText(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'hw-loanestimator/1.0', Accept: 'text/csv,application/json,*/*' } });
    if (!r.ok) throw new Error(url.split('?')[0] + ' answered ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

// one CSV per series: FRED's multi-series CSV can drop a column when one series lags, so each is read on its own
async function marketAverages() {
  const from = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
  const market = {}, dates = {}, errors = [];
  await Promise.all(Object.entries(OBMMI).map(async ([prog, id]) => {
    try {
      const rows = (await getText(FRED_CSV + '?id=' + id + '&cosd=' + from)).trim().split(/\r?\n/).map(l => l.split(','));
      if (rows.length < 2 || !/^\s*\d{4}-\d{2}-\d{2}/.test(rows[rows.length - 1][0] || '')) throw new Error(id + ': unexpected reply');
      for (let i = rows.length - 1; i > 0; i--) {
        const x = parseFloat(rows[i][1]);
        if (x > 0) { market[prog] = x; dates[prog] = rows[i][0].trim(); break; }
      }
    } catch (e) { errors.push(String(e.message || e)); }
  }));
  const marketDate = Object.values(dates).sort().pop() || '';
  return { market, marketDate, marketDates: dates, errors };
}

async function sofr30() {
  try {
    const j = JSON.parse(await getText(SOFR_URL)), x = j && j.refRates && j.refRates[0], v = x && parseFloat(x.average30day);
    return v > 0 ? { sofr: v, sofrDate: x.effectiveDate || '' } : {};
  } catch (e) { return { sofrError: String(e.message || e) }; }
}

export default async () => {
  const [m, s] = await Promise.all([marketAverages(), sofr30()]);
  const ok = Object.keys(m.market).length > 0;
  const body = { market: ok ? m.market : null, marketDate: m.marketDate, marketDates: m.marketDates, source: 'Optimal Blue OBMMI via FRED', ...s, fetchedAt: new Date().toISOString() };
  if (m.errors.length) body.errors = m.errors;
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 502,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      // browsers always ask again; Netlify's edge keeps an answer for up to an hour so FRED isn't asked on every visit
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': ok ? 'public, max-age=3600, stale-while-revalidate=3600' : 'no-store'
    }
  });
};

export const config = { path: '/api/market-rates' };
