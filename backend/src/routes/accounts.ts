import { Router, Request, Response } from "express";
import { PrismaClient, TradeStatus } from "@prisma/client";
import { StrKey } from "@stellar/stellar-sdk";
import { horizonServer } from "../config/stellar";
import { env } from "../config/env";
import { TOKEN_CONFIG } from "../config/token";
import { cacheGet, cacheSet } from "../lib/cache";
import { prisma as defaultPrisma } from "../lib/db";
import { formatStroopsToDecimal, parseDecimalToStroops } from "../lib/money";
import { appLogger } from "../middleware/logger";

const BALANCE_CACHE_TTL = 30; // seconds

/** Statuses in which the buyer's deposit is still held by the escrow contract. */
const ESCROWED_STATUSES: TradeStatus[] = [
  TradeStatus.FUNDED,
  TradeStatus.DELIVERED,
  TradeStatus.DISPUTED,
];

interface AccountBalance {
  address: string;
  asset: string;
  available: string;
  locked: string;
}

interface HorizonBalanceRaw {
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  selling_liabilities?: string;
}

function isCngnBalance(raw: HorizonBalanceRaw): boolean {
  return (
    raw.asset_code === TOKEN_CONFIG.symbol &&
    (!env.CNGN_ISSUER || raw.asset_issuer === env.CNGN_ISSUER)
  );
}

export function createAccountsRouter(
  prisma: Pick<PrismaClient, "trade"> = defaultPrisma,
): Router {
  const router = Router();

  // GET /accounts/:address/balance — cNGN the account can spend (`available`)
  // and cNGN it cannot (`locked`: deposits held in escrow plus open DEX offers)
  router.get("/:address/balance", async (req: Request, res: Response) => {
    const address = req.params.address as string;

    if (!StrKey.isValidEd25519PublicKey(address)) {
      res.status(400).json({ error: "Invalid Stellar account address" });
      return;
    }

    const cacheKey = `accounts:balance:${address}`;
    const cached = await cacheGet<AccountBalance>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    let balances: HorizonBalanceRaw[];
    try {
      const account = await horizonServer.loadAccount(address);
      balances = (account.balances as HorizonBalanceRaw[]).filter(isCngnBalance);
    } catch (error: any) {
      if (error?.response?.status === 404) {
        res.status(404).json({ error: "Account not found on the Stellar network" });
        return;
      }

      appLogger.error({ error, address }, "Failed to fetch cNGN balance");
      res.status(502).json({ error: "Failed to fetch account data from Stellar network" });
      return;
    }

    let available = 0n;
    let locked = 0n;
    for (const raw of balances) {
      const inOffers = parseDecimalToStroops(raw.selling_liabilities ?? "0");
      available += parseDecimalToStroops(raw.balance) - inOffers;
      locked += inOffers;
    }

    // Wallet addresses are stored lowercase, except on rows synced from chain.
    const escrowed = await prisma.trade.findMany({
      where: {
        buyerAddress: { in: [address, address.toLowerCase()] },
        status: { in: ESCROWED_STATUSES },
      },
      select: { amountUsdc: true },
    });
    for (const trade of escrowed) {
      locked += parseDecimalToStroops(trade.amountUsdc);
    }

    const result: AccountBalance = {
      address,
      asset: TOKEN_CONFIG.symbol,
      available: formatStroopsToDecimal(available),
      locked: formatStroopsToDecimal(locked),
    };

    await cacheSet(cacheKey, result, BALANCE_CACHE_TTL);
    res.json(result);
  });

  return router;
}
