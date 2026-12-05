export type CashOutAsset = 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM';

export type WithdrawMethod = 'interac' | 'eft';

export type CashOutStep =
  | 'awaiting_wallet_send'
  | 'deposit_pending'
  | 'selling'
  | 'fx_pending'
  | 'awaiting_withdraw'
  | 'withdraw_pending'
  | 'done'
  | 'failed';

export type CashOutQuote = {
  asset: CashOutAsset;
  amount: number;
  priceCad: number;
  grossCad: number;
  tradeFeeCad: number;
  fxFeeCad: number;
  withdrawFeeCad: number;
  netCad: number;
  withdrawMethod: WithdrawMethod;
  eta: string;
  feesAreEstimates: boolean;
  quotedAt: number;
  route: string;
};

export type KrakenBuyQuote = {
  asset: CashOutAsset;
  cadAmount: number;
  priceCad: number;
  feeCad: number;
  cryptoReceived: number;
  feesAreEstimates: boolean;
  quotedAt: number;
};

export type CashOutJobReceipt = {
  step: string;
  at: number;
  detail: string;
  txHash?: string;
  orderId?: string;
  refId?: string;
  amountCad?: number;
};

export type CashOutJob = {
  id: string;
  asset: CashOutAsset;
  amount: number;
  withdrawMethod: WithdrawMethod;
  apiWithdrawal: boolean;
  withdrawKeyName?: string;
  step: CashOutStep;
  quote: CashOutQuote;
  depositAddress?: string;
  depositMethod?: string;
  walletTxHash?: string;
  sellOrderId?: string;
  fxOrderId?: string;
  cadReceived?: number;
  withdrawRefId?: string;
  receipts: CashOutJobReceipt[];
  failure?: string;
  createdAt: number;
  updatedAt: number;
};

export type WalletSendInstruction = {
  signingFunction: string;
  toAddress: string;
  amount: string;
  plainWords: string;
};

export type BuyOption = {
  provider: 'Banxa' | 'Mercuryo';
  url: string;
  note: string;
};

export type CashOutServiceStatus = {
  krakenConfigured: boolean;
  withdrawKeyConfigured: boolean;
  banxaConfigured: boolean;
  mercuryoConfigured: boolean;
  supportedAssets: CashOutAsset[];
};

export const CASHOUT_ASSETS: ReadonlyArray<{
  symbol: CashOutAsset;
  name: string;
  routeSummary: string;
  orderMin: number;
}> = [
  { symbol: 'BTC', name: 'Bitcoin', routeSummary: 'BTC -> CAD (XXBTZCAD)', orderMin: 0.00006 },
  { symbol: 'ETH', name: 'Ethereum', routeSummary: 'ETH -> CAD (XETHZCAD)', orderMin: 0.002 },
  { symbol: 'SOL', name: 'Solana', routeSummary: 'SOL -> CAD (SOLCAD)', orderMin: 0.05 },
  { symbol: 'DOT', name: 'Polkadot', routeSummary: 'DOT -> USD -> CAD', orderMin: 3.9 },
  { symbol: 'ATOM', name: 'Cosmos', routeSummary: 'ATOM -> USD -> CAD', orderMin: 3.5 },
];

export const WITHDRAW_TERMS_META: Record<
  WithdrawMethod,
  { label: string; feeSummary: string; minCad: number; maxCad?: number; eta: string }
> = {
  interac: {
    label: 'Interac e-Transfer',
    feeSummary: '$10.00 CAD flat',
    minCad: 15,
    maxCad: 10000,
    eta: 'about an hour to a day',
  },
  eft: {
    label: 'EFT bank transfer',
    feeSummary: '0.35% of CAD amount',
    minCad: 50,
    eta: '2-5 business days',
  },
};
