export type BrainActionName =
  | 'run_full_system_repair'
  | 'refresh_live_feeds'
  | 'navigate_to_screen'
  | 'fix_app_state_issue'
  | 'manage_bot_or_paper_trade'
  | 'inspect_diagnostics'
  | 'verify_reserves_and_settlement';

export interface BrainPlannedAction {
  id?: string;
  name: BrainActionName;
  args: Record<string, unknown>;
}

export interface BrainActionReceipt {
  name: string;
  ok: boolean;
  summary: string;
  details?: string[];
}
