import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";

export type AuditPayload = {
  tenantId: string;
  actorUserId?: string;
  actorApiKeyId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string;
};

const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
};

export const computeChainHash = (entry: Omit<AuditPayload, "tenantId"> & { previousHash: string; createdAtIso: string }) => {
  const normalized = stableStringify(entry);
  return crypto.createHash("sha256").update(normalized).digest("hex");
};

export const appendAuditLog = async (db: PrismaClient, payload: AuditPayload) => {
  const latest = await db.auditLog.findFirst({
    where: { tenantId: payload.tenantId },
    orderBy: { id: "desc" }
  });

  const previousHash = latest?.chainHash ?? "GENESIS";
  const createdAtIso = new Date().toISOString();

  const chainHash = computeChainHash({
    actorUserId: payload.actorUserId,
    actorApiKeyId: payload.actorApiKeyId,
    action: payload.action,
    resourceType: payload.resourceType,
    resourceId: payload.resourceId,
    previousValue: payload.previousValue,
    newValue: payload.newValue,
    ipAddress: payload.ipAddress,
    previousHash,
    createdAtIso
  });

  return db.auditLog.create({
    data: {
      tenantId: payload.tenantId,
      actorUserId: payload.actorUserId,
      actorApiKeyId: payload.actorApiKeyId,
      action: payload.action,
      resourceType: payload.resourceType,
      resourceId: payload.resourceId,
      previousValue: payload.previousValue as any,
      newValue: payload.newValue as any,
      ipAddress: payload.ipAddress,
      previousHash,
      chainHash,
      createdAt: new Date(createdAtIso)
    }
  });
};

export const verifyAuditChainEntries = (entries: Array<{
  id: bigint;
  actorUserId: string | null;
  actorApiKeyId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  previousValue: unknown;
  newValue: unknown;
  ipAddress: string | null;
  previousHash: string;
  chainHash: string;
  createdAt: Date;
}>) => {
  let previousHash = "GENESIS";

  for (const entry of entries) {
    if (entry.previousHash !== previousHash) {
      return {
        intact: false,
        brokenEntryId: entry.id.toString(),
        reason: "Previous hash mismatch"
      };
    }

    const recomputed = computeChainHash({
      actorUserId: entry.actorUserId ?? undefined,
      actorApiKeyId: entry.actorApiKeyId ?? undefined,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? undefined,
      previousValue: entry.previousValue,
      newValue: entry.newValue,
      ipAddress: entry.ipAddress ?? undefined,
      previousHash,
      createdAtIso: entry.createdAt.toISOString()
    });

    if (recomputed !== entry.chainHash) {
      return {
        intact: false,
        brokenEntryId: entry.id.toString(),
        reason: "Chain hash mismatch"
      };
    }

    previousHash = entry.chainHash;
  }

  return {
    intact: true,
    brokenEntryId: null,
    reason: null
  };
};
