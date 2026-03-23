import { Redis } from "ioredis";
import { prisma } from "../src/db/prisma.js";
import { appendAuditLog } from "../src/services/auditService.js";
import { generateRawApiKey, hashApiKey } from "../src/services/apiKeyService.js";
import { UserRole } from "@prisma/client";

const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");

const createTenantBundle = async (tenantName: string) => {
  const tenant = await prisma.tenant.create({ data: { name: tenantName } });

  const owner = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `owner@${tenantName.toLowerCase().replace(/\s+/g, "")}.example.com`,
      name: `${tenantName} Owner`,
      role: UserRole.OWNER
    }
  });

  const members = await Promise.all(
    [1, 2].map((index) =>
      prisma.user.create({
        data: {
          tenantId: tenant.id,
          email: `member${index}@${tenantName.toLowerCase().replace(/\s+/g, "")}.example.com`,
          name: `${tenantName} Member ${index}`,
          role: UserRole.MEMBER
        }
      })
    )
  );

  const key = generateRawApiKey();
  const keyHash = await hashApiKey(key.rawKey);
  const apiKey = await prisma.apiKey.create({
    data: {
      tenantId: tenant.id,
      userId: owner.id,
      label: "seed-primary-key",
      keyPrefix: key.prefix,
      keyHash
    }
  });

  return {
    tenant,
    owner,
    members,
    apiKey,
    rawApiKey: key.rawKey
  };
};

const seedRateLimitScenarios = async (tenantId: string, apiKeyId: string) => {
  const now = Date.now();
  const endpoint = "GET /resources";

  const globalKey = `rl:global:${tenantId}`;
  const endpointKey = `rl:endpoint:${tenantId}:${endpoint}`;
  const burstKey = `rl:burst:${apiKeyId}`;

  for (let i = 0; i < 800; i += 1) {
    await redis.zadd(globalKey, now - 1000 + i, `${now}-${i}`);
  }
  await redis.pexpire(globalKey, 60_000);

  for (let i = 0; i < 100; i += 1) {
    await redis.zadd(endpointKey, now - 1000 + i, `${now}-e-${i}`);
  }
  await redis.pexpire(endpointKey, 60_000);

  for (let i = 0; i < 40; i += 1) {
    await redis.zadd(burstKey, now - 100 + i, `${now}-b-${i}`);
  }
  await redis.pexpire(burstKey, 5_000);
};

const seedAuditChain = async (tenantId: string, actorUserId: string, actorApiKeyId: string) => {
  for (let i = 1; i <= 10; i += 1) {
    await appendAuditLog(prisma, {
      tenantId,
      actorUserId,
      actorApiKeyId,
      action: "SEED_EVENT",
      resourceType: "seed",
      resourceId: `seed-${i}`,
      previousValue: i === 1 ? null : { step: i - 1 },
      newValue: { step: i },
      ipAddress: "127.0.0.1"
    });
  }
};

const main = async () => {
  await prisma.emailDeliveryLog.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.resource.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.user.deleteMany();
  await prisma.tenant.deleteMany();

  const tenantA = await createTenantBundle("Acme Corp");
  const tenantB = await createTenantBundle("Beta Labs");

  await seedAuditChain(tenantA.tenant.id, tenantA.owner.id, tenantA.apiKey.id);
  await seedAuditChain(tenantB.tenant.id, tenantB.owner.id, tenantB.apiKey.id);

  await seedRateLimitScenarios(tenantA.tenant.id, tenantA.apiKey.id);
  await seedRateLimitScenarios(tenantB.tenant.id, tenantB.apiKey.id);

  console.info("Seed completed");
  console.info("Tenant A Owner Key (shown once):", tenantA.rawApiKey);
  console.info("Tenant B Owner Key (shown once):", tenantB.rawApiKey);
};

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  });
