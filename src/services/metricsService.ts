import type { Redis } from "ioredis";
import { PrismaClient } from "@prisma/client";

const billingPeriodKey = () => {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
};

export class MetricsService {
  constructor(private readonly redis: Redis, private readonly db: PrismaClient) {}

  async recordRequest(tenantId: string, endpoint: string) {
    const period = billingPeriodKey();
    const totalKey = `metrics:${tenantId}:${period}:total`;
    const endpointKey = `metrics:${tenantId}:${period}:endpoint`;

    await this.redis.multi().incr(totalKey).hincrby(endpointKey, endpoint, 1).exec();
  }

  async incrementRateLimitBreach(tenantId: string) {
    const period = billingPeriodKey();
    const breachKey = `metrics:${tenantId}:${period}:breach`;
    await this.redis.incr(breachKey);
  }

  async getTenantMetrics(tenantId: string) {
    const period = billingPeriodKey();
    const [totalRaw, endpointCounts, breachRaw] = await Promise.all([
      this.redis.get(`metrics:${tenantId}:${period}:total`),
      this.redis.hgetall(`metrics:${tenantId}:${period}:endpoint`),
      this.redis.get(`metrics:${tenantId}:${period}:breach`)
    ]);

    const emailStats = await this.db.emailDeliveryLog.groupBy({
      by: ["status"],
      where: {
        tenantId,
        createdAt: {
          gte: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))
        }
      },
      _count: {
        _all: true
      }
    });

    const sent = emailStats.find((x) => x.status === "SENT")?._count._all ?? 0;
    const failed = emailStats.find((x) => x.status === "FAILED")?._count._all ?? 0;
    const totalEmail = sent + failed;

    return {
      billingPeriod: period,
      totalRequests: Number(totalRaw ?? 0),
      requestsByEndpoint: Object.fromEntries(Object.entries(endpointCounts).map(([k, v]) => [k, Number(v)])),
      rateLimitBreaches: Number(breachRaw ?? 0),
      emailDeliverySuccessRate: totalEmail === 0 ? 1 : sent / totalEmail
    };
  }
}
