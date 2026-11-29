/**
 * @file Initializes and exports the Supabase client.
 * This file centralizes the Supabase configuration, making it easy to use the client
 * across the application for authentication and database interactions.
 */

import { createClient } from "@supabase/supabase-js";

// Vercel and other hosting providers inject environment variables.
// Vite requires the 'VITE_' prefix to expose variables to the client-side code.
// Use optional chaining to guard against runtime environments where import.meta.env might be undefined.

// Use fallback object to prevent crash if import.meta.env is undefined.
const env = import.meta.env || ({} as any);

// Use environment variables or localStorage if available, otherwise fall back to default project URL and key.
const getStoredValue = (key: string) => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
};

const cleanCredential = (value?: string | null) => {
  if (!value) return null;
  const trimmed = value.trim().replace(/^['"]+|['"]+$/g, "");
  return trimmed || null;
};

const isValidHttpUrl = (value?: string | null) => {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

const DEFAULT_SUPABASE_URL = "https://ktfezfnkghtwbkmhxdyd.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_Cpca6J3OdRz7czjQJN-KeQ_RNFc9QQU";

const envUrl = cleanCredential(env.VITE_SUPABASE_URL);
const envKey = cleanCredential(env.VITE_SUPABASE_ANON_KEY);
const storedUrl = cleanCredential(getStoredValue("custom_supabase_url"));
const storedKey = cleanCredential(getStoredValue("custom_supabase_anon_key"));

let supabaseUrl = DEFAULT_SUPABASE_URL;
let supabaseAnonKey = DEFAULT_SUPABASE_ANON_KEY;
let configSource: "import.meta.env" | "localStorage" | "default" = "default";

if (isValidHttpUrl(envUrl) && envKey) {
  supabaseUrl = envUrl!;
  supabaseAnonKey = envKey;
  configSource = "import.meta.env";
} else {
  if (envUrl && !isValidHttpUrl(envUrl)) {
    console.warn("⚠️ Ignoring invalid VITE_SUPABASE_URL:", envUrl);
  } else if ((envUrl && !envKey) || (!envUrl && envKey)) {
    console.warn("⚠️ Incomplete import.meta.env Supabase credentials; falling back.");
  }

  if (isValidHttpUrl(storedUrl) && storedKey) {
    supabaseUrl = storedUrl!;
    supabaseAnonKey = storedKey;
    configSource = "localStorage";
  } else {
    if (storedUrl && !isValidHttpUrl(storedUrl)) {
      console.warn("⚠️ Ignoring invalid custom_supabase_url in localStorage.");
    } else if ((storedUrl && !storedKey) || (!storedUrl && storedKey)) {
      console.warn("⚠️ Incomplete custom_supabase_* in localStorage; using default.");
    }
  }
}

export const activeSupabaseUrl = supabaseUrl;
export const supabaseConfigSource = configSource;

// The Supabase client is guaranteed to be created.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

