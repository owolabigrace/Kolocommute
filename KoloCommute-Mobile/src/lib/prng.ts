/**
 * tweetnacl needs a secure random source. Hermes does not guarantee crypto.getRandomValues, so we route
 * tweetnacl's PRNG through expo-crypto. Import this file once, before any key generation (done in app/_layout).
 */
import nacl from 'tweetnacl';
import * as Crypto from 'expo-crypto';

nacl.setPRNG((x: Uint8Array, n: number) => {
  const bytes = Crypto.getRandomBytes(n);
  for (let i = 0; i < n; i++) x[i] = bytes[i]!;
});
