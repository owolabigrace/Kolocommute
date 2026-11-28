/** The guards that only matter once the service has a public URL. */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/db.js';
import { Service } from '../src/service.js';
import { createApp } from '../src/http.js';
import { createFakeSettlement } from '../../../packages/settlement/src/fake.js';

async function serve(opts: { apiKey?: string; allowDevEndpoints?: boolean; topupKey?: string } = {}) {
  const svc = new Service(openDb(':memory:'), createFakeSettlement({}));
  const app = createApp(svc, opts);
  await new Promise<void>((r) => app.listen(0, r));
  const { port } = app.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => app.close(() => r())),
  };
}

test('with KOLO_API_KEY set, /v1 needs the key but /health stays open', async () => {
  const s = await serve({ apiKey: 'sekret' });
  try {
    assert.equal((await fetch(`${s.url}/health`)).status, 200, 'health must not need a key, or probes fail');
    assert.equal((await fetch(`${s.url}/v1/routes`)).status, 401);
    assert.equal((await fetch(`${s.url}/v1/routes`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await fetch(`${s.url}/v1/routes`, { headers: { authorization: 'Bearer sekret' } })).status, 200);
  } finally {
    await s.close();
  }
});

test('without a key configured the gate is off, so local work is unaffected', async () => {
  const s = await serve();
  try {
    assert.equal((await fetch(`${s.url}/v1/routes`)).status, 200);
  } finally {
    await s.close();
  }
});

test('the dev top-up endpoint is absent unless explicitly enabled', async () => {
  const s = await serve();
  try {
    const res = await fetch(`${s.url}/v1/dev/topup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ wallet: 'x', amount: '999999999' }),
    });
    assert.equal(res.status, 404, 'free money must not be reachable by default');
  } finally {
    await s.close();
  }
});

test('a burst from one caller is rate limited rather than served', async () => {
  const s = await serve();
  try {
    let limited = 0;
    for (let i = 0; i < 80; i++) {
      const res = await fetch(`${s.url}/v1/routes`);
      if (res.status === 429) limited += 1;
    }
    // Wallet addresses are public on chain, so unmetered reads would let anyone walk a rider's history.
    assert.ok(limited > 0, 'expected the limiter to refuse part of an 80-request burst');
  } finally {
    await s.close();
  }
});

test('the top-up endpoint needs the operator key, which never ships in the app', async () => {
  const s = await serve({ topupKey: 'operator-only' });
  try {
    const post = (headers: Record<string, string>) =>
      fetch(`${s.url}/v1/dev/topup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ wallet: 'FakeWallet1111111111111111111111111111111', amount: '1000' }),
      });
    // The app's bearer key is extractable from the APK, so it must not be sufficient to mint balance.
    assert.equal((await post({})).status, 404);
    assert.equal((await post({ 'x-topup-key': 'guess' })).status, 404, 'a wrong key must look like absence');
    assert.equal((await post({ 'x-topup-key': 'operator-only' })).status, 200);
  } finally {
    await s.close();
  }
});

test('the public web surface answers without the app key', async () => {
  const wallet = 'CaF4ktUVa6UxrtfKtVKwXEKBFxnVGQ7PugUn14aJMt6k';
  const s = await serve({ apiKey: 'app-key', topupKey: 'operator-only' });
  try {
    // A wallet opening the dapp URI, and a browser opening the funding link, carry no bearer key.
    const root = await fetch(`${s.url}/`);
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type') ?? '', /text\/html/);

    const ico = await fetch(`${s.url}/favicon.ico`);
    assert.equal(ico.status, 200, 'the consent screen resolves the icon relative to the dapp uri');
    assert.equal(ico.headers.get('content-type'), 'image/png');

    const fund = await fetch(`${s.url}/fund?to=${wallet}`);
    assert.equal(fund.status, 200);
    assert.ok((await fund.text()).includes(wallet), 'the page must name the pass it will credit');
  } finally {
    await s.close();
  }
});

test('crediting from the funding page needs the operator key, not the app key', async () => {
  const wallet = 'CaF4ktUVa6UxrtfKtVKwXEKBFxnVGQ7PugUn14aJMt6k';
  const s = await serve({ apiKey: 'app-key', topupKey: 'operator-only' });
  const credit = (key: string, amount = '5000000') =>
    fetch(`${s.url}/fund/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ wallet, amount, key }),
    });
  try {
    assert.equal((await credit('')).status, 403);
    assert.equal((await credit('app-key')).status, 403, 'the APK-embedded key must not mint balance');
    const ok = await credit('operator-only');
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { balance: string }).balance, '5000000');
    // An absurd amount is refused, so a slip of the keyboard cannot mint a fortune.
    assert.equal((await credit('operator-only', '99999999999')).status, 400);
  } finally {
    await s.close();
  }
});
