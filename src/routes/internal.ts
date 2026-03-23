import { FastifyInstance } from "fastify";
import { env } from "../config/env.js";
import { toErrorResponse } from "../services/errors.js";

const getInternalKey = (request: { headers: Record<string, unknown> }) => {
  const value = request.headers["x-internal-api-key"];
  if (typeof value === "string") {
    return value;
  }
  return "";
};

export const registerInternalRoutes = async (
  app: FastifyInstance,
  getAverageResponseTime: () => number
) => {
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/health") && !request.url.startsWith("/metrics")) {
      return;
    }

    const key = getInternalKey(request as any);
    if (key !== env.INTERNAL_API_KEY) {
      return reply.status(401).send(toErrorResponse("UNAUTHORIZED", "Invalid internal API key"));
    }
  });

  app.get("/health", async () => {
    const dbHealthy = await app.prisma.$queryRaw`SELECT 1`;
    const redisHealthy = await app.redis.ping();
    const queueDepth = await app.emailQueue.queueDepth();

    return {
      data: {
        api: "ok",
        database: Array.isArray(dbHealthy) ? "ok" : "unknown",
        redis: redisHealthy === "PONG" ? "ok" : "degraded",
        queueDepth,
        averageResponseTimeMsLast60s: getAverageResponseTime()
      }
    };
  });

  app.get("/metrics", async () => {
    const tenants = await app.prisma.tenant.findMany({ select: { id: true, name: true } });
    const metrics = await Promise.all(
      tenants.map(async (tenant) => ({
        tenantId: tenant.id,
        tenantName: tenant.name,
        ...(await app.metricsService.getTenantMetrics(tenant.id))
      }))
    );

    return {
      data: metrics
    };
  });
};
