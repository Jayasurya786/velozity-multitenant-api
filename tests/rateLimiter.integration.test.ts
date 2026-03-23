import Redis from "ioredis-mock";
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { SlidingWindowRateLimiter } from "../src/services/rateLimiter.js";

describe("SlidingWindowRateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("enforces sliding window across boundary", async () => {
    const redis = new Redis();
    const limiter = new SlidingWindowRateLimiter(redis as any);

    const k = "rl:test:window";
    const limit = 2;
    const windowMs = 1000;

    const r1 = await limiter.check(k, limit, windowMs);
    expect(r1.allowed).toBe(true);

    vi.setSystemTime(new Date("2026-01-01T00:00:00.900Z"));
    const r2 = await limiter.check(k, limit, windowMs);
    expect(r2.allowed).toBe(true);

    vi.setSystemTime(new Date("2026-01-01T00:00:00.950Z"));
    const r3 = await limiter.check(k, limit, windowMs);
    expect(r3.allowed).toBe(false);

    vi.setSystemTime(new Date("2026-01-01T00:00:01.001Z"));
    const r4 = await limiter.check(k, limit, windowMs);
    expect(r4.allowed).toBe(true);
  });

  test("reports reset seconds and remaining", async () => {
    const redis = new Redis();
    const limiter = new SlidingWindowRateLimiter(redis as any);

    const result = await limiter.check("rl:test:shape", 1, 5000);
    expect(result.remaining).toBe(0);
    expect(result.resetSeconds).toBeGreaterThan(0);
    expect(result.limit).toBe(1);
  });
});
