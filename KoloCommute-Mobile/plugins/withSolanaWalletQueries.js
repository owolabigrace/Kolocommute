/**
 * Android 11+ package visibility: lets the app discover Solana wallet apps that register the
 * `solana-wallet:` association scheme (Mobile Wallet Adapter). Duplicates with the Seeker Connect
 * library's own manifest entries are harmless; the manifest merger de-duplicates them.
 */
const { withAndroidManifest } = require('expo/config-plugins');

module.exports = function withSolanaWalletQueries(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.queries = manifest.queries ?? [];
    const queries = manifest.queries[0] ?? (manifest.queries[0] = {});
    queries.intent = queries.intent ?? [];
    const hasScheme = (scheme) =>
      queries.intent.some((i) => (i.data ?? []).some((d) => d.$?.['android:scheme'] === scheme));
    if (!hasScheme('solana-wallet')) {
      queries.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        category: [{ $: { 'android:name': 'android.intent.category.BROWSABLE' } }],
        data: [{ $: { 'android:scheme': 'solana-wallet' } }],
      });
    }
    return cfg;
  });
};
