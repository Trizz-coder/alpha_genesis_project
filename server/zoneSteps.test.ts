import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildZoneConfigSummary, buildZoneSteps, type ZoneStepsInput } from './zoneSteps.ts';

const hop = 'alpha14gdwg5uuucll6rhm37ge8e59zdx39ckrvq4rry';

test('set+valid mnemonic/counterparty + hop reads ready everywhere', () => {
  const z = buildZoneConfigSummary({
    mnemonicConfigured: true, mnemonicValid: true,
    counterpartyAddressConfigured: true, counterpartyAddressValid: true,
    hopAddress: hop, rpcConfigured: false, rpcUrlValid: true, publicRpcConfigured: false,
  });
  assert.equal(z.mnemonicState, 'set-valid');
  assert.equal(z.counterpartyState, 'set-valid');
  assert.equal(z.hopAddressConfigured, true);
  assert.equal(z.configReady, true);
  assert.match(z.summary, /ALPHA_ZONE_MNEMONIC=set-valid/);
  assert.doesNotMatch(z.summary, /MNEMONIC=unset/);
});

test('unset vs set-invalid are distinct, neither is ready', () => {
  const unset = buildZoneConfigSummary({
    mnemonicConfigured: false, mnemonicValid: false,
    counterpartyAddressConfigured: false, counterpartyAddressValid: false,
    hopAddress: null, rpcConfigured: false, rpcUrlValid: true, publicRpcConfigured: false,
  });
  assert.equal(unset.mnemonicState, 'unset');
  assert.equal(unset.configReady, false);
  const invalid = buildZoneConfigSummary({
    mnemonicConfigured: true, mnemonicValid: false,
    counterpartyAddressConfigured: true, counterpartyAddressValid: false,
    hopAddress: null, rpcConfigured: true, rpcUrlValid: false, publicRpcConfigured: false,
  });
  assert.equal(invalid.mnemonicState, 'set-invalid');
  assert.equal(invalid.counterpartyState, 'set-invalid');
  assert.equal(invalid.configReady, false);
});

test('step 6 action names only what is missing (RPC), not set+valid secrets', () => {
  const input: ZoneStepsInput = {
    hopAddress: hop, hopAddressValid: true,
    mnemonicConfigured: true, mnemonicValid: true,
    counterpartyAddressConfigured: true, counterpartyAddressValid: true,
    rpcConfigured: false, rpcUrlValid: true, rpcLive: false, rpcNetwork: null,
    expectedChainId: 'alphagenesiszone', counterpartyRpcLive: false,
    publicRpcConfigured: false, publicRpcUrl: null, publicRpcLive: false,
    balanceChecked: false, balanceAmount: null, minBalance: '1000', denom: 'stake',
    ibcTestTxHash: null,
  };
  const step6 = buildZoneSteps(input).find((s) => s.step === 6)!;
  assert.match(step6.detail, /mnemonic=set\+valid, counterparty=set\+valid/);
  assert.match(step6.travisAction!, /ALPHA_ZONE_RPC_URL/);
  assert.doesNotMatch(step6.travisAction!, /add ALPHA_ZONE_MNEMONIC/);
  assert.doesNotMatch(step6.travisAction!, /add ALPHA_ZONE_COUNTERPARTY_ADDRESS/);
});
