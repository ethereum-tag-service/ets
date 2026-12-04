import { timingSafeEqual } from "node:crypto";
import { getSupabaseClient } from "@/lib/supabase";
import { type NextRequest, NextResponse } from "next/server";

/** Constant-time check of the Authorization header against `Bearer <secret>`. */
function isAuthorized(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret || !authHeader) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(authHeader);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

interface DiscordStatusParams {
  totalSubscribers: number;
  newLast24h: number;
  dbStatus: "healthy" | "error";
  error?: string;
}

async function sendDiscordStatus(stats: DiscordStatusParams): Promise<void> {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return;

  const isHealthy = stats.dbStatus === "healthy";

  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embeds: [
          {
            title: isHealthy ? "ETS Site Status" : "ETS Site Alert",
            color: isHealthy ? 0x00ff00 : 0xff0000,
            fields: [
              {
                name: "Database",
                value: isHealthy ? "Healthy" : `Error: ${stats.error}`,
                inline: true,
              },
              {
                name: "Total Subscribers",
                value: String(stats.totalSubscribers),
                inline: true,
              },
              {
                name: "New (24h)",
                value: String(stats.newLast24h),
                inline: true,
              },
            ],
            timestamp: new Date().toISOString(),
            footer: { text: "Keepalive Heartbeat" },
          },
        ],
      }),
    });
  } catch (error) {
    console.error("Failed to send Discord notification:", error);
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Fail closed: with no CRON_SECRET configured (staging), nothing is authorized.
  if (!isAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase is not configured" }, { status: 503 });
  }

  try {
    // Count total subscribers
    const { count: totalCount, error: countError } = await supabase
      .from("email_subscribers")
      .select("*", { count: "exact", head: true });

    if (countError) throw countError;

    // Count new subscribers in last 24 hours
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count: newCount, error: newError } = await supabase
      .from("email_subscribers")
      .select("*", { count: "exact", head: true })
      .gte("created_at", oneDayAgo);

    if (newError) throw newError;

    // Write keepalive ping 70% of the time to exercise write path
    const didWrite = Math.random() > 0.3;
    if (didWrite) {
      const { error: insertError } = await supabase
        .from("keepalive_pings")
        .insert({ pinged_at: new Date().toISOString() });

      if (insertError) throw insertError;

      // Clean up pings older than 7 days
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      await supabase.from("keepalive_pings").delete().lt("pinged_at", sevenDaysAgo);
    }

    await sendDiscordStatus({
      totalSubscribers: totalCount ?? 0,
      newLast24h: newCount ?? 0,
      dbStatus: "healthy",
    });

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      totalSubscribers: totalCount ?? 0,
      newLast24h: newCount ?? 0,
      didWrite,
    });
  } catch (error) {
    console.error("Keepalive error:", error);

    await sendDiscordStatus({
      totalSubscribers: 0,
      newLast24h: 0,
      dbStatus: "error",
      error: String(error),
    });

    return NextResponse.json({ error: "Keepalive failed", details: String(error) }, { status: 500 });
  }
}
