import { describe, expect, test } from "vitest";
import { computeChainHash, verifyAuditChainEntries } from "../src/services/auditService.js";

const buildEntry = (id: bigint, previousHash: string, createdAt: Date, action = "TEST") => {
  const chainHash = computeChainHash({
    actorUserId: "u1",
    actorApiKeyId: "k1",
    action,
    resourceType: "resource",
    resourceId: `r-${id}`,
    previousValue: null,
    newValue: { id: Number(id) },
    ipAddress: "127.0.0.1",
    previousHash,
    createdAtIso: createdAt.toISOString()
  });

  return {
    id,
    actorUserId: "u1",
    actorApiKeyId: "k1",
    action,
    resourceType: "resource",
    resourceId: `r-${id}`,
    previousValue: null,
    newValue: { id: Number(id) },
    ipAddress: "127.0.0.1",
    previousHash,
    chainHash,
    createdAt
  };
};

describe("Audit chain verification", () => {
  test("valid chain verifies as intact", () => {
    const e1 = buildEntry(1n, "GENESIS", new Date("2026-01-01T00:00:00.000Z"));
    const e2 = buildEntry(2n, e1.chainHash, new Date("2026-01-01T00:00:01.000Z"));
    const e3 = buildEntry(3n, e2.chainHash, new Date("2026-01-01T00:00:02.000Z"));

    const result = verifyAuditChainEntries([e1, e2, e3]);
    expect(result.intact).toBe(true);
    expect(result.brokenEntryId).toBeNull();
  });

  test("tampering is detected with broken entry id", () => {
    const e1 = buildEntry(1n, "GENESIS", new Date("2026-01-01T00:00:00.000Z"));
    const e2 = buildEntry(2n, e1.chainHash, new Date("2026-01-01T00:00:01.000Z"));
    const e3 = {
      ...buildEntry(3n, e2.chainHash, new Date("2026-01-01T00:00:02.000Z")),
      newValue: { id: 999 }
    };

    const result = verifyAuditChainEntries([e1, e2, e3]);
    expect(result.intact).toBe(false);
    expect(result.brokenEntryId).toBe("3");
  });
});
