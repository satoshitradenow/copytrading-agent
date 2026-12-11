/**
 * Service for fetching and caching Hyperliquid market metadata.
 *
 * Maintains:
 * - Asset metadata (asset IDs, size decimals, max leverage)
 * - Current mark prices for all assets
 *
 * DEX indices are resolved once and market metadata is refreshed with mark prices.
 */

import type * as hl from "@nktkas/hyperliquid";
import { logger, type Logger } from "../utils/logger.js";

/**
 * Metadata for a single trading pair.
 */
export interface AssetMetadata {
  /** Numeric asset ID used in Hyperliquid API calls */
  assetId: number;
  /** Human-readable coin symbol (e.g., "BTC", "ETH") */
  coin: string;
  /** Maximum allowed leverage for this asset */
  maxLeverage: number;
  /** Number of decimal places for position size */
  sizeDecimals: number;
  /** ID of the margin tier table for this asset */
  marginTableId: number;
}

/**
 * Caches market metadata and mark prices for efficient order construction.
 */
export class MarketMetadataService {
  private loaded = false;
  private readonly coinToMeta = new Map<string, AssetMetadata>();
  private readonly coinToMarkPx = new Map<string, number>();

  private dexOffsets = new Map<string, number>();

  constructor(
    private readonly infoClient: hl.InfoClient,
    private readonly perpDexs: string[],
    private readonly log: Logger = logger,
  ) {}

  /**
   * Gets metadata for a coin, returning undefined if not found.
   */
  getByCoin(coin: string): AssetMetadata | undefined {
    return this.coinToMeta.get(coin);
  }

  /**
   * Gets metadata for a coin, throwing if not found.
   * @throws {Error} If the coin is not in the metadata cache
   */
  requireByCoin(coin: string): AssetMetadata {
    const metadata = this.getByCoin(coin);
    if (!metadata) {
      throw new Error(`Unknown coin ${coin} in market metadata`);
    }
    return metadata;
  }

  /**
   * Gets the current mark price for a coin.
   */
  getMarkPrice(coin: string): number | undefined {
    return this.coinToMarkPx.get(coin);
  }

  /**
   * Refreshes active perp metadata and mark prices from the configured DEXs.
   *
   * @param signal - Optional abort signal to cancel the request
   */
  async refreshMarkPrices(signal?: AbortSignal) {
    if (!this.loaded && this.perpDexs.length > 0) {
      const dexes = await this.infoClient.perpDexs(signal);
      for (const dex of this.perpDexs) {
        const index = dexes.findIndex((entry) => entry?.name === dex);
        if (index < 1) throw new Error(`Unknown Hyperliquid perp DEX: ${dex}`);
        this.dexOffsets.set(dex, 100_000 + index * 10_000);
      }
    }
    const markets = await Promise.all([undefined, ...this.perpDexs].map(async (dex) => ({
      offset: dex ? this.dexOffsets.get(dex)! : 0,
      data: await this.infoClient.metaAndAssetCtxs(dex ? { dex } : undefined, signal),
    })));
    for (const { offset, data: [meta, contexts] } of markets) {
      meta.universe.forEach((entry, index) => {
        this.coinToMeta.set(entry.name, {
          assetId: offset + index,
          coin: entry.name,
          maxLeverage: entry.maxLeverage,
          sizeDecimals: entry.szDecimals,
          marginTableId: entry.marginTableId,
        });
        this.coinToMarkPx.set(entry.name, Number(contexts[index]?.markPx));
      });
    }
    this.loaded = true;
    this.log.debug("Refreshed market metadata and mark prices");
  }
}
