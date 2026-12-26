import { createQueryString, request } from "./client";
import type {
  DisputeListResponse,
  DisputeReview,
  DisputeRulingRequest,
  DisputeRulingResponse,
} from "./types";

export const disputesApi = {
  list: (token: string, params?: { status?: string; page?: number; limit?: number }) =>
    request<DisputeListResponse>(
      `/disputes${createQueryString({
        status: params?.status,
        page: params?.page,
        limit: params?.limit,
      })}`,
      { token },
    ),

  /** Case file for a disputed trade. 403 unless the caller is the assigned mediator. */
  getReview: (tradeId: string) =>
    request<DisputeReview>(`/disputes/${encodeURIComponent(tradeId)}/review`),

  /** Record the ruling; the returned transaction must be signed to move funds. */
  submitRuling: (tradeId: string, ruling: DisputeRulingRequest) =>
    request<DisputeRulingResponse>(
      `/disputes/${encodeURIComponent(tradeId)}/ruling`,
      { method: "POST", body: JSON.stringify(ruling) },
    ),
};