// /graphql (rewritten here by vercel.json). Module state (cache, in-memory
// counters) lives as long as the function instance.
import { checkRateLimit } from "@vercel/firewall";
import { ResponseCache } from "../lib/cache.js";
import { readConfig } from "../lib/config.js";
import { createGraphqlHandler } from "../lib/handler.js";
import { chooseRateLimiter } from "../lib/ratelimit.js";

export default {
  fetch: createGraphqlHandler({
    config: readConfig(process.env),
    fetch: globalThis.fetch,
    limiter: chooseRateLimiter(process.env, checkRateLimit),
    cache: new ResponseCache(),
  }),
};
