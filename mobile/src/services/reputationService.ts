import apiClient from '../api/client';
import { AdminApiError } from '../api/errors';

export interface ReputationBreakdown {
  completedTrades: number;
  disputesRaised: number;
  disputesLost: number;
  averageDeliveryTimeHours: number;
}

export interface Reputation {
  userId: string;
  score: number;
  breakdown: ReputationBreakdown;
}

export async function getReputation(userId: string): Promise<Reputation> {
  const response = await apiClient.get<Reputation>(
    `/users/${encodeURIComponent(userId)}/reputation`,
  );
  return response.data;
}

export interface TradeReviewInput {
  /** Whole stars, 1-5. */
  rating: number;
  /** Optional, at most 500 characters. */
  comment?: string;
}

/** Each party can review a trade once; the backend answers 409 after that. */
export class AlreadyReviewedError extends Error {
  constructor() {
    super('You have already reviewed this trade.');
    this.name = 'AlreadyReviewedError';
  }
}

export async function submitTradeReview(
  tradeId: string,
  review: TradeReviewInput,
  token: string | null,
): Promise<void> {
  const comment = review.comment?.trim();
  try {
    await apiClient.post(
      `/trades/${encodeURIComponent(tradeId)}/review`,
      { rating: review.rating, ...(comment ? { comment } : {}) },
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 409) throw new AlreadyReviewedError();
    throw err;
  }
}
