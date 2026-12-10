# Copy Trading Agent

Automated copy trading agent that mirrors a leader account's positions onto your own wallet with configurable risk controls. The agent listens for the leader's fills, derives target exposure per market, and places IOC limit orders to sync the follower account while enforcing leverage, notional, and slippage caps.

## Disclaimer

This code is not audited and is provided as is. Use at your own risk.

## Live Vaults on Hyperliquid, For Non-Technical Users

Please deposit at your own risk, we only copytrade other users, no gurantees on their performance. We have max leverage limit at 10x to avoid getting liquidated. Following vaults are copytrading: [AlphaArena Agents by Nof1.ai](https://nof1.ai).

Portal: [SigmaArena](https://sigmaarena.com)

- **DeepSeek V3.1**: [Deposit Into Vault](https://app.hyperliquid.xyz/vaults/0x250ca707028959f86c92e410235856622d27306f) | [Live Logs](https://userapi-compute.eigencloud.xyz/logs/0x4418BA3C4a1E52BBd8f1133fA136CCED3807c6f9) | [Portfolio Dashboard](https://www.coinglass.com/hyperliquid/0x250ca707028959f86c92e410235856622d27306f)
- **Qwen3 Max**: [Deposit Into Vault](https://app.hyperliquid.xyz/vaults/0x391d287ddf3ec911de7e211b4b33364361e194b9) | [Live Logs](https://userapi-compute.eigencloud.xyz/logs/0xfFE88cADD07B343C79d8e617853A1e140c695860) | [Portfolio Dashboard](https://www.coinglass.com/hyperliquid/0x391d287ddf3ec911de7e211b4b33364361e194b9)
- **Grok 4**: [Deposit Into Vault](https://app.hyperliquid.xyz/vaults/0xd3e4cd447dc6657716b56ac11f38825fa8cd60ac) | [Live Logs](https://userapi-compute.eigencloud.xyz/logs/0x9abb8630488a02Ec3410C26785f661fa49218140) | [Portfolio Dashboard](https://www.coinglass.com/hyperliquid/0xd3e4cd447dc6657716b56ac11f38825fa8cd60ac)
- **Inverse GPT-5**: [Deposit Into Vault](https://app.hyperliquid.xyz/vaults/0xba75577c834ed2abacc71ff9d0c18f30e9c34517) | [Live Logs](https://userapi-compute.eigencloud.xyz/logs/0x0feaA0eb6004972CFAA5Ce99cBa705D283525f95) | [Portfolio Dashboard](https://www.coinglass.com/hyperliquid/0xba75577c834ed2abacc71ff9d0c18f30e9c34517)
- **Inverse Gemini 2.5 Pro**: [Deposit Into Vault](https://app.hyperliquid.xyz/vaults/0x4f1a910a1f4396043fced901b5f97e47544bb6c1) | [Live Logs](https://userapi-compute.eigencloud.xyz/logs/0xfeC9Ac284FC46e5e67E69430889B7AAF5BF47C7e) | [Portfolio Dashboard](https://www.coinglass.com/hyperliquid/0x4f1a910a1f4396043fced901b5f97e47544bb6c1)

## Supported Exchanges

- [x] **Hyperliquid** — Full support (WebSocket + HTTP API)
- [ ] **Lighter** — Planned
- [ ] **Aster** — Planned

## System Flow

![Copytrading Agent Flow](./docs/Flowchart.png)

## Features
- WebSocket subscription to leader fills with automatic reconnection.
- Periodic reconciliation against on-chain `clearinghouseState` snapshots.
- Risk-aware position sizing via copy ratio, leverage, notional, and slippage limits.
- Shared state engine for leader/follower positions and account metrics.
- Optional vault routing: point the follower at a vault and orders will append the vault address automatically.
- TypeScript codebase with typed Hyperliquid SDK integration.

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy the sample environment and fill in your keys:
   ```bash
   cp .env.example .env
   ```
   - Set `LEADER_ADDRESS` for a single wallet, or use `LEADER_ALLOCATIONS` with comma-separated `address:fraction` entries for multiple wallets. Weights may total less than 100%; unused weight stays unallocated. `COPY_RATIO` scales the resulting net exposure.
   - Set exactly one destination: `FOLLOWER_ACCOUNT_ADDRESS` for direct account orders, or `FOLLOWER_VAULT_ADDRESS` for vault orders.
   - `FOLLOWER_PRIVATE_KEY` is the dedicated API wallet key for live execution. A read-only dry run can leave it blank.
   - Keep each copier in its own working directory or service with its own environment and API wallet. The regular-account copier checks that its signer is an API wallet authorized by the configured public account before submitting an order.
   - The copier reconciles positions on the configured destination. Use an account or vault whose positions you want it to manage, and stop any other copier targeting that same destination before enabling live orders.
   - Set `HYPERLIQUID_PERP_DEXS=xyz` to include Trade.xyz alongside native perps. Unified accounts are sized using shared USDC collateral. Portfolio-margin leaders use total account equity from the portfolio endpoint. Portfolio-margin destinations are unsupported.
   - `DRY_RUN` defaults to `true`. Review the planned orders and vault address before setting it to `false`.
   - Adjust risk knobs (`COPY_RATIO`, `MAX_LEVERAGE`, etc.) as needed.
   - Set `INVERSE=true` to inverse copytrade (leader long → follower short, and vice versa).
3. Build the project:
   ```bash
   npm run build
   ```
4. Run the daemon:
   ```bash
   npm start
   ```
   For quick iteration you can use `npm run dev`, which runs the TypeScript entrypoint directly via `ts-node`.

## Docker

Build the image and run with a bind-mounted `.env` file:

```bash
docker build -t copytrading-agent .
docker run --rm \
  --name copytrading-agent \
  -v $(pwd)/.env:/app/.env:ro \
  copytrading-agent
```

Alternatively, set envs via `--env-file` (dotenv in the app also loads .env if present):

```bash
docker run --rm \
  --env-file ./.env \
  copytrading-agent
```

## Deployment to EigenCloud

EigenCloud (via EigenX CLI) allows deploying this trading agent in a Trusted Execution Environment (TEE) with secure key management.

### Prerequisites
- Allowlisted Ethereum account (Sepolia for testnet). Request onboarding at [EigenCloud Onboarding](https://onboarding.eigencloud.xyz).
- Docker installed.
- Sepolia ETH for deployments.

### Installation
#### macOS/Linux
```bash
curl -fsSL https://eigenx-scripts.s3.us-east-1.amazonaws.com/install-eigenx.sh | bash
```

#### Windows
```bash
curl -fsSL https://eigenx-scripts.s3.us-east-1.amazonaws.com/install-eigenx.ps1 | powershell -
```

### Initial Setup
```bash
docker login
eigenx auth login  # Or eigenx auth generate --store (if you don't have a eth account, keep this account separate from your trading account)
```

### Deploy the Agent
From the project directory:
```bash
cp .env.example .env
# Edit .env: set LEADER, etc
eigenx app deploy
```

### Monitoring
```bash
eigenx app info --watch
eigenx app logs --watch
```

### Updates
Edit code or .env, then:
```bash
eigenx app upgrade <app-name>
```

For full CLI reference, see the [EigenX Documentation](https://github.com/Layr-Labs/eigenx-cli).

## Testing
- Run `npm run build && npm test` to check order planning and signed vault routing against a mocked exchange transport. Use dry run to review the intended live market and vault configuration.

## Project Layout
- `src/index.ts` — entrypoint wiring transports, subscriptions, reconciliation loop, and trade executor.
- `src/config` — environment loading and risk configuration.
- `src/clients` — Hyperliquid SDK client/transport factories.
- `src/domain` — shared trader state logic plus leader/follower specializations.
- `src/services` — subscriptions, market metadata, reconciler, and order executor.
- `.env.example` — reference environment variables.

## Notes
- The repo uses ESM modules (`"type": "module"`); Node 20+ is recommended.
- Network access and trading actions happen against the URLs defined in the Hyperliquid SDK transports. Set `HYPERLIQUID_ENVIRONMENT=testnet` when testing order execution on testnet. Dry-run mode is available on either network.