import type { Redis } from "ioredis";
import crypto from "node:crypto";

export type RateLimitCheckResult = {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  resetSeconds: number;
};

const LUA_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - windowMs)
local count = redis.call('ZCARD', key)

local allowed = 1
if count < limit then
  redis.call('ZADD', key, now, member)
  count = count + 1
else
  allowed = 0
end

redis.call('PEXPIRE', key, windowMs)

local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local resetSeconds = 0
if oldest[2] ~= nil then
  resetSeconds = math.ceil(((tonumber(oldest[2]) + windowMs) - now) / 1000)
end

if resetSeconds < 0 then
  resetSeconds = 0
end

return {allowed, count, resetSeconds}
`;

export class SlidingWindowRateLimiter {
  constructor(private readonly redis: Redis) {}

  async check(key: string, limit: number, windowMs: number): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const member = `${now}-${crypto.randomUUID()}`;

    const [allowedRaw, countRaw, resetRaw] = (await this.redis.eval(
      LUA_SCRIPT,
      1,
      key,
      now,
      windowMs,
      limit,
      member
    )) as [number, number, number];

    const count = Number(countRaw);
    const allowed = Number(allowedRaw) === 1;
    const resetSeconds = Number(resetRaw);

    return {
      allowed,
      count,
      limit,
      remaining: Math.max(0, limit - count),
      resetSeconds
    };
  }
}
