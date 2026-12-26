import { PrismaClient, TradeStatus } from "@prisma/client";
import { AppError, ErrorCode } from "../errors/errorCodes";
import { appLogger } from "../middleware/logger";
import { buildResolveDisputeTx } from "./contract.service";
import { isTerminalDisputeStatus } from "./disputeTransitions";
import { EncryptionService } from "./encryption.service";
import { isEvidenceMetadataExpired } from "./evidence.service";
import { IPFSService } from "./ipfs.service";

export type RulingOutcome = "buyer" | "seller" | "partial";

export interface RulingInput {
  outcome: RulingOutcome;
  /** Seller's share in percent (1-99). Required when outcome is "partial". */
  sellerPercent?: number;
  notes: string;
}

export interface StatementEntry {
  source: "dispute_reason" | "note";
  text: string;
  createdAt: Date;
}

const disputeReviewInclude = {
  trade: {
    include: {
      evidence: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
      notes: { orderBy: { createdAt: "asc" } },
    },
  },
} as const;

function rulingToSellerBps(input: RulingInput): number {
  switch (input.outcome) {
    case "buyer":
      return 0;
    case "seller":
      return 10_000;
    case "partial":
      if (input.sellerPercent === undefined) {
        throw new AppError(
          ErrorCode.VALIDATION_ERROR,
          "sellerPercent is required for a partial ruling",
          400,
        );
      }
      return input.sellerPercent * 100;
  }
}

/** Case file and ruling for a dispute, available only to its assigned mediator. */
export class DisputeReviewService {
  private readonly encryptionService = new EncryptionService();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly ipfs = new IPFSService(),
    private readonly buildResolveTx = buildResolveDisputeTx,
  ) {}

  async getReview(tradeId: string, callerAddress: string) {
    const dispute = await this.loadAssignedDispute(tradeId, callerAddress);
    const { trade } = dispute;

    return {
      id: dispute.id,
      tradeId: dispute.tradeId,
      status: dispute.status,
      createdAt: dispute.createdAt,
      mediatorAddress: dispute.mediatorAddress,
      canRule: this.isOpenForRuling(dispute),
      buyerStatement: this.statementFor(trade.buyerAddress, dispute),
      sellerStatement: this.statementFor(trade.sellerAddress, dispute),
      videos: trade.evidence
        .filter((item) => item.mimeType.startsWith("video/") && !isEvidenceMetadataExpired(item.createdAt))
        .map((item) => ({
          id: item.id,
          url: this.ipfs.getSignedFileUrl(item.cid).url,
          mimeType: item.mimeType,
          uploadedBy: item.uploadedBy,
          lat: item.lat,
          lng: item.lng,
          accuracy: item.accuracy,
          createdAt: item.createdAt,
        })),
      trade: {
        buyerAddress: trade.buyerAddress,
        sellerAddress: trade.sellerAddress,
        amountUsdc: trade.amountUsdc,
        buyerLossBps: trade.buyerLossBps,
        sellerLossBps: trade.sellerLossBps,
        status: trade.status,
        fundedAt: trade.fundedAt,
        deliveredAt: trade.deliveredAt,
      },
    };
  }

  /**
   * Record the ruling and return the unsigned `resolve_dispute` transaction
   * for the mediator to sign. Funds only move, and the trade only leaves
   * DISPUTED, once that transaction is confirmed on chain, so a ruling may be
   * re-submitted until then (e.g. after a rejected signature).
   */
  async submitRuling(tradeId: string, callerAddress: string, input: RulingInput) {
    const dispute = await this.loadAssignedDispute(tradeId, callerAddress);
    if (!this.isOpenForRuling(dispute)) {
      throw new AppError(ErrorCode.DISPUTE_STATUS_CONFLICT, "Dispute is already resolved", 409);
    }
    if (!/^\d+$/.test(tradeId)) {
      throw new AppError(ErrorCode.TRADE_BUILD_FAILED, "Trade has no on-chain id", 422);
    }

    const sellerGetsBps = rulingToSellerBps(input);

    let unsignedXdr: string;
    try {
      // JWT wallet addresses are lowercased; Stellar keys are uppercase base32.
      unsignedXdr = await this.buildResolveTx({ tradeId }, callerAddress.toUpperCase(), sellerGetsBps);
    } catch (error) {
      appLogger.error({ err: error, tradeId }, "Failed to build resolve_dispute transaction");
      throw new AppError(
        ErrorCode.TRADE_BUILD_FAILED,
        "Could not prepare the resolution transaction",
        502,
      );
    }

    await this.prisma.dispute.update({
      where: { id: dispute.id },
      data: {
        rulingOutcome: input.outcome,
        rulingSellerBps: sellerGetsBps,
        rulingNotes: input.notes,
        ruledAt: new Date(),
      },
    });

    return { tradeId, outcome: input.outcome, sellerGetsBps, unsignedXdr };
  }

  private async loadAssignedDispute(tradeId: string, callerAddress: string) {
    const dispute = await this.prisma.dispute.findUnique({
      where: { tradeId },
      include: disputeReviewInclude,
    });
    if (!dispute) {
      throw new AppError(
        ErrorCode.DISPUTE_NOT_FOUND,
        `No dispute found for trade: ${tradeId}`,
        404,
      );
    }
    if (dispute.mediatorAddress?.toLowerCase() !== callerAddress.toLowerCase()) {
      throw new AppError(
        ErrorCode.AUTH_ERROR,
        "Only the assigned mediator can review this dispute",
        403,
      );
    }
    return dispute;
  }

  private isOpenForRuling(
    dispute: Awaited<ReturnType<DisputeReviewService["loadAssignedDispute"]>>,
  ): boolean {
    return (
      !isTerminalDisputeStatus(dispute.status) && dispute.trade.status === TradeStatus.DISPUTED
    );
  }

  /** A party's statement: the dispute reason if they opened it, plus their trade notes. */
  private statementFor(
    partyAddress: string,
    dispute: Awaited<ReturnType<DisputeReviewService["loadAssignedDispute"]>>,
  ): StatementEntry[] {
    const party = partyAddress.toLowerCase();
    const entries: StatementEntry[] = [];

    if (dispute.initiator.toLowerCase() === party && dispute.reason) {
      entries.push({ source: "dispute_reason", text: dispute.reason, createdAt: dispute.createdAt });
    }
    for (const note of dispute.trade.notes) {
      if (note.authorAddress.toLowerCase() !== party) continue;
      entries.push({
        source: "note",
        text: this.encryptionService.decrypt(note.content, dispute.tradeId),
        createdAt: note.createdAt,
      });
    }
    return entries;
  }
}
