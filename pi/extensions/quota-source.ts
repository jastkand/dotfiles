// One quota fetch shared by the footer and /my-usage, so a render every few seconds
// costs at most one request a minute. The plan key is resolved from pi's own credentials
// and goes straight into a request header: it is never read from a file, printed, or
// written anywhere a transcript could pick it up.

import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fetchQuota, type Quota } from "./zai-quota.ts";

const TTL_MS = 60_000;

export interface QuotaSource {
  /** The cached quota, refreshed when older than a minute. `force` refreshes first. Undefined while no Z.ai credential is usable or the last request failed. */
  get(ctx: ExtensionContext, options?: { force?: boolean }): Promise<Quota | undefined>;
}

export function createQuotaSource(): QuotaSource {
  let cached: Quota | undefined;
  let attemptedAt = 0;
  let inflight: Promise<Quota | undefined> | undefined;

  const refresh = (ctx: ExtensionContext): Promise<Quota | undefined> => {
    if (inflight) return inflight;
    attemptedAt = Date.now();
    inflight = (async () => {
      try {
        cached = await fetchCurrent(ctx);
        return cached;
      } finally {
        inflight = undefined;
      }
    })();
    return inflight;
  };

  return {
    async get(ctx, options) {
      if (!options?.force && Date.now() - attemptedAt < TTL_MS) return cached;
      return refresh(ctx);
    },
  };
}

/** The plan to report: the current model's when it is a Z.ai one, otherwise the global plan if a key is stored for it. */
async function fetchCurrent(ctx: ExtensionContext): Promise<Quota | undefined> {
  const providerId = await zaiProviderId(ctx);
  if (!providerId) return undefined;
  const apiKey = (await ctx.modelRegistry.getProviderAuth(providerId))?.auth.apiKey;
  const baseUrl = ctx.modelRegistry.getProvider(providerId)?.baseUrl;
  return apiKey && baseUrl ? fetchQuota(baseUrl, apiKey) : undefined;
}

async function zaiProviderId(ctx: ExtensionContext): Promise<string | undefined> {
  const current = ctx.model?.provider ?? "";
  if (/^zai/.test(current)) return current;
  return (await ctx.modelRegistry.getProviderAuth("zai"))?.auth.apiKey ? "zai" : undefined;
}
