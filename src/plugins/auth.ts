import { FastifyInstance } from "fastify";
import { ApiError } from "../services/errors.js";
import { getPrefixFromRawKey, verifyApiKeyHash } from "../services/apiKeyService.js";
import { prisma } from "../db/prisma.js";

const extractApiKey = (header: string | undefined) => {
  if (!header) {
    return null;
  }
  if (header.startsWith("Bearer ")) {
    return header.slice("Bearer ".length).trim();
  }
  return header.trim();
};

export const registerAuthPlugin = async (app: FastifyInstance) => {
  app.addHook("onRequest", async (request) => {
    if (request.url.startsWith("/health") || request.url.startsWith("/metrics") || request.url.startsWith("/docs") || request.url.startsWith("/openapi")) {
      return;
    }

    const rawKey = extractApiKey((request.headers["x-api-key"] as string | undefined) ?? request.headers.authorization);
    if (!rawKey) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Missing API key", statusCode: 401 });
    }

    const prefix = getPrefixFromRawKey(rawKey);
    if (!prefix) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Invalid API key format", statusCode: 401 });
    }

    const now = new Date();
    const candidates = await prisma.apiKey.findMany({
      where: {
        keyPrefix: prefix,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
      },
      include: {
        user: true,
        tenant: true
      }
    });

    for (const candidate of candidates) {
      const ok = await verifyApiKeyHash(candidate.keyHash, rawKey);
      if (!ok) {
        continue;
      }

      await prisma.apiKey.update({
        where: { id: candidate.id },
        data: { lastUsedAt: now }
      });

      request.auth = {
        tenantId: candidate.tenantId,
        userId: candidate.userId,
        role: candidate.user.role,
        apiKeyId: candidate.id
      };
      return;
    }

    throw new ApiError({ code: "UNAUTHORIZED", message: "API key is invalid or expired", statusCode: 401 });
  });
};
