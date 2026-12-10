import assert from "node:assert/strict";
import { test } from "node:test";
import { ExchangeClient } from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";
import { assertRegularAccountRoute } from "../dist/clients/hyperliquid.js";
import { loadConfig } from "../dist/config/index.js";
import { combineLeaderTargets, LeaderState } from "../dist/domain/leaderState.js";
import { FollowerState } from "../dist/domain/followerState.js";
import { MarketMetadataService } from "../dist/services/marketMetadata.js";
import { Reconciler } from "../dist/services/reconciler.js";
import { TradeExecutor } from "../dist/services/tradeExecutor.js";

const leader = "0x1111111111111111111111111111111111111111";
const vault = "0x2222222222222222222222222222222222222222";
const privateKey = `0x${"3".repeat(64)}`;

function state(equity, coin, size, price) {
  return {
    marginSummary: { accountValue: equity, totalNtlPos: "0", totalMarginUsed: "0" },
    withdrawable: equity,
    assetPositions: coin ? [{
      type: "oneWay",
      position: {
        coin, szi: size, entryPx: price, positionValue: "10000",
        marginUsed: "1000", leverage: { value: 5 }, liquidationPx: null,
      },
    }] : [],
  };
}

async function runSync(dryRun, failDex = false, unified = false, route = {}) {
  const submitted = [];
  const plans = [];
  const snapshots = [];
  const log = {
    debug() {}, warn() {}, error() {},
    info(message, data) {
      if (message === "Dry run: planned copy orders") plans.push(data);
    },
  };
  const infoClient = {
    perpDexs: async () => [null, { name: "test" }, { name: "xyz" }],
    async metaAndAssetCtxs(options) {
      return options?.dex
        ? [{ universe: [{ name: "xyz:BRENTOIL", szDecimals: 2 }] }, [{ markPx: "88.553" }]]
        : [{ universe: [{ name: "ETH", szDecimals: 4 }] }, [{ markPx: "1477.12" }]];
    },
    async spotClearinghouseState() {
      return { balances: [{ coin: "USDC", total: "500000" }] };
    },
    async clearinghouseState({ user, dex }) {
      snapshots.push([user, dex]);
      if (dex && failDex) throw new Error("Missing DEX snapshot");
      if (user === vault) return state(dex ? "0" : "1000");
      return dex ? state("50000", "xyz:BRENTOIL", "4000", "88.553")
        : state("200000", "ETH", "25", "1477.12");
    },
  };
  const transport = {
    isTestnet: true,
    async request(endpoint, body) {
      assert.equal(endpoint, "exchange");
      submitted.push(body);
      return { status: "ok", response: { type: "order", data: { statuses: [] } } };
    },
  };
  const leaderState = new LeaderState();
  const followerState = new FollowerState();
  const accountModeTransport = {
    request: async (_endpoint, { user }) => unified && user === leader ? "unifiedAccount" : "disabled",
  };
  const reconciler = new Reconciler(infoClient, accountModeTransport, { leaderAddress: leader, perpDexs: ["xyz"] },
    leaderState, followerState, vault, log);
  const executor = new TradeExecutor({
    exchangeClient: new ExchangeClient({ transport, wallet: privateKeyToAccount(privateKey) }),
    reconcile: () => reconciler.reconcileOnce(),
    followerAddress: vault, vaultAddress: vault, dryRun, leaderState, followerState, log,
    ...route,
    metadataService: new MarketMetadataService(infoClient, ["xyz"], log),
    risk: { copyRatio: 1, maxLeverage: 4, maxNotionalUsd: 2000, maxSlippageBps: 25 },
  });
  await executor.syncWithLeader();
  return { submitted, plans, snapshots };
}

test("dry run plans native and HIP-3 orders for the vault without a submission", async () => {
  const { submitted, plans, snapshots } = await runSync(true);
  assert.deepEqual(submitted, []);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].vaultAddress, vault);
  assert.deepEqual(plans[0].orders.map(({ a, s }) => [a, s]), [[0, "0.1000"], [120000, "16.00"]]);
  assert.deepEqual(snapshots, [[leader, undefined], [leader, "xyz"], [vault, undefined], [vault, "xyz"]]);
});

test("signed orders route to the vault without a builder fee", async () => {
  const { submitted } = await runSync(false);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].vaultAddress, vault);
  assert.equal(submitted[0].action.builder, undefined);
  assert.deepEqual(submitted[0].action.orders.map(({ a, p }) => [a, p]), [[0, "1480.8"], [120000, "88.774"]]);
});

test("missing DEX snapshot blocks the entire order batch", async () => {
  const { submitted } = await runSync(false, true);
  assert.deepEqual(submitted, []);
});

test("unified leader sizes both markets against the shared USDC collateral", async () => {
  const { plans } = await runSync(true, false, true);
  assert.deepEqual(plans[0].orders.map(({ s }) => s), ["0.0500", "8.00"]);
});

test("fresh configuration defaults to dry run", () => {
  const env = process.env;
  process.env = { LEADER_ADDRESS: leader, FOLLOWER_VAULT_ADDRESS: vault };
  try {
    assert.equal(loadConfig().dryRun, true);
  } finally {
    process.env = env;
  }
});

test("direct orders omit the vault field and check the API wallet route", async () => {
  let checked = false;
  const { submitted } = await runSync(false, false, false, {
    vaultAddress: undefined,
    verifyRoute: async () => { checked = true; },
  });
  assert.equal(checked, true);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].vaultAddress, undefined);
});

test("wrong account signer prevents submission", async () => {
  const transport = {
    request: async (_endpoint, { user }) => user === leader
      ? { role: "user" }
      : { role: "agent", data: { user: vault } },
  };
  const signer = privateKeyToAccount(privateKey).address;
  await assert.rejects(() => assertRegularAccountRoute(transport, leader, signer), /not authorized/);
  const { submitted } = await runSync(false, false, false, {
    vaultAddress: undefined,
    verifyRoute: () => assertRegularAccountRoute(transport, leader, signer),
  });
  assert.deepEqual(submitted, []);
});

test("regular mode accepts only the matching delegated agent and a user destination", async () => {
  const signer = privateKeyToAccount(privateKey).address;
  const transport = {
    request: async (_endpoint, { user }) => user === leader ? { role: "user" }
      : user === signer ? { role: "agent", data: { user: leader } } : { role: "vault" },
  };
  await assertRegularAccountRoute(transport, leader, signer);
  await assert.rejects(() => assertRegularAccountRoute(transport, vault), /not a Hyperliquid user/);
  await assert.rejects(() => assertRegularAccountRoute(transport, leader, leader), /not authorized/);
});

test("configuration blocks mixed destinations and a keyless live run", () => {
  const env = process.env;
  try {
    process.env = { LEADER_ADDRESS: leader, FOLLOWER_VAULT_ADDRESS: vault, FOLLOWER_ACCOUNT_ADDRESS: privateKeyToAccount(privateKey).address };
    assert.throws(loadConfig, /exactly one/);
    delete process.env.FOLLOWER_VAULT_ADDRESS;
    process.env.DRY_RUN = "false";
    assert.throws(loadConfig, /required for live/);
  } finally {
    process.env = env;
  }
});

test("three quarter allocations keep the unused quarter unallocated and net opposing positions", () => {
  const firstLeader = new LeaderState();
  const flatLeader = new LeaderState();
  const thirdLeader = new LeaderState();
  firstLeader.applyClearinghouseStates([state("1000", "ETH", "10", "100")]);
  flatLeader.applyClearinghouseStates([state("1000")]);
  thirdLeader.applyClearinghouseStates([state("1000", "ETH", "-2", "100")]);

  const targets = combineLeaderTargets(
    [firstLeader, flatLeader, thirdLeader].map((state) => ({ state, weight: 0.25 })),
    { getMarkPrice: () => 100 },
  );
  assert.deepEqual(targets, [{ coin: "ETH", leaderSize: 1, leaderLeverage: 0.2, markPrice: 100 }]);
});
