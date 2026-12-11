# Loan Estimate Calculator

Haven West Mortgage estimating calculator. The whole site is `index.html`; Netlify publishes it as is (see `netlify.toml`).
Saved estimates are stored in Supabase with sign-in.

`netlify/functions/market-rates.mjs` serves `/api/market-rates`: the latest Optimal Blue market averages (OBMMI, from FRED)
and the 30-day average SOFR (NY Fed). The page calls it on load and from the "Pull Optimal Blue averages" button, since
browsers can't read FRED directly.

FRED_API_KEY (optional, Netlify environment variable): a free FRED API key. With it the service reads FRED's official
data API, the dependable route for a server; without it, it uses FRED's public CSV download. If the averages don't
update, open `/api/market-rates` on the site: the reply's "errors" says what failed.
