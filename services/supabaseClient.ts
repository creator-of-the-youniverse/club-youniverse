/**
 * @file Initializes and exports the Supabase client.
 * Centralizes Supabase configuration, credential validation, and automatic
 * recovery if stale custom localStorage overrides fail with an invalid API key.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const env = import.meta.env || ({} as Record<string, string | undefined>);

const getStoredValue = (key: string): string | null => {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
};

const clearStoredOverrides = (): void => {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("custom_supabase_url");
      localStorage.removeItem("custom_supabase_anon_key");
    }
  } catch {
    // Ignore storage access errors
  }
};

const cleanCredential = (value?: string | null): string | null => {
  if (!value) return null;
  const trimmed = value.trim().replace(/^['"]+|['"]+$/g, "");
  return trimmed || null;
};

const isValidHttpUrl = (value?: string | null): boolean => {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

const extractJwtRef = (token: string): string | null => {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json =
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(padded, "base64").toString("utf8");
    const payload = JSON.parse(json) as { ref?: string };
    return typeof payload?.ref === "string" ? payload.ref : null;
  } catch {
    return null;
  }
};

const isCompatibleKeyForUrl = (key?: string | null, url?: string | null): boolean => {
  if (!key || !url) return false;
  if (key.startsWith("sb_publishable_")) {
    return key.length > 20;
  }
  if (key.startsWith("eyJ")) {
    const parts = key.split(".");
    if (parts.length !== 3) return false;
    try {
      const hostname = new URL(url).hostname;
      const expectedRef = hostname.endsWith(".supabase.co")
        ? hostname.split(".")[0]
        : null;
      const tokenRef = extractJwtRef(key);
      if (expectedRef && tokenRef && expectedRef !== tokenRef) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
};

export const isInvalidApiKeyError = (error: unknown): boolean => {
  if (!error) return false;
  const msg =
    typeof error === "string"
      ? error
      : typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message || "")
        : "";
  return /invalid api key/i.test(msg);
};

const DEFAULT_SUPABASE_URL = "https://ktfezfnkghtwbkmhxdyd.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_Cpca6J3OdRz7czjQJN-KeQ_RNFc9QQU";

const envUrl = cleanCredential(env.VITE_SUPABASE_URL);
const envKey = cleanCredential(env.VITE_SUPABASE_ANON_KEY);
const storedUrl = cleanCredential(getStoredValue("custom_supabase_url"));
const storedKey = cleanCredential(getStoredValue("custom_supabase_anon_key"));

let resolvedUrl = DEFAULT_SUPABASE_URL;
let resolvedKey = DEFAULT_SUPABASE_ANON_KEY;
let resolvedSource: "import.meta.env" | "localStorage" | "default" = "default";

if (isValidHttpUrl(envUrl) && isCompatibleKeyForUrl(envKey, envUrl)) {
  resolvedUrl = envUrl!;
  resolvedKey = envKey!;
  resolvedSource = "import.meta.env";
} else {
  if (envUrl || envKey) {
    console.warn("⚠️ Incomplete or mismatched import.meta.env Supabase credentials; checking fallbacks.");
  }

  if (isValidHttpUrl(storedUrl) && isCompatibleKeyForUrl(storedKey, storedUrl)) {
    resolvedUrl = storedUrl!;
    resolvedKey = storedKey!;
    resolvedSource = "localStorage";
  } else if (storedUrl || storedKey) {
    console.warn("⚠️ Ignoring invalid or mismatched custom_supabase_* in localStorage.");
    clearStoredOverrides();
  }
}

export let activeSupabaseUrl = resolvedUrl;
export let supabaseConfigSource: "import.meta.env" | "localStorage" | "default" =
  resolvedSource;

const createSupabaseInstance = (url: string, key: string): SupabaseClient =>
  createClient(url, key, {
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });

let activeClient: SupabaseClient = createSupabaseInstance(resolvedUrl, resolvedKey);

/**
 * If a stale custom_supabase_* override in localStorage fails at runtime with
 * "Invalid API key", clear the override and switch to the default client so
 * subsequent queries succeed without manual storage cleanup.
 */
export function recoverFromInvalidApiKey(error: unknown): boolean {
  if (!isInvalidApiKeyError(error)) return false;

  if (supabaseConfigSource === "localStorage") {
    clearStoredOverrides();
    activeSupabaseUrl = DEFAULT_SUPABASE_URL;
    supabaseConfigSource = "default";
    activeClient = createSupabaseInstance(
      DEFAULT_SUPABASE_URL,
      DEFAULT_SUPABASE_ANON_KEY,
    );
    console.warn(
      "🔄 Cleared stale custom_supabase_* localStorage overrides after 'Invalid API key' and switched to default Supabase project.",
    );
    return true;
  }

  return false;
}

export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const value = Reflect.get(activeClient, prop, activeClient);
    return typeof value === "function" ? value.bind(activeClient) : value;
  },
});
