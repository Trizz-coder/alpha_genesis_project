import { ApiPromise, WsProvider, Keyring } from '@polkadot/api';
import { cryptoWaitReady } from '@polkadot/util-crypto';

const WS_ENDPOINT = process.env.PARACHAIN_WS || 'ws://127.0.0.1:9944';
const ADMIN_URI = process.env.ADMIN_SEED || '//Alice'; // Replace with encrypted keystore/env in prod

async function sendExtrinsic(api: ApiPromise, signer: any, tx: any, label: string) {
  return new Promise<void>((resolve, reject) => {
    tx.signAndSend(signer, ({ status, dispatchError }: any) => {
      if (dispatchError) {
        if (dispatchError.isModule) {
          const decoded = api.registry.findMetaError(dispatchError.asModule);
          reject(new Error(`[${label}] ${decoded.section}.${decoded.name}: ${decoded.docs.join(' ')}`));
        } else {
          reject(new Error(`[${label}] ${dispatchError.toString()}`));
        }
      } else if (status.isInBlock) {
        console.log(`✅ [${label}] Included in block: ${status.asInBlock.toHex()}`);
        resolve();
      }
    });
  });
}

async function main() {
  await cryptoWaitReady();
  const provider = new WsProvider(WS_ENDPOINT);
  const api = await ApiPromise.create({ provider });

  const keyring = new Keyring({ type: 'sr25519' });
  const admin = keyring.addFromUri(ADMIN_URI);
  const operator = keyring.addFromUri('//Bob');
  const guardian = keyring.addFromUri('//Charlie');

  console.log(`Connected to Alpha Genesis Parachain as Admin: ${admin.address}`);

  // 1. Bootstrap & Accept Admin Ownership
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.proposeAdmin(admin.address),
    'ProposeAdmin'
  );
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.acceptAdmin(),
    'AcceptAdmin'
  );

  // 2. Delegate RouteOperator & EmergencyGuardian roles
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.setRoles(operator.address, guardian.address),
    'SetRoles'
  );

  // 3. Register Wrapped Assets (Asset 1 = wBTC, Asset 2 = wETH)
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.registerAsset(1, '2100000000000000', '50000000000'),
    'RegisterAsset(wBTC)'
  );

  // 4. Configure ILP / Zone Route #101 using delegated RouteOperator key
  await sendExtrinsic(
    api,
    operator,
    api.tx.alphaGenesis.configureRoute(101, 4, 25, '10000000000', true),
    'ConfigureRoute(101)'
  );

  await api.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
