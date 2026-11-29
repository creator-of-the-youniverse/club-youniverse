import {
  supabase,
  activeSupabaseUrl,
  supabaseConfigSource,
} from "../../services/supabaseClient";

export interface TableCheckMetric {
  ok: boolean;
  latencyMs: number;
  rowCount: number | null;
  error: string | null;
  note?: string;
}

export interface RealtimeCheckMetric {
  channelName: string;
  status: string;
  latencyMs: number;
  error: string | null;
}

export interface SupabaseDiagnosticReport {
  timestamp: string;
  supabaseUrl: string;
  projectRef: string | null;
  configSource: "import.meta.env" | "localStorage" | "default";
  hasEnvUrl: boolean;
  hasEnvKey: boolean;
  auth: {
    authenticated: boolean;
    userId: string | null;
    error: string | null;
  };
  tables: {
    broadcasts: TableCheckMetric;
    songs: TableCheckMetric;
    profiles: TableCheckMetric;
  };
  storage: {
    ok: boolean;
    latencyMs: number;
    entryCount: number | null;
    error: string | null;
  };
  realtime: {
    broadcastsDb: RealtimeCheckMetric;
    siteCommands: RealtimeCheckMetric;
  };
  summary: string[];
}

async function checkRealtimeChannel(
  channelName: string,
  configure: (channel: ReturnType<typeof supabase.channel>) => ReturnType<typeof supabase.channel>,
  timeoutMs = 6000,
): Promise<RealtimeCheckMetric> {
  const startedAt = performance.now();
  return new Promise((resolve) => {
    let settled = false;
    const channel = configure(supabase.channel(channelName));

    const finish = async (status: string, err?: unknown) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      const latencyMs = Math.round(performance.now() - startedAt);
      const errorMessage =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : err && typeof err === "object" && "message" in err
              ? String((err as { message?: unknown }).message)
              : err
                ? JSON.stringify(err)
                : null;
      try {
        await supabase.removeChannel(channel);
      } catch {
        // Ignore cleanup errors on diagnostic channel
      }
      resolve({
        channelName,
        status,
        latencyMs,
        error: errorMessage,
      });
    };

    const timerId = window.setTimeout(() => {
      void finish("TIMED_OUT", "Subscription timed out before reaching SUBSCRIBED");
    }, timeoutMs);

    channel.subscribe((status, err) => {
      if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        void finish(status, err);
      }
    });
  });
}

let inFlightDiagnostic: Promise<SupabaseDiagnosticReport> | null = null;

export async function runSupabaseDiagnostics(): Promise<SupabaseDiagnosticReport> {
  if (inFlightDiagnostic) return inFlightDiagnostic;

  inFlightDiagnostic = (async () => {
    const env = (import.meta as { env?: Record<string, string | undefined> }).env || {};
    const summary: string[] = [];

    // 1. Auth Check
    let authResult: SupabaseDiagnosticReport["auth"] = {
      authenticated: false,
      userId: null,
      error: null,
    };
    try {
      const { data, error } = await supabase.auth.getUser();
      authResult = {
        authenticated: Boolean(data?.user),
        userId: data?.user?.id || null,
        error: error ? error.message : null,
      };
    } catch (err) {
      authResult.error = err instanceof Error ? err.message : String(err);
    }

    // 2. Broadcasts Table Check
    const broadcastsStart = performance.now();
    let broadcastsMetric: TableCheckMetric;
    try {
      const { data, error } = await supabase
        .from("broadcasts")
        .select("id, current_song_id, radio_state, current_song:songs!current_song_id(id, title)")
        .limit(1)
        .maybeSingle();

      const latencyMs = Math.round(performance.now() - broadcastsStart);
      if (error) {
        broadcastsMetric = {
          ok: false,
          latencyMs,
          rowCount: null,
          error: `${error.code || "ERR"}: ${error.message}`,
        };
        summary.push(`broadcasts query failed: ${error.message}`);
      } else if (!data) {
        broadcastsMetric = {
          ok: false,
          latencyMs,
          rowCount: 0,
          error: "broadcasts table returned 0 rows",
        };
        summary.push("broadcasts table has 0 rows (run SUPABASE_BROADCASTS.sql).");
      } else {
        const joinedSong = (data as { current_song?: unknown }).current_song;
        const note =
          data.current_song_id && !joinedSong
            ? `current_song_id (${data.current_song_id}) did not resolve a song row (missing row or RLS).`
            : undefined;
        if (note) summary.push(note);
        broadcastsMetric = {
          ok: true,
          latencyMs,
          rowCount: 1,
          error: null,
          note,
        };
      }
    } catch (err) {
      broadcastsMetric = {
        ok: false,
        latencyMs: Math.round(performance.now() - broadcastsStart),
        rowCount: null,
        error: err instanceof Error ? err.message : String(err),
      };
      summary.push(`broadcasts request threw: ${broadcastsMetric.error}`);
    }

    // 3. Songs Table Check
    const songsStart = performance.now();
    let songsMetric: TableCheckMetric;
    try {
      const { data, count, error } = await supabase
        .from("songs")
        .select("id", { count: "exact" })
        .limit(5);
      const latencyMs = Math.round(performance.now() - songsStart);
      if (error) {
        songsMetric = {
          ok: false,
          latencyMs,
          rowCount: null,
          error: `${error.code || "ERR"}: ${error.message}`,
        };
        summary.push(`songs query failed: ${error.message}`);
      } else {
        const resolvedCount = typeof count === "number" ? count : (data?.length ?? 0);
        const note =
          resolvedCount === 0
            ? authResult.authenticated
              ? "songs table returned 0 rows for authenticated user."
              : "songs table returned 0 rows for anon role (ensure GRANT SELECT ON TABLE public.songs TO anon and an anon SELECT RLS policy exist)."
            : undefined;
        if (note) summary.push(note);
        songsMetric = {
          ok: resolvedCount > 0,
          latencyMs,
          rowCount: resolvedCount,
          error: null,
          note,
        };
      }
    } catch (err) {
      songsMetric = {
        ok: false,
        latencyMs: Math.round(performance.now() - songsStart),
        rowCount: null,
        error: err instanceof Error ? err.message : String(err),
      };
      summary.push(`songs request threw: ${songsMetric.error}`);
    }

    // 4. Profiles Table Check
    const profilesStart = performance.now();
    let profilesMetric: TableCheckMetric;
    try {
      const { data, count, error } = await supabase
        .from("profiles")
        .select("user_id", { count: "exact" })
        .limit(1);
      const latencyMs = Math.round(performance.now() - profilesStart);
      profilesMetric = error
        ? {
            ok: false,
            latencyMs,
            rowCount: null,
            error: `${error.code || "ERR"}: ${error.message}`,
          }
        : {
            ok: true,
            latencyMs,
            rowCount: typeof count === "number" ? count : (data?.length ?? 0),
            error: null,
          };
      if (error) summary.push(`profiles query failed: ${error.message}`);
    } catch (err) {
      profilesMetric = {
        ok: false,
        latencyMs: Math.round(performance.now() - profilesStart),
        rowCount: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    // 5. Storage Bucket Check
    const storageStart = performance.now();
    let storageMetric: SupabaseDiagnosticReport["storage"];
    try {
      const { data, error } = await supabase.storage.from("songs").list("", { limit: 5 });
      storageMetric = {
        ok: !error,
        latencyMs: Math.round(performance.now() - storageStart),
        entryCount: data ? data.length : null,
        error: error ? error.message : null,
      };
      if (error) summary.push(`storage bucket "songs" check failed: ${error.message}`);
    } catch (err) {
      storageMetric = {
        ok: false,
        latencyMs: Math.round(performance.now() - storageStart),
        entryCount: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    // 6. Realtime Checks
    const [broadcastsRt, siteCommandsRt] = await Promise.all([
      checkRealtimeChannel("diag:public:broadcasts", (ch) =>
        ch.on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "broadcasts" },
          () => {},
        ),
      ),
      checkRealtimeChannel("diag:site-commands", (ch) =>
        ch.on("broadcast", { event: "site_command" }, () => {}),
      ),
    ]);

    if (broadcastsRt.status !== "SUBSCRIBED") {
      summary.push(
        `Realtime postgres_changes(broadcasts) ${broadcastsRt.status}: ${broadcastsRt.error || "check Realtime publication"}`,
      );
    }
    if (siteCommandsRt.status !== "SUBSCRIBED") {
      summary.push(
        `Realtime broadcast(site-commands) ${siteCommandsRt.status}: ${siteCommandsRt.error || "check WebSocket/key"}`,
      );
    }

    let projectRef: string | null = null;
    try {
      const host = new URL(activeSupabaseUrl).hostname;
      projectRef = host.endsWith(".supabase.co") ? host.split(".")[0] : host;
    } catch {
      projectRef = null;
    }

    const report: SupabaseDiagnosticReport = {
      timestamp: new Date().toISOString(),
      supabaseUrl: activeSupabaseUrl,
      projectRef,
      configSource: supabaseConfigSource,
      hasEnvUrl: Boolean(env.VITE_SUPABASE_URL),
      hasEnvKey: Boolean(env.VITE_SUPABASE_ANON_KEY),
      auth: authResult,
      tables: {
        broadcasts: broadcastsMetric,
        songs: songsMetric,
        profiles: profilesMetric,
      },
      storage: storageMetric,
      realtime: {
        broadcastsDb: broadcastsRt,
        siteCommands: siteCommandsRt,
      },
      summary,
    };

    const hasFailures =
      !broadcastsMetric.ok ||
      !songsMetric.ok ||
      broadcastsRt.status !== "SUBSCRIBED" ||
      siteCommandsRt.status !== "SUBSCRIBED";

    console.groupCollapsed(
      `%c🔌 Supabase Diagnostics (${hasFailures ? "ISSUES DETECTED" : "ALL OK"}) — ${supabaseConfigSource} [ref: ${projectRef || "unknown"}]: ${activeSupabaseUrl}`,
      hasFailures ? "color:#f59e0b;font-weight:bold" : "color:#10b981;font-weight:bold",
    );
    console.log("Config & Auth:", {
      supabaseUrl: report.supabaseUrl,
      projectRef: report.projectRef,
      configSource: report.configSource,
      hasEnvUrl: report.hasEnvUrl,
      hasEnvKey: report.hasEnvKey,
      authenticated: report.auth.authenticated,
      userId: report.auth.userId,
    });
    console.table({
      "table:broadcasts": {
        ok: broadcastsMetric.ok,
        latencyMs: broadcastsMetric.latencyMs,
        rows: broadcastsMetric.rowCount,
        error: broadcastsMetric.error || broadcastsMetric.note || "-",
      },
      "table:songs": {
        ok: songsMetric.ok,
        latencyMs: songsMetric.latencyMs,
        rows: songsMetric.rowCount,
        error: songsMetric.error || songsMetric.note || "-",
      },
      "table:profiles": {
        ok: profilesMetric.ok,
        latencyMs: profilesMetric.latencyMs,
        rows: profilesMetric.rowCount,
        error: profilesMetric.error || "-",
      },
      "storage:songs": {
        ok: storageMetric.ok,
        latencyMs: storageMetric.latencyMs,
        rows: storageMetric.entryCount,
        error: storageMetric.error || "-",
      },
      "realtime:broadcasts": {
        ok: broadcastsRt.status === "SUBSCRIBED",
        latencyMs: broadcastsRt.latencyMs,
        rows: broadcastsRt.status,
        error: broadcastsRt.error || "-",
      },
      "realtime:site-commands": {
        ok: siteCommandsRt.status === "SUBSCRIBED",
        latencyMs: siteCommandsRt.latencyMs,
        rows: siteCommandsRt.status,
        error: siteCommandsRt.error || "-",
      },
    });
    if (summary.length > 0) {
      console.warn("Supabase Diagnostic Findings:", summary);
    } else {
      console.log("All Supabase REST, Storage, and Realtime checks passed.");
    }
    console.groupEnd();

    return report;
  })();

  try {
    return await inFlightDiagnostic;
  } finally {
    inFlightDiagnostic = null;
  }
}

if (typeof window !== "undefined") {
  (window as unknown as { __debugSupabase?: typeof runSupabaseDiagnostics }).__debugSupabase =
    runSupabaseDiagnostics;
}
