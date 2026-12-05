// scripts/create-wallet.ts
import fs from 'fs';
import path from 'path';
import readline from 'readline/promises';
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto';
import { Keyring } from '@polkadot/keyring';

async function main() {
  await cryptoWaitReady();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const password = await rl.question('Enter a strong password to encrypt your keystore JSON: ');
  rl.close();

  if (!password || password.length < 10) {
    throw new Error('Password must be at least 10 characters.');
  }

  // 1. Generate 24-word cryptographic mnemonic locally
  const mnemonic = mnemonicGenerate(24);

  // 2. Derive Polkadot / Substrate Parachain Account (sr25519)
  const substrateKeyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
  const substratePair = substrateKeyring.addFromUri(mnemonic, {
    name: 'AlphaGenesis-MasterWallet',
  });

  // 3. Export password-encrypted Polkadot.js / SubWallet / Talisman-compatible JSON
  const encryptedJson = substratePair.toJson(password);
  const outDir = path.resolve(process.cwd(), '.keystore');
  fs.mkdirSync(outDir, { recursive: true });

  const filePath = path.join(outDir, `${substratePair.address}.json`);
  fs.writeFileSync(filePath, JSON.stringify(encryptedJson, null, 2), { mode: 0o600 });

  console.log('\n✅ Encrypted Wallet Created Locally');
  console.log(`   Public SS58 Address : ${substratePair.address}`);
  console.log(`   Keystore File       : ${filePath}`);
  console.log('\n⚠️  Write down your 24-word recovery phrase offline and clear your terminal:');
  console.log(`   ${mnemonic}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
