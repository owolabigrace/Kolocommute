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

  createApp(new Service(db, settlement), { allowDevEndpoints: process.env.KOLO_DEV_ENDPOINTS === '1' }).listen(port, () => {
    console.log(`kolocommute api on http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
