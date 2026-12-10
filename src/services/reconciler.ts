/**
 * Reconciliation service for periodically syncing state from Hyperliquid API.
 *
 * Fetches full account snapshots for both leader and follower to ensure
 * in-memory state matches the exchange. This provides a fallback in case
 * WebSocket events are missed or state drifts.
 *
 * Runs on a configurable interval (default: 60 seconds).
 */

import type * as hl from "@nktkas/hyperliquid";
import type { CopyTradingConfig } from "../config/index.js";
import { logger, type Logger } from "../utils/logger.js";
import { LeaderState } from "../domain/leaderState.js";
import { FollowerState } from "../domain/followerState.js";

/**
 * Manages periodic reconciliation of leader and follower states.
 */
export class Reconciler {
  constructor(
    private readonly infoClient: hl.InfoClient,
    private readonly transport: Pick<hl.HttpTransport, "request">,
    private readonly config: CopyTradingConfig,
    private readonly leaderState: LeaderState,
    private readonly followerState: FollowerState,
    private readonly followerAddress: `0x${string}`,
    private readonly log: Logger = logger,
  ) {}

  /**
   * Performs a single reconciliation by fetching full clearinghouse state
   * for both leader and follower from the API.
   *
   * Fetches happen in parallel for efficiency.
   */
  async reconcileOnce() {
    const dexes = [undefined, ...this.config.perpDexs];
    const getAccount = async (user: `0x${string}`) => {
      const [states, mode] = await Promise.all([
        Promise.all(dexes.map((dex) => this.infoClient.clearinghouseState({
          user,
          ...(dex ? { dex } : {}),
        }))),
        this.transport.request<unknown>("info", { type: "userAbstraction", user }),
      ]);
      if (mode === "unifiedAccount") {
        const { balances } = await this.infoClient.spotClearinghouseState({ user });
        // Native and XYZ perps share one USDC collateral balance in this mode.
        const collateral = Number(balances.find((balance) => balance.coin === "USDC")?.total ?? 0);
        return { states, collateral };
      }
      if (mode === "standard" || mode === "disabled" || mode === "default" || mode === "dexAbstraction") {
        return { states, collateral: undefined };
      }
      throw new Error(`Unsupported Hyperliquid account mode: ${String(mode)}`);
    };
    const [leader, follower] = await Promise.all([
      getAccount(this.config.leaderAddress),
      getAccount(this.followerAddress),
    ]);

    this.leaderState.applyClearinghouseStates(leader.states, leader.collateral);
    this.followerState.applyClearinghouseStates(follower.states, follower.collateral);
    this.log.debug("Reconciled leader/follower states");
  }
}
