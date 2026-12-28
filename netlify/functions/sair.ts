import { getStore } from "@netlify/blobs";
import { handleOptOut } from "@/lib/optout-handler";
import type { VipRateStore } from "@/lib/vip-handler";

declare const Netlify:
  | {
      env?: {
        get(key: string): string | undefined;
      };
    }
  | undefined;

function readRuntimeEnv(key: string): string | undefined {
  if (typeof Netlify !== "undefined" && Netlify?.env?.get) {
    const val = Netlify.env.get(key);
    if (val !== undefined) return val;
  }
  return process.env[key];
}

const runtimeRateStore: VipRateStore = {
  async get(key, options) {
    const store = getStore({ name: "vip-optout-rate", consistency: "strong" });
    if (options?.type === "json") {
      return store.get(key, { type: "json" });
    }
    return store.get(key);
  },
  async setJSON(key, data) {
    const store = getStore({ name: "vip-optout-rate", consistency: "strong" });
    return store.setJSON(key, data);
  },
  async set(key, data) {
    const store = getStore({ name: "vip-optout-rate", consistency: "strong" });
    return store.set(key, data);
  },
};

export default async (req: Request): Promise<Response> => {
  return handleOptOut(req, {
    env: { get: readRuntimeEnv },
    fetch: globalThis.fetch,
    rateStore: runtimeRateStore,
    now: () => Date.now(),
  });
};

export const config = {
  path: "/api/sair",
  method: ["POST"],
};
