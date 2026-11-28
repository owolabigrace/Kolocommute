/**
 * The small public web surface. Two placeholders in the app pointed at nothing; both are answered here
 * rather than by standing up another service.
 *
 * `/` and `/favicon.ico` give EXPO_PUBLIC_DAPP_URI something real. The wallet's consent screen shows the
 * name and icon from the identity the app passes to Seeker Connect, and resolves `icon` relative to
 * `uri` -- so a URL that serves neither leaves the rider approving a connection to a blank nothing.
 *
 * `/fund` answers EXPO_PUBLIC_FUNDING_URL. It is deliberately NOT a LI.FI page, and that is worth stating
 * plainly: LI.FI moves real assets on mainnet, while a pass here is denominated in a test token we minted
 * on devnet. There is no bridge from mainnet to devnet and there cannot be one. So while the demo runs on
 * devnet, cross-chain funding is not "unfinished", it is not possible. This page credits a pass directly,
 * says so, and is gated by the operator key. When settlement moves to mainnet USDC, this becomes a real
 * LI.FI route and the page can be replaced without the app changing.
 */
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';

const YELLOW = '#FFC20E';
const INK = '#141210';

let iconCache: Buffer | null = null;
function icon(): Buffer | null {
  if (iconCache) return iconCache;
  // Relative to this file: src -> api -> services -> repo root. Same layout in the container.
  for (const p of ['../../../KoloCommute-Mobile/assets/icon.png']) {
    try {
      iconCache = readFileSync(new URL(p, import.meta.url));
      return iconCache;
    } catch {
      /* try the next location */
    }
  }
  return null;
}

export function sendIcon(res: ServerResponse) {
  const buf = icon();
  if (!buf) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
  res.end(buf);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><link rel="icon" href="/favicon.ico">
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin:0; padding:24px; font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
         background:${YELLOW}; color:${INK}; display:flex; justify-content:center; }
  main { width:100%; max-width:30rem; }
  .card { background:#fff; border:3px solid ${INK}; border-radius:14px; padding:20px; margin-bottom:16px; }
  h1 { font-size:1.5rem; margin:0 0 4px; } h2 { font-size:1rem; margin:0 0 10px; }
  code { word-break:break-all; font-size:.85rem; background:#f3f3f3; padding:2px 5px; border-radius:4px; }
  label { display:block; font-weight:600; font-size:.85rem; margin:14px 0 4px; }
  input { width:100%; padding:11px; font-size:1rem; border:2px solid ${INK}; border-radius:8px; background:#fff; color:${INK}; }
  button { width:100%; margin-top:16px; padding:13px; font-size:1rem; font-weight:700; cursor:pointer;
           background:${INK}; color:${YELLOW}; border:0; border-radius:8px; }
  button:disabled { opacity:.5; cursor:default; }
  .note { font-size:.85rem; opacity:.85; }
  .out { margin-top:14px; font-weight:600; }
  .err { color:#B00020; }
</style></head><body><main>${body}</main></body></html>`;
}

export function landingPage(): string {
  return page(
    'KoloCommute',
    `<div class="card">
      <h1>KoloCommute</h1>
      <p class="note">A cashless transit pass on Solana. This address identifies the app to your wallet
      when you approve a connection, and hosts its backend API.</p>
      <p class="note">Demo build: settlement runs on <strong>devnet</strong> with a test token, so balances
      are not real money.</p>
    </div>`,
  );
}

export function fundPage(wallet: string): string {
  const valid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet);
  if (!valid) {
    return page(
      'Top up',
      `<div class="card"><h1>Top up</h1>
       <p>Open this page from the KoloCommute app so it knows which pass to credit.</p></div>`,
    );
  }
  return page(
    'Top up',
    `<div class="card">
      <h1>Top up this pass</h1>
      <h2>Pass</h2><code>${esc(wallet)}</code>
      <p class="note" style="margin-top:14px">This demo settles on Solana <strong>devnet</strong> with a
      test token. Cross-chain funding through LI.FI moves real assets on mainnet, and nothing bridges
      mainnet to devnet &mdash; so for now a pass is credited directly here, by someone running the demo.</p>
      <form id="f">
        <label for="amt">Amount (USDC)</label>
        <input id="amt" type="text" inputmode="decimal" value="5" autocomplete="off">
        <label for="key">Operator key</label>
        <input id="key" type="password" placeholder="ask whoever is running the demo" autocomplete="off">
        <button id="b" type="submit">Credit this pass</button>
      </form>
      <div class="out" id="out"></div>
    </div>`
      .concat(`<script>
  const f=document.getElementById('f'),b=document.getElementById('b'),out=document.getElementById('out');
  f.addEventListener('submit',async e=>{
    e.preventDefault(); b.disabled=true; out.className='out'; out.textContent='Crediting…';
    try{
      const usdc=document.getElementById('amt').value.trim();
      if(!/^\\d+(\\.\\d{1,6})?$/.test(usdc)) throw new Error('Enter an amount like 5 or 2.50');
      const [w,fr='']=usdc.split('.');
      const minor=(BigInt(w)*1000000n+BigInt((fr+'000000').slice(0,6))).toString();
      const r=await fetch('/fund/credit',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({wallet:${JSON.stringify(wallet)},amount:minor,key:document.getElementById('key').value})});
      const j=await r.json();
      if(!r.ok) throw new Error(j.error?.message||'That did not work.');
      out.textContent='Done. Balance is now '+(Number(j.balance)/1e6).toFixed(2)+' USDC. Go back to the app.';
    }catch(err){ out.className='out err'; out.textContent=err.message; }
    finally{ b.disabled=false; }
  });
</script>`),
  );
}

/** Operator key only. The app's bearer key is not accepted here: it ships inside the APK. */
export function checkOperatorKey(given: string, expected: string | undefined): boolean {
  if (!expected) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
