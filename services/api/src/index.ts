/**
 * Entry point.
 *
 * KOLO_SETTLEMENT=solana switches to the real chain path, which needs the settlement module's own env
 * (see packages/settlement/README.md). The default is the fake: it enforces balances and amounts but
 * moves nothing, and every result it returns is flagged `simulated`, which the app's proof.ts turns into
 * "no explorer link". Running without a chain is a supported mode, not a broken one.
 */
import { openDb } from './db.js';
import { Service } from './service.js';
import { createApp } from './http.js';
import { createFakeSettlement } from '../../../packages/settlement/src/fake.js';
import { createSolanaSettlement } from '../../../packages/settlement/src/solana.js';
import { settlementConfigFromEnv } from '../../../packages/settlement/src/config.js';
import type { Settlement } from '../../../packages/settlement/src/index.js';

const port = Number(process.env.PORT ?? 8787);

async function main() {
  const db = openDb();
  let settlement: Settlement;
  if (process.env.KOLO_SETTLEMENT === 'solana') {
    settlement = await createSolanaSettlement(settlementConfigFromEnv());
    console.log(`settlement: solana, custody ${settlement.custodyAddress}`);
  } else {
    settlement = createFakeSettlement({ custodyBalance: process.env.KOLO_FAKE_CUSTODY ?? '1000000000' });
    console.log('settlement: FAKE -- receipts are flagged simulated and carry no explorer link');
  }

  const apiKey = process.env.KOLO_API_KEY;
  const devEndpoints = process.env.KOLO_DEV_ENDPOINTS === '1';
  if (!apiKey) console.warn('warning: KOLO_API_KEY is unset, so every endpoint is open. Fine locally, not on a public URL.');
  const topupKey = process.env.KOLO_TOPUP_KEY;
  if (devEndpoints) console.warn('warning: KOLO_DEV_ENDPOINTS=1 -- /v1/dev/topup is open to any caller holding the api key. Local use only.');
  if (topupKey) console.log('top-up endpoint enabled, and requires the operator key (X-Topup-Key).');

  const app = createApp(new Service(db, settlement), { allowDevEndpoints: devEndpoints, ...(apiKey ? { apiKey } : {}), ...(topupKey ? { topupKey } : {}) });
  app.listen(port, () => {
    console.log(`kolocommute api on http://localhost:${port}`);
  });

  // Fly sends SIGTERM on every deploy and machine stop. Without this the process is killed mid-flight:
  // in-flight charges are cut off, and the WAL is left for the next start to recover instead of being
  // checkpointed into the database file. Closing the database runs that checkpoint.
  let closing = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      if (closing) return; // a second signal during shutdown should not re-enter this
      closing = true;
      console.log(`${signal} received, draining…`);
      app.close(() => {
        try {
          db.close();
        } catch (err) {
          console.error('closing the database failed:', err);
        }
        process.exit(0);
      });
      // Don't hang forever on a stuck connection; Fly will SIGKILL us shortly anyway.
      setTimeout(() => process.exit(0), 10_000).unref();
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
