import { z } from "zod";

// Multipart fields arrive as strings; blank values mean "not provided".
const optionalCoordinate = (min: number, max: number) =>
  z.preprocess(
    (value: unknown) => {
      if (typeof value !== "string") return value;
      return value.trim() === "" ? undefined : Number(value);
    },
    z.number().finite().min(min).max(max).optional(),
  );

export const uploadEvidenceSchema = z
  .object({
    tradeId: z.string().uuid("Invalid trade ID format"),
    contentHash: z.string().optional(),
    lat: optionalCoordinate(-90, 90),
    lng: optionalCoordinate(-180, 180),
    accuracy: optionalCoordinate(0, Number.MAX_SAFE_INTEGER),
  })
  .refine(
    (data: { lat?: number; lng?: number }) => (data.lat === undefined) === (data.lng === undefined),
    { message: "lat and lng must be provided together", path: ["lat"] },
  );

export const evidenceIdParamSchema = z.object({
  id: z.string().regex(/^\d+$/, "Evidence ID must be numeric"),
});

export const streamEvidenceParamSchema = z.object({
  cid: z.string().min(1, "CID is required"),
});

export const disputeEvidenceQuerySchema = z.object({
  type: z.enum(["video", "manifest"]).optional(),
  page: z.preprocess((value: unknown) => value === undefined ? undefined : Number(value), z.number().int().min(1).default(1)),
  limit: z.preprocess((value: unknown) => value === undefined ? undefined : Number(value), z.number().int().min(1).max(100).default(20)),
});
