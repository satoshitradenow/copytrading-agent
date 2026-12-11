import dotenv from "dotenv";
dotenv.config();

export type HyperliquidEnvironment = "main" | "testnet";

export interface RiskConfig {
  minPositionUsd: number;
  copyRatio: number;
  maxLeverage: number;
  maxNotionalUsd: number;
  inverse: boolean;
  maxSlippageBps: number;
}

export interface LeaderAllocation {
  address: `0x${string}`;
  weight: number;
}

export interface CopyTradingConfig {
  environment: HyperliquidEnvironment;
  leaderAddress: `0x${string}`;
  leaders: LeaderAllocation[];
  followerPrivateKey: `0x${string}` | undefined;
  followerAccountAddress: `0x${string}` | undefined;
  followerVaultAddress: `0x${string}` | undefined;
  perpDexs: string[];
  dryRun: boolean;
  reconciliationIntervalMs: number;
  refreshAccountIntervalMs: number;
  websocketAggregateFills: boolean;
  risk: RiskConfig;
}

/**
 * Normalize any env string to "main" or "testnet".
 * Never throws on unknown values – defaults to "main".
 */
function normalizeEnvironment(raw: string | undefined): HyperliquidEnvironment {
  if (!raw) return "main";

  const v = raw.toLowerCase().trim();
  if (v === "testnet") return "testnet";

  // Treat anything else as mainnet (production)
  return "main";
}

function readAddress(name: string): `0x${string}` | undefined {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return undefined;
  if (!/^0x[0-9a-f]{40}$/.test(value) || /^0x0{40}$/.test(value)) {
    throw new Error(`${name} must be a nonzero Hyperliquid address`);
  }
  return value as `0x${string}`;
}

export function loadConfig(): CopyTradingConfig {
  const environment = normalizeEnvironment(process.env.HYPERLIQUID_ENVIRONMENT);

  const dryRun = (process.env.DRY_RUN ?? "true") !== "false";
  const rawLeaders = process.env.LEADER_ALLOCATIONS?.trim();
  const leaders: LeaderAllocation[] = rawLeaders ? rawLeaders.split(",").map((entry) => {
    const [address, fraction, extra] = entry.trim().toLowerCase().split(":");
    const weight = Number(fraction);
    if (!address || !/^0x[0-9a-f]{40}$/.test(address) || /^0x0{40}$/.test(address) ||
        extra !== undefined || !(weight > 0 && weight <= 1)) {
      throw new Error("LEADER_ALLOCATIONS must contain address:fraction entries");
    }
    return { address: address as `0x${string}`, weight };
  }) : [];
  const leaderAddress = leaders[0]?.address ?? readAddress("LEADER_ADDRESS");
  const followerAccountAddress = readAddress("FOLLOWER_ACCOUNT_ADDRESS");
  const followerVaultAddress = readAddress("FOLLOWER_VAULT_ADDRESS");
  const followerPrivateKey = process.env.FOLLOWER_PRIVATE_KEY?.trim() as `0x${string}` | undefined;

  if (!leaderAddress) throw new Error("LEADER_ADDRESS or LEADER_ALLOCATIONS is required");
  if (!leaders.length) leaders.push({ address: leaderAddress, weight: 1 });
  if (leaders.reduce((sum, leader) => sum + leader.weight, 0) > 1 + 1e-9 ||
      new Set(leaders.map((leader) => leader.address)).size !== leaders.length) {
    throw new Error("Leader allocations must be unique and total at most 100%");
  }
  if (Boolean(followerAccountAddress) === Boolean(followerVaultAddress)) {
    throw new Error("Set exactly one of FOLLOWER_ACCOUNT_ADDRESS or FOLLOWER_VAULT_ADDRESS");
  }
  if (leaders.some(({ address }) => address === (followerAccountAddress ?? followerVaultAddress))) {
    throw new Error("Leader and destination must be different");
  }
  if (!dryRun && !followerPrivateKey) {
    throw new Error("FOLLOWER_PRIVATE_KEY is required for live execution");
  }

  // ==== Risk config ====
  const minPositionUsd = Number(process.env.MIN_POSITION_USD ?? "40"); // raise to 40 to avoid micro-orders
  const copyRatio = Number(process.env.COPY_RATIO ?? "1");
  const maxLeverage = Number(process.env.MAX_LEVERAGE ?? "25");
  const maxNotionalUsd = Number(process.env.MAX_NOTIONAL_USD ?? "1000000");
  const inverse = (process.env.INVERSE_COPY ?? "false") === "true";
  const maxSlippageBps = Number(
    process.env.MAX_SLIPPAGE_BPS ??
      process.env.SLIPPAGE_BPS ??
      "50"
  );

  const risk: RiskConfig = {
    minPositionUsd,
    copyRatio,
    maxLeverage,
    maxNotionalUsd,
    inverse,
    maxSlippageBps,
  };

  // ==== Timings / misc ====
  const syncIntervalMs = Number(process.env.SYNC_INTERVAL_MS ?? "60000");
  const reconciliationIntervalMs = Number(
    process.env.RECONCILIATION_INTERVAL_MS ?? String(syncIntervalMs)
  );
  const refreshAccountIntervalMs = Number(
    process.env.REFRESH_ACCOUNT_INTERVAL_MS ?? "300000"
  );
  const websocketAggregateFills =
    (process.env.WEBSOCKET_AGGREGATE_FILLS ?? "true") === "true";

  const perpDexs = [...new Set((process.env.HYPERLIQUID_PERP_DEXS ?? "")
    .split(",").map((dex) => dex.trim()).filter(Boolean))];
  const config: CopyTradingConfig = {
    environment,
    leaderAddress,
    leaders,
    followerPrivateKey,
    followerAccountAddress,
    followerVaultAddress,
    perpDexs,
    dryRun,
    reconciliationIntervalMs,
    refreshAccountIntervalMs,
    websocketAggregateFills,
    risk,
  };

  // Safety logs – you'll see these on Render startup.
  console.log("[CONFIG] Environment:", environment);
  console.log("[CONFIG] Leaders:", leaders);
  console.log("[CONFIG] Destination:", followerVaultAddress
    ? { type: "vault", address: followerVaultAddress }
    : { type: "account", address: followerAccountAddress });
  console.log("[CONFIG] Risk:", risk);
  console.log("[CONFIG] Dry run:", dryRun);

  return config;
}
