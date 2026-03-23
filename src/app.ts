import Fastify from "fastify";
import sensible from "@fastify/sensible";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { Redis } from "ioredis";
import { prisma } from "./db/prisma.js";
import { env } from "./config/env.js";
import { registerErrorHandler } from "./plugins/errorHandler.js";
import { registerAuthPlugin } from "./plugins/auth.js";
import { registerRateLimitPlugin } from "./plugins/rateLimit.js";
import { registerApiRoutes } from "./routes/api.js";
import { registerInternalRoutes } from "./routes/internal.js";
import { EmailQueueEngine } from "./queue/emailQueue.js";
import { MetricsService } from "./services/metricsService.js";

export const buildApp = async () => {
  const app = Fastify({
    logger: {
      transport: env.NODE_ENV === "development" ? { target: "pino-pretty" } : undefined
    }
  });

  const redis = new Redis(env.REDIS_URL);
  const metricsService = new MetricsService(redis, prisma);
  const emailQueue = new EmailQueueEngine(env.REDIS_URL, prisma);
  await emailQueue.start();

  app.decorate("prisma", prisma);
  app.decorate("redis", redis);
  app.decorate("emailQueue", emailQueue);
  app.decorate("metricsService", metricsService);

  await app.register(sensible);
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Velozity Multi-Tenant API",
        version: "1.0.0"
      }
    }
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  const responseTimes: Array<{ at: number; durationMs: number }> = [];
  const requestStartTimes = new WeakMap<object, number>();

  app.addHook("onRequest", async (request) => {
    requestStartTimes.set(request.raw, Date.now());
  });

  app.addHook("onResponse", async (request) => {
    if (!request.auth) {
      return;
    }

    const startAt = requestStartTimes.get(request.raw) ?? Date.now();

    responseTimes.push({
      at: Date.now(),
      durationMs: Date.now() - startAt
    });

    const threshold = Date.now() - 60_000;
    while (responseTimes.length > 0 && responseTimes[0].at < threshold) {
      responseTimes.shift();
    }
  });

  const getAverageResponseTime = () => {
    if (responseTimes.length === 0) {
      return 0;
    }

    const total = responseTimes.reduce((sum, item) => sum + item.durationMs, 0);
    return Number((total / responseTimes.length).toFixed(2));
  };

  await registerErrorHandler(app);
  await registerInternalRoutes(app, getAverageResponseTime);
  await registerAuthPlugin(app);
  await registerRateLimitPlugin(app, {
    redis,
    metrics: metricsService,
    emailQueue
  });
  await registerApiRoutes(app);

  app.get("/openapi.json", async () => app.swagger());

  app.addHook("onClose", async () => {
    await Promise.all([redis.quit(), prisma.$disconnect()]);
  });

  return app;
};
