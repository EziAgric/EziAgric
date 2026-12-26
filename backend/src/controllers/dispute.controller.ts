import { NextFunction, Response } from "express";
import { DisputeService, DisputeStatus } from "../services/dispute.service";
import { DisputeReviewService, RulingInput } from "../services/dispute.review.service";
import { prisma as defaultPrisma } from "../lib/db";
import { authMiddleware, AuthRequest } from "../middleware/auth.middleware";
import { validateRequest } from "../middleware/validateRequest";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../errors/errorCodes";

const listDisputesQuerySchema = z.object({
  status: z.enum(["OPEN", "UNDER_REVIEW", "RESOLVED", "CLOSED"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const disputeHistoryQuerySchema = listDisputesQuerySchema.pick({
  page: true,
  limit: true,
});

const disputeIdParamSchema = z.object({
  id: z.coerce.number().int().positive("ID must be a positive integer"),
});

const transitionDisputeSchema = z.object({
  status: z.enum(["UNDER_REVIEW", "RESOLVED", "CLOSED"]),
});

const submitRulingSchema = z
  .object({
    outcome: z.enum(["buyer", "seller", "partial"]),
    sellerPercent: z.number().int().min(1).max(99).optional(),
    notes: z.string().trim().min(1, "Ruling notes are required").max(2000),
  })
  .refine(
    (data: { outcome: string; sellerPercent?: number }) =>
      data.outcome !== "partial" || data.sellerPercent !== undefined,
    { message: "sellerPercent is required for a partial ruling", path: ["sellerPercent"] },
  );

export class DisputeController {
  constructor(
    private disputeService: DisputeService,
    private disputeReviewService: DisputeReviewService,
  ) {}

  public getDisputeReview = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const callerAddress = req.user?.walletAddress?.trim();
    if (!callerAddress) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    try {
      const review = await this.disputeReviewService.getReview(
        req.params.id as string,
        callerAddress,
      );
      res.status(200).json(review);
    } catch (error) {
      return next(error);
    }
  };

  public submitRuling = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const callerAddress = req.user?.walletAddress?.trim();
    if (!callerAddress) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    try {
      const result = await this.disputeReviewService.submitRuling(
        req.params.id as string,
        callerAddress,
        req.body as RulingInput,
      );
      res.status(200).json(result);
    } catch (error) {
      return next(error);
    }
  };

  public listMediatorDisputes = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const callerAddress = req.user?.walletAddress?.trim();
    if (!callerAddress) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { status, page, limit } = req.query as any;

    try {
      const result = await this.disputeService.listMediatorDisputes(
        callerAddress,
        {
          status,
          page,
          limit,
        },
      );

      res.status(200).json(result);
    } catch (error) {
      if (error instanceof AppError) {
        return next(error);
      }
      return next(error);
    }
  };

  public listUserDisputes = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const callerAddress = req.user?.walletAddress?.trim();
    if (!callerAddress) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { page, limit } = req.query as any;

    try {
      const result = await this.disputeService.listUserDisputes(callerAddress, {
        page,
        limit,
      });

      res.status(200).json(result);
    } catch (error) {
      return next(error);
    }
  };

  public getUserDispute = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const callerAddress = req.user?.walletAddress?.trim();
    if (!callerAddress) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    try {
      const dispute = await this.disputeService.getUserDispute(
        Number(req.params.id),
        callerAddress,
      );
      if (!dispute) {
        return res.status(404).json({ error: "Dispute not found" });
      }

      res.status(200).json(dispute);
    } catch (error) {
      return next(error);
    }
  };

  public transitionDisputeStatus = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const callerAddress = req.user?.walletAddress?.trim();
    if (!callerAddress) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const tradeId = req.params.id as string;
    const { status } = req.body as { status: DisputeStatus };

    try {
      const result = await this.disputeService.transitionDisputeStatus(
        tradeId,
        callerAddress,
        status,
      );

      res.status(200).json(result);
    } catch (error) {
      if (error instanceof AppError) {
        return next(error);
      }
      return next(error);
    }
  };
}

export function createDisputeRouter(prisma = defaultPrisma) {
  const router = Router();
  const disputeService = new DisputeService(prisma);
  const disputeController = new DisputeController(
    disputeService,
    new DisputeReviewService(prisma),
  );

  router.get(
    "/",
    authMiddleware,
    validateRequest({ query: listDisputesQuerySchema }),
    disputeController.listMediatorDisputes,
  );

  // Literal path first so "history" is never read as a dispute id.
  router.get(
    "/history",
    authMiddleware,
    validateRequest({ query: disputeHistoryQuerySchema }),
    disputeController.listUserDisputes,
  );

  // Case file for the assigned mediator; `:id` is the trade id, as for /transition.
  router.get("/:id/review", authMiddleware, disputeController.getDisputeReview);

  router.post(
    "/:id/ruling",
    authMiddleware,
    validateRequest({ body: submitRulingSchema }),
    disputeController.submitRuling,
  );

  router.get(
    "/:id",
    authMiddleware,
    validateRequest({ params: disputeIdParamSchema }),
    disputeController.getUserDispute,
  );

  router.post(
    "/:id/transition",
    authMiddleware,
    validateRequest({ body: transitionDisputeSchema }),
    disputeController.transitionDisputeStatus,
  );

  return router;
}
