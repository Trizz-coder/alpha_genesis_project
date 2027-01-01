// Per-operator live bot access + limit guards (pure, unit-tested).
// Identity for a bot always comes from the caller's session, never from a
// request parameter, so one operator can never reach another operator's
// bot or Travis's bot.

export interface BotLimits {
  bankrollCad: number;
  perTradeCad: number;
  maxTradesPerDay: number;
  dailyLossStopCad: number;
}

/** Hard ceilings for operator-set limits. Travis can change these later. */
export const OPERATOR_BOT_LIMIT_CEILINGS: BotLimits = {
  bankrollCad: 100,
  perTradeCad: 25,
  maxTradesPerDay: 10,
  dailyLossStopCad: 10,
};

export const OPERATOR_BOT_DEFAULT_LIMITS: BotLimits = {
  bankrollCad: 30,
  perTradeCad: 10,
  maxTradesPerDay: 10,
  dailyLossStopCad: 3,
};

/** Validate operator limits against ceilings; null means valid. */
export function validateOperatorLimits(limits: BotLimits): string | null {
  const c = OPERATOR_BOT_LIMIT_CEILINGS;
  if (
    ![limits.bankrollCad, limits.perTradeCad, limits.maxTradesPerDay, limits.dailyLossStopCad]
      .every((n) => Number.isFinite(n) && n > 0)
  ) {
    return 'All limits must be positive numbers.';
  }
  if (limits.bankrollCad > c.bankrollCad) return `Bankroll cap cannot exceed $${c.bankrollCad} CAD.`;
  if (limits.perTradeCad > c.perTradeCad) return `Per-trade cap cannot exceed $${c.perTradeCad} CAD.`;
  if (limits.perTradeCad > limits.bankrollCad) return 'Per-trade cap cannot exceed the bankroll cap.';
  if (!Number.isInteger(limits.maxTradesPerDay) || limits.maxTradesPerDay > c.maxTradesPerDay) {
    return `Trades per day cannot exceed ${c.maxTradesPerDay}.`;
  }
  if (limits.dailyLossStopCad > c.dailyLossStopCad) {
    return `Daily loss stop cannot exceed $${c.dailyLossStopCad} CAD.`;
  }
  if (limits.dailyLossStopCad > limits.bankrollCad) return 'Daily loss stop cannot exceed the bankroll cap.';
  return null;
}

/**
 * Cross-access guard: a caller may only ever reach their own bot.
 * If a request names a target email, it must match the caller exactly.
 */
export function botAccessDecision(
  callerEmail: string | null,
  requestedEmail: unknown,
): { allowed: boolean; status: number; error?: string } {
  if (!callerEmail) return { allowed: false, status: 401, error: 'Sign in first.' };
  if (requestedEmail !== undefined && requestedEmail !== null && String(requestedEmail).trim() !== '') {
    if (String(requestedEmail).trim().toLowerCase() !== callerEmail.trim().toLowerCase()) {
      return { allowed: false, status: 403, error: 'You can only access your own trading bot.' };
    }
  }
  return { allowed: true, status: 200 };
}
