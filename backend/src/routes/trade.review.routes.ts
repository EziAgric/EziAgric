import { PrismaClient } from "@prisma/client";
import { NextFunction, Response, Router } from "express";
import { prisma as defaultPrisma } from "../lib/db";
import { authMiddleware } from "../middleware/auth.middleware";
import { AuthRequest } from "../services/auth.service";
import { ReputationService } from "../services/reputation.service";
import { validateRequest } from "../middleware/validateRequest";
import { tradeIdParamSchema } from "../schemas/trade.notes.schemas";
import { submitReviewSchema } from "../schemas/trade.review.schemas";

export function createTradeReviewRouter(prisma: PrismaClient = defaultPrisma) {
  const router = Router();
  const reputationService = new ReputationService(prisma);

  // POST /trades/:id/review — rate the counterparty of a settled trade (once per party)
  router.post(
    "/:id/review",
    authMiddleware,
    validateRequest({ params: tradeIdParamSchema, body: submitReviewSchema }),
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      const reviewerAddress = req.user?.walletAddress?.trim();
      if (!reviewerAddress) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      try {
        const { rating, comment } = req.body as { rating: number; comment?: string };
        const review = await reputationService.submitTradeReview({
          tradeId: req.params.id as string,
          reviewerAddress,
          rating,
          comment,
        });
        res.status(201).json(review);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
