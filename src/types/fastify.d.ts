import "fastify";
import { PrismaClient } from "@prisma/client";
import type { Redis } from "ioredis";
import { EmailQueueEngine } from "../queue/emailQueue.js";
import { MetricsService } from "../services/metricsService.js";

declare module "fastify" {
  interface FastifyInstance {
    prisma: PrismaClient;
    redis: Redis;
    emailQueue: EmailQueueEngine;
    metricsService: MetricsService;
  }

  interface FastifyRequest {
    auth?: {
      tenantId: string;
      userId: string;
      role: "OWNER" | "MEMBER";
      apiKeyId: string;
    };
  }

  interface FastifyContextConfig {
    endpointRateLimit?: number;
    tenantAuthOptional?: boolean;
  }
}
