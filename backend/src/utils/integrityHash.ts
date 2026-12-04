import { createHash, createHmac } from "node:crypto";

export interface IntegrityPayload {
  userId: number;
  branchId: number;
  workDate: string;
  checkInIso: string;
  checkInLat: number;
  checkInLng: number;
  checkInPhotoSha256: string;
  checkOutIso?: string | null;
  checkOutPhotoSha256?: string | null;
  previousIntegrityHash: string;
  serverSecret: string;
}

export function sha256Buffer(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function generateIntegrityHash(payload: IntegrityPayload): string {
  const { serverSecret, ...data } = payload;
  return createHmac("sha256", serverSecret)
    .update(JSON.stringify(data))
    .digest("hex");
}
