import { AsyncLocalStorage } from "node:async_hooks";

export type RequestContext = {
  tenantId?: string;
  userId?: string;
  apiKeyId?: string;
  role?: "OWNER" | "MEMBER";
  ipAddress?: string;
};

const requestContextStore = new AsyncLocalStorage<RequestContext>();

export const runWithContext = <T>(context: RequestContext, fn: () => Promise<T>) => {
  return requestContextStore.run(context, fn);
};

export const getContext = () => requestContextStore.getStore();
