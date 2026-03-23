import { PrismaClient } from "@prisma/client";

const scopedModels = ["user", "apiKey", "resource", "auditLog", "emailDeliveryLog"] as const;

type ScopedModel = (typeof scopedModels)[number];

type ModelDelegate = {
  findMany: (args?: Record<string, unknown>) => Promise<unknown>;
  findFirst: (args?: Record<string, unknown>) => Promise<unknown>;
  create: (args: Record<string, any>) => Promise<unknown>;
  updateMany: (args: Record<string, any>) => Promise<unknown>;
  deleteMany: (args: Record<string, any>) => Promise<unknown>;
  count: (args?: Record<string, unknown>) => Promise<number>;
};

const scopeWhere = (where: Record<string, any> | undefined, tenantId: string) => {
  if (!where) {
    return { tenantId };
  }
  return { AND: [{ tenantId }, where] };
};

const wrapModel = (delegate: ModelDelegate, tenantId: string) => {
  return {
    findMany: (args: Record<string, any> = {}) => delegate.findMany({ ...args, where: scopeWhere(args.where, tenantId) }),
    findFirst: (args: Record<string, any> = {}) => delegate.findFirst({ ...args, where: scopeWhere(args.where, tenantId) }),
    create: (args: Record<string, any>) => delegate.create({ ...args, data: { ...args.data, tenantId } }),
    updateMany: (args: Record<string, any>) => delegate.updateMany({ ...args, where: scopeWhere(args.where, tenantId) }),
    deleteMany: (args: Record<string, any>) => delegate.deleteMany({ ...args, where: scopeWhere(args.where, tenantId) }),
    count: (args: Record<string, any> = {}) => delegate.count({ ...args, where: scopeWhere(args.where, tenantId) })
  };
};

export const tenantScope = (db: PrismaClient, tenantId: string) => {
  const scoped: Partial<Record<ScopedModel, ReturnType<typeof wrapModel>>> = {};

  for (const model of scopedModels) {
    const delegate = db[model as keyof PrismaClient] as unknown as ModelDelegate;
    scoped[model] = wrapModel(delegate, tenantId);
  }

  return {
    ...scoped,
    tenantId
  };
};
