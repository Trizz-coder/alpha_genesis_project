// scripts/generate-master-owner.ts
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto';
import { Keyring } from '@polkadot/keyring';

async function main() {
  await cryptoWaitReady();
  const mnemonic = mnemonicGenerate(12);
  const keyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
  const master = keyring.addFromUri(mnemonic, { name: 'AlphaGenesisMasterOwner' });

  console.log('MASTER_OWNER_NAME="Master Owner"');
  console.log(`MASTER_OWNER_ADDRESS="${master.address}"`);
  console.log(`MASTER_OWNER_MNEMONIC="${mnemonic}"`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
