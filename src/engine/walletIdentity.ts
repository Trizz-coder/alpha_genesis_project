export const genesisKeyWalletIdentity = {
  name: "Genesis Key Wallet",
  shortName: "Genesis Key",
  id: "genesis-key-wallet",
  ecosystem: "Alpha Genesis",
} as const;

export type GenesisKeyWalletIdentity = typeof genesisKeyWalletIdentity;

export const alphaGenesisNetworkConfig = {
  chainId: "alpha-genesis-mainnet",
  chainName: "Alpha Genesis",
  walletId: "genesis-key-wallet",
  rpcEndpoints: {
    mainnet: "https://rpc.alphagenesis.network",
    testnet: "https://testnet-rpc.alphagenesis.network",
  },
  nativeAsset: {
    symbol: "GEN",
    name: "Alpha Genesis",
    decimals: 18,
  },
  wrappedAssets: [
    {
      symbol: "AGW",
      name: "Alpha Genesis Wrapped",
      underlying: ["BTC", "ETH"],
      decimals: 18,
    },
  ],
} as const;

export type AlphaGenesisNetworkConfig = typeof alphaGenesisNetworkConfig;

