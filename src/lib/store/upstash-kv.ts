import type { Redis } from "@upstash/redis";

import type { KvScriptName, KvStore } from "./kv";

/**
 * `jupiterAcquire` body — atomic sliding-window admission for the shared
 * Jupiter queue (SPEC-BE §5.7). Contract (keys/args/return) documented on
 * `KvStore.runScript` in kv.ts; the in-memory twin lives in memory-kv.ts.
 */
export const JUPITER_ACQUIRE_LUA = `
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local globalBudget = tonumber(ARGV[3])
local kindBudget = tonumber(ARGV[4])
local spacingMs = tonumber(ARGV[5])
local stream = KEYS[1]
local kind = KEYS[2]

redis.call('ZREMRANGEBYSCORE', stream, '-inf', now - windowMs)
redis.call('ZREMRANGEBYSCORE', kind, '-inf', now - windowMs)

local count = redis.call('ZCARD', stream)

local last = redis.call('ZRANGE', stream, -1, -1, 'WITHSCORES')
if #last > 0 then
  local lastTs = tonumber(last[2])
  if now - lastTs < spacingMs then
    return {count, lastTs + spacingMs}
  end
end

if count >= globalBudget then
  local oldest = redis.call('ZRANGE', stream, 0, 0, 'WITHSCORES')
  return {count, tonumber(oldest[2]) + windowMs}
end

local kindCount = redis.call('ZCARD', kind)
if kindCount >= kindBudget then
  local oldestKind = redis.call('ZRANGE', kind, 0, 0, 'WITHSCORES')
  return {count, tonumber(oldestKind[2]) + windowMs}
end

local member = tostring(now) .. ':' .. tostring(count + 1)
redis.call('ZADD', stream, now, member)
redis.call('ZADD', kind, now, member)
redis.call('PEXPIRE', stream, windowMs)
redis.call('PEXPIRE', kind, windowMs)
return {count + 1, now}
`;

/**
 * `jupiterDedup` body — atomic put-if-absent for the quote-only dedup cache:
 * `SET key payload EX ttl` only when the key does not exist (or has expired).
 * Returns 1 when stored, 0 when a live entry was left untouched.
 */
export const JUPITER_DEDUP_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]))
return 1
`;

/** Upstash REST backend: each named script maps to its Lua body via EVAL. */
export class UpstashKv implements KvStore {
  constructor(private readonly redis: Redis) {}

  async get(key: string): Promise<string | null> {
    return await this.redis.get(key);
  }

  async set(key: string, value: string, opts?: { exSeconds?: number }): Promise<void> {
    const exSeconds = opts?.exSeconds;
    if (exSeconds === undefined) {
      await this.redis.set(key, value);
    } else {
      await this.redis.set(key, value, { ex: exSeconds });
    }
  }

  async del(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async runScript(name: KvScriptName, keys: string[], args: string[]): Promise<unknown> {
    const script = name === "jupiterAcquire" ? JUPITER_ACQUIRE_LUA : JUPITER_DEDUP_LUA;
    return await this.redis.eval(script, keys, args);
  }

  async ping(): Promise<boolean> {
    return (await this.redis.ping()) === "PONG";
  }
}
