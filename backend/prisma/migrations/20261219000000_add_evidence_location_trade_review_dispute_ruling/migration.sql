-- TradeEvidence: payload hash and optional GPS fix (#1038)
ALTER TABLE "TradeEvidence" ADD COLUMN "contentHash" VARCHAR(64);
ALTER TABLE "TradeEvidence" ADD COLUMN "lat" DOUBLE PRECISION;
ALTER TABLE "TradeEvidence" ADD COLUMN "lng" DOUBLE PRECISION;
ALTER TABLE "TradeEvidence" ADD COLUMN "accuracy" DOUBLE PRECISION;

-- TradeReview: one post-settlement rating per reviewer per trade (#1039)
CREATE TABLE "TradeReview" (
    "id" TEXT NOT NULL,
    "tradeId" VARCHAR(255) NOT NULL,
    "reviewerAddress" VARCHAR(255) NOT NULL,
    "revieweeAddress" VARCHAR(255) NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TradeReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TradeReview_tradeId_reviewerAddress_key" ON "TradeReview"("tradeId", "reviewerAddress");
CREATE INDEX "TradeReview_revieweeAddress_createdAt_idx" ON "TradeReview"("revieweeAddress", "createdAt");

ALTER TABLE "TradeReview" ADD CONSTRAINT "TradeReview_tradeId_fkey"
  FOREIGN KEY ("tradeId") REFERENCES "Trade"("tradeId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Dispute: the assigned mediator's ruling (#1040)
ALTER TABLE "Dispute" ADD COLUMN "rulingOutcome" VARCHAR(20);
ALTER TABLE "Dispute" ADD COLUMN "rulingSellerBps" INTEGER;
ALTER TABLE "Dispute" ADD COLUMN "rulingNotes" TEXT;
ALTER TABLE "Dispute" ADD COLUMN "ruledAt" TIMESTAMP(3);
