export interface RiskPolicy {
  globalKillSwitchActive: boolean;
  maxSingleOrderUsd: number;
  maxDailyLossUsd: number;
  maxSinglePositionPct: number; // e.g., 0.25 = 25% of portfolio
  autoExecuteLimitUsd: number;  // Above this requires explicit user tap/2FA
  dailyCashOutLimitCad: number;
  allowExtendedHours: boolean;
}

export interface ProposedTradeOrder {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  estimatedPriceUsd: number;
  source: 'AI_COPILOT' | 'USER_MANUAL';
  userExplicitlyConfirmed: boolean;
  isMarketOpen: boolean;
}

export interface PortfolioSnapshot {
  totalEquityUsd: number;
  settledBuyingPowerUsd: number;
  realizedPnlTodayUsd: number;
  currentSymbolExposureUsd: number;
  kycVerified: boolean;
  isDemoEnvironment: boolean;
}

export interface GuardrailVerdict {
  approved: boolean;
  requiresStepUpApproval: boolean;
  reasons: string[];
  complianceFlags: string[];
}

export function evaluateTradeGuardrails(
  order: ProposedTradeOrder,
  portfolio: PortfolioSnapshot,
  policy: RiskPolicy
): GuardrailVerdict {
  const reasons: string[] = [];
  const complianceFlags: string[] = [];
  const orderNotionalUsd = order.quantity * order.estimatedPriceUsd;

  if (policy.globalKillSwitchActive) {
    reasons.push('Global trading kill switch is active.');
  }

  if (!portfolio.kycVerified && !portfolio.isDemoEnvironment) {
    reasons.push('KYC verification required before live market execution.');
  }

  if (!order.isMarketOpen && !policy.allowExtendedHours) {
    reasons.push('Regular market hours closed and extended-hours trading is disabled.');
  }

  if (orderNotionalUsd > policy.maxSingleOrderUsd) {
    reasons.push(`Order ($${orderNotionalUsd.toFixed(2)}) exceeds max single order cap ($${policy.maxSingleOrderUsd}).`);
  }

  if (order.side === 'BUY' && orderNotionalUsd > portfolio.settledBuyingPowerUsd) {
    reasons.push('Insufficient settled buying power.');
  }

  if (portfolio.realizedPnlTodayUsd <= -Math.abs(policy.maxDailyLossUsd)) {
    reasons.push('Daily loss limit reached; automated buying halted.');
  }

  if (order.side === 'BUY' && portfolio.totalEquityUsd > 0) {
    const projectedExposure = (portfolio.currentSymbolExposureUsd + orderNotionalUsd) / portfolio.totalEquityUsd;
    if (projectedExposure > policy.maxSinglePositionPct) {
      reasons.push(`Position concentration (${(projectedExposure * 100).toFixed(1)}%) exceeds ${(policy.maxSinglePositionPct * 100).toFixed(0)}% cap.`);
    }
  }

  const requiresStepUpApproval =
    order.source === 'AI_COPILOT' &&
    orderNotionalUsd > policy.autoExecuteLimitUsd &&
    !order.userExplicitlyConfirmed;

  if (requiresStepUpApproval) {
    reasons.push(`AI trade exceeds $${policy.autoExecuteLimitUsd} autonomous limit; explicit user approval required.`);
  }

  return {
    approved: reasons.length === 0,
    requiresStepUpApproval,
    reasons,
    complianceFlags,
  };
}

export function evaluateCashOutCompliance(
  amountCad: number,
  bankAccountHolderMatchesKyc: boolean,
  dailyWithdrawnSoFarCad: number,
  policy: RiskPolicy
): GuardrailVerdict {
  const reasons: string[] = [];
  const complianceFlags: string[] = [];

  if (!bankAccountHolderMatchesKyc) {
    reasons.push('Destination bank account holder name must match KYC-verified profile.');
  }

  if (dailyWithdrawnSoFarCad + amountCad > policy.dailyCashOutLimitCad) {
    reasons.push(`Exceeds daily bank withdrawal limit of $${policy.dailyCashOutLimitCad} CAD.`);
  }

  // FINTRAC Canadian AML reporting thresholds
  if (amountCad >= 1000) {
    complianceFlags.push('FINTRAC_TRAVEL_RULE_PAYLOAD_REQUIRED');
  }
  if (amountCad >= 10000) {
    complianceFlags.push('FINTRAC_LVCTR_24H_THRESHOLD_LOGGED');
  }

  return {
    approved: reasons.length === 0,
    requiresStepUpApproval: true, // Always require 2FA/biometric confirmation on bank payouts
    reasons,
    complianceFlags,
  };
}

export const DEFAULT_RISK_POLICY: RiskPolicy = {
  globalKillSwitchActive: false,
  maxSingleOrderUsd: 25_000,
  maxDailyLossUsd: 2_500,
  maxSinglePositionPct: 0.35,
  autoExecuteLimitUsd: 1_000,
  dailyCashOutLimitCad: 10_000,
  allowExtendedHours: true,
};

const RISK_POLICY_STORAGE_KEY = 'alpha_genesis_risk_policy_v1';

export function loadRiskPolicy(): RiskPolicy {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_RISK_POLICY };
    const raw = localStorage.getItem(RISK_POLICY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RISK_POLICY };
    const parsed = JSON.parse(raw) as Partial<RiskPolicy>;
    return {
      globalKillSwitchActive: Boolean(parsed.globalKillSwitchActive),
      maxSingleOrderUsd:
        typeof parsed.maxSingleOrderUsd === 'number' && parsed.maxSingleOrderUsd > 0
          ? parsed.maxSingleOrderUsd
          : DEFAULT_RISK_POLICY.maxSingleOrderUsd,
      maxDailyLossUsd:
        typeof parsed.maxDailyLossUsd === 'number' && parsed.maxDailyLossUsd > 0
          ? parsed.maxDailyLossUsd
          : DEFAULT_RISK_POLICY.maxDailyLossUsd,
      maxSinglePositionPct:
        typeof parsed.maxSinglePositionPct === 'number' &&
        parsed.maxSinglePositionPct > 0 &&
        parsed.maxSinglePositionPct <= 1
          ? parsed.maxSinglePositionPct
          : DEFAULT_RISK_POLICY.maxSinglePositionPct,
      autoExecuteLimitUsd:
        typeof parsed.autoExecuteLimitUsd === 'number' && parsed.autoExecuteLimitUsd >= 0
          ? parsed.autoExecuteLimitUsd
          : DEFAULT_RISK_POLICY.autoExecuteLimitUsd,
      dailyCashOutLimitCad:
        typeof parsed.dailyCashOutLimitCad === 'number' && parsed.dailyCashOutLimitCad > 0
          ? parsed.dailyCashOutLimitCad
          : DEFAULT_RISK_POLICY.dailyCashOutLimitCad,
      allowExtendedHours:
        typeof parsed.allowExtendedHours === 'boolean'
          ? parsed.allowExtendedHours
          : DEFAULT_RISK_POLICY.allowExtendedHours,
    };
  } catch {
    return { ...DEFAULT_RISK_POLICY };
  }
}

export function saveRiskPolicy(policy: RiskPolicy): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RISK_POLICY_STORAGE_KEY, JSON.stringify(policy));
    }
  } catch {
    // ignore storage errors
  }
}
