import { FastifyInstance } from "fastify";
import { UserRole } from "@prisma/client";
import { ApiError } from "../services/errors.js";
import { appendAuditLog, verifyAuditChainEntries } from "../services/auditService.js";
import { generateRawApiKey, hashApiKey } from "../services/apiKeyService.js";
import { tenantScope } from "../services/tenantScope.js";

const assertRole = (role: UserRole, required: UserRole) => {
  if (role !== required) {
    throw new ApiError({ code: "FORBIDDEN", message: "Insufficient permission", statusCode: 403 });
  }
};

export const registerApiRoutes = async (app: FastifyInstance) => {
  app.get("/me", async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    const user = await app.prisma.user.findUnique({ where: { id: request.auth.userId } });
    return {
      data: {
        tenantId: request.auth.tenantId,
        user
      }
    };
  });

  app.get("/resources", { config: { endpointRateLimit: 300 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    const scoped = tenantScope(app.prisma, request.auth.tenantId);
    const resources = await scoped.resource!.findMany({ orderBy: { createdAt: "desc" } });
    return { data: resources };
  });

  app.post<{ Body: { name: string; value: Record<string, unknown> } }>("/resources", { config: { endpointRateLimit: 80 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    const scoped = tenantScope(app.prisma, request.auth.tenantId);
    const created = await scoped.resource!.create({
      data: {
        name: request.body.name,
        value: request.body.value
      }
    });

    await appendAuditLog(app.prisma, {
      tenantId: request.auth.tenantId,
      actorUserId: request.auth.userId,
      actorApiKeyId: request.auth.apiKeyId,
      action: "RESOURCE_CREATED",
      resourceType: "resource",
      resourceId: (created as { id: string }).id,
      previousValue: null,
      newValue: created,
      ipAddress: request.ip
    });

    return { data: created };
  });

  app.put<{ Params: { id: string }; Body: { value: Record<string, unknown> } }>("/resources/:id", { config: { endpointRateLimit: 80 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    if (request.auth.role !== "OWNER") {
      throw new ApiError({ code: "FORBIDDEN", message: "Only owners can update resources", statusCode: 403 });
    }

    const scoped = tenantScope(app.prisma, request.auth.tenantId);
    const previous = await scoped.resource!.findFirst({ where: { id: request.params.id } });
    if (!previous) {
      throw new ApiError({ code: "NOT_FOUND", message: "Resource not found", statusCode: 404 });
    }

    await scoped.resource!.updateMany({
      where: { id: request.params.id },
      data: { value: request.body.value }
    });

    const updated = await scoped.resource!.findFirst({ where: { id: request.params.id } });

    await appendAuditLog(app.prisma, {
      tenantId: request.auth.tenantId,
      actorUserId: request.auth.userId,
      actorApiKeyId: request.auth.apiKeyId,
      action: "RESOURCE_UPDATED",
      resourceType: "resource",
      resourceId: request.params.id,
      previousValue: previous,
      newValue: updated,
      ipAddress: request.ip
    });

    return { data: updated };
  });

  app.post<{ Body: { email: string; name: string; role?: UserRole } }>("/users/invite", { config: { endpointRateLimit: 20 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    assertRole(request.auth.role, "OWNER");

    const scoped = tenantScope(app.prisma, request.auth.tenantId);
    const role = request.body.role ?? "MEMBER";

    const existing = await scoped.user!.findFirst({ where: { email: request.body.email } });
    if (existing) {
      throw new ApiError({ code: "CONFLICT", message: "User already exists", statusCode: 409 });
    }

    const user = await scoped.user!.create({
      data: {
        email: request.body.email,
        name: request.body.name,
        role
      }
    });

    const tenant = await app.prisma.tenant.findUnique({ where: { id: request.auth.tenantId } });
    if (tenant) {
      await app.emailQueue.enqueue({
        tenantId: request.auth.tenantId,
        recipient: request.body.email,
        template: "invite-user",
        params: {
          tenantName: tenant.name,
          recipientName: request.body.name
        }
      });
    }

    await appendAuditLog(app.prisma, {
      tenantId: request.auth.tenantId,
      actorUserId: request.auth.userId,
      actorApiKeyId: request.auth.apiKeyId,
      action: "USER_INVITED",
      resourceType: "user",
      resourceId: (user as { id: string }).id,
      previousValue: null,
      newValue: user,
      ipAddress: request.ip
    });

    return { data: user };
  });

  app.post<{ Body: { label: string } }>("/apikeys", { config: { endpointRateLimit: 10 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    assertRole(request.auth.role, "OWNER");

    const { rawKey, prefix } = generateRawApiKey();
    const keyHash = await hashApiKey(rawKey);

    const created = await app.prisma.apiKey.create({
      data: {
        tenantId: request.auth.tenantId,
        userId: request.auth.userId,
        label: request.body.label,
        keyPrefix: prefix,
        keyHash
      }
    });

    await appendAuditLog(app.prisma, {
      tenantId: request.auth.tenantId,
      actorUserId: request.auth.userId,
      actorApiKeyId: request.auth.apiKeyId,
      action: "API_KEY_CREATED",
      resourceType: "api_key",
      resourceId: created.id,
      previousValue: null,
      newValue: { id: created.id, label: created.label, keyPrefix: created.keyPrefix },
      ipAddress: request.ip
    });

    return {
      data: {
        id: created.id,
        label: created.label,
        apiKey: rawKey
      }
    };
  });

  app.post("/apikeys/rotate", { config: { endpointRateLimit: 6 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    assertRole(request.auth.role, "OWNER");

    const current = await app.prisma.apiKey.findUnique({ where: { id: request.auth.apiKeyId } });
    if (!current) {
      throw new ApiError({ code: "NOT_FOUND", message: "Current key not found", statusCode: 404 });
    }

    const graceUntil = new Date(Date.now() + 15 * 60 * 1000);
    await app.prisma.apiKey.update({
      where: { id: current.id },
      data: { expiresAt: graceUntil }
    });

    const { rawKey, prefix } = generateRawApiKey();
    const keyHash = await hashApiKey(rawKey);

    const rotated = await app.prisma.apiKey.create({
      data: {
        tenantId: request.auth.tenantId,
        userId: request.auth.userId,
        label: `${current.label}-rotated`,
        keyPrefix: prefix,
        keyHash,
        rotatedFromId: current.id
      }
    });

    const owner = await app.prisma.user.findUnique({ where: { id: request.auth.userId } });
    const tenant = await app.prisma.tenant.findUnique({ where: { id: request.auth.tenantId } });
    if (owner && tenant) {
      await app.emailQueue.enqueue({
        tenantId: request.auth.tenantId,
        recipient: owner.email,
        template: "api-key-rotated",
        params: {
          tenantName: tenant.name,
          ownerName: owner.name
        }
      });
    }

    await appendAuditLog(app.prisma, {
      tenantId: request.auth.tenantId,
      actorUserId: request.auth.userId,
      actorApiKeyId: request.auth.apiKeyId,
      action: "API_KEY_ROTATED",
      resourceType: "api_key",
      resourceId: rotated.id,
      previousValue: { id: current.id, label: current.label, expiresAt: graceUntil.toISOString() },
      newValue: { id: rotated.id, label: rotated.label, keyPrefix: rotated.keyPrefix },
      ipAddress: request.ip
    });

    return {
      data: {
        id: rotated.id,
        apiKey: rawKey,
        previousKeyExpiresAt: graceUntil.toISOString()
      }
    };
  });

  app.get<{ Querystring: { cursor?: string; limit?: string; actorUserId?: string; action?: string; resourceType?: string; from?: string; to?: string } }>("/audit", { config: { endpointRateLimit: 100 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    const scoped = tenantScope(app.prisma, request.auth.tenantId);
    const limit = Math.min(Number(request.query.limit ?? "25"), 100);
    const cursor = request.query.cursor ? BigInt(request.query.cursor) : undefined;

    const where: Record<string, unknown> = {};
    if (request.query.actorUserId) where.actorUserId = request.query.actorUserId;
    if (request.query.action) where.action = request.query.action;
    if (request.query.resourceType) where.resourceType = request.query.resourceType;
    if (request.query.from || request.query.to) {
      where.createdAt = {
        gte: request.query.from ? new Date(request.query.from) : undefined,
        lte: request.query.to ? new Date(request.query.to) : undefined
      };
    }

    const rows = (await scoped.auditLog!.findMany({
      where,
      orderBy: { id: "asc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    })) as Array<{ id: bigint }>;

    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const nextCursor = hasNext ? items[items.length - 1]?.id.toString() : null;

    return {
      data: items,
      pageInfo: {
        hasNext,
        nextCursor
      }
    };
  });

  app.get("/audit/verify", { config: { endpointRateLimit: 30 } }, async (request) => {
    if (!request.auth) {
      throw new ApiError({ code: "UNAUTHORIZED", message: "Not authenticated", statusCode: 401 });
    }

    const entries = await app.prisma.auditLog.findMany({
      where: { tenantId: request.auth.tenantId },
      orderBy: { id: "asc" }
    });

    return {
      data: verifyAuditChainEntries(entries)
    };
  });
};
