import { getSupabaseClient, isStagingSite } from "@/lib/supabase";
import { type NextRequest, NextResponse } from "next/server";

async function sendDiscordNotification(email: string) {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) {
    console.error("Discord webhook URL not configured");
    return;
  }

  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        embeds: [
          {
            title: "🔔 New Subscriber",
            description: `**Email:** ${email}\n**Source:** Landing Page`,
            color: 0x00ff00, // Green
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });
  } catch (error) {
    console.error("Failed to send Discord notification:", error);
    // Don't throw - notification failure shouldn't break the subscription
  }
}

export async function POST(request: NextRequest) {
  // Staging never writes subscribers, even if it is somehow given credentials.
  if (isStagingSite()) {
    return NextResponse.json({ error: "Signups are off on staging." }, { status: 503 });
  }

  try {
    const { email } = await request.json();

    // Basic email validation: a string of at most 254 characters (RFC 5321), then shape.
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (typeof email !== "string" || email.length > 254 || !emailRegex.test(email)) {
      return NextResponse.json({ error: "Invalid email" }, { status: 400 });
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      console.error("Subscribe: Supabase is not configured");
      return NextResponse.json({ error: "Signups are unavailable." }, { status: 503 });
    }

    // Check if email already exists
    const { data: existing } = await supabase.from("email_subscribers").select("email").eq("email", email);

    // If we found any existing records with this email
    if (existing && existing.length > 0) {
      return NextResponse.json({ message: "Already subscribed." }, { status: 200 });
    }

    // Insert new subscriber
    const { error } = await supabase.from("email_subscribers").insert([
      {
        email,
        source: "landing_page",
      },
    ]);

    if (error) {
      // Check if it's a duplicate key error (race condition or check failed)
      if (error.code === "23505") {
        return NextResponse.json({ message: "Already subscribed." }, { status: 200 });
      }

      console.error("Supabase error:", error);
      return NextResponse.json({ error: "Failed to subscribe" }, { status: 500 });
    }

    // Send Discord notification (don't await to avoid slowing down response)
    sendDiscordNotification(email);

    return NextResponse.json({ message: "Subscribed." }, { status: 201 });
  } catch (error) {
    console.error("Subscribe error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
