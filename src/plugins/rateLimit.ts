import { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { SlidingWindowRateLimiter } from "../services/rateLimiter.js";
import { MetricsService } from "../services/metricsService.js";
import { EmailQueueEngine } from "../queue/emailQueue.js";
import { ApiError } from "../services/errors.js";

type RateLimitDeps = {
  redis: Redis;
  metrics: MetricsService;
  emailQueue: EmailQueueEngine;
};

const GLOBAL_LIMIT = 1000;
const GLOBAL_WINDOW_MS = 60_000;
const DEFAULT_ENDPOINT_LIMIT = 120;
const ENDPOINT_WINDOW_MS = 60_000;
const BURST_LIMIT = 50;
const BURST_WINDOW_MS = 5_000;

export const registerRateLimitPlugin = async (app: FastifyInstance, deps: RateLimitDeps) => {
  const limiter = new SlidingWindowRateLimiter(deps.redis);

  app.addHook("preHandler", async (request, reply) => {
    if (!request.auth) {
      return;
    }

    const tenantId = request.auth.tenantId;
    const apiKeyId = request.auth.apiKeyId;
    const endpoint = `${request.method} ${request.routerPath ?? request.url}`;
    const endpointLimit = Number(request.routeOptions.config?.endpointRateLimit ?? DEFAULT_ENDPOINT_LIMIT);

    const [globalResult, endpointResult, burstResult] = await Promise.all([
      limiter.check(`rl:global:${tenantId}`, GLOBAL_LIMIT, GLOBAL_WINDOW_MS),
      limiter.check(`rl:endpoint:${tenantId}:${endpoint}`, endpointLimit, ENDPOINT_WINDOW_MS),
      limiter.check(`rl:burst:${apiKeyId}`, BURST_LIMIT, BURST_WINDOW_MS)
    ]);

    reply.header("X-RateLimit-Limit", String(globalResult.limit));
    reply.header("X-RateLimit-Remaining", String(globalResult.remaining));
    reply.header("X-RateLimit-Reset", String(globalResult.resetSeconds));

    await deps.metrics.recordRequest(tenantId, endpoint);

    if (globalResult.count >= Math.floor(GLOBAL_LIMIT * 0.8)) {
      const warningKey = `rl:warned:${tenantId}`;
      const created = await deps.redis.set(warningKey, "1", "EX", 3600, "NX");
      if (created === "OK") {
        const owner = await app.prisma.user.findFirst({ where: { tenantId, role: "OWNER" } });
        const tenant = await app.prisma.tenant.findUnique({ where: { id: tenantId } });
        if (owner && tenant) {
          await deps.emailQueue.enqueue({
            tenantId,
            recipient: owner.email,
            template: "rate-limit-warning",
            params: {
              tenantName: tenant.name,
              usagePercent: String(Math.floor((globalResult.count / GLOBAL_LIMIT) * 100))
            }
          });
        }
      }
    }

    const checks = [
      { tier: "global", result: globalResult },
      { tier: "endpoint", result: endpointResult },
      { tier: "burst", result: burstResult }
    ];

    const breached = checks.find((c) => !c.result.allowed);
    if (breached) {
      await deps.metrics.incrementRateLimitBreach(tenantId);
      throw new ApiError({
        code: "RATE_LIMIT_EXCEEDED",
        message: "Rate limit exceeded",
        statusCode: 429,
        details: {
          tier: breached.tier,
          limit: breached.result.limit,
          currentCount: breached.result.count,
          resetInSeconds: breached.result.resetSeconds
        }
      });
    }
  });
};
