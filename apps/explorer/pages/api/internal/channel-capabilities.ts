import {
  type ChannelCapabilitiesData,
  type ChannelCapabilitiesDiagnostics,
  channelCapabilitiesFromPayload,
  channelCapabilitiesUnavailableFromErrorPayload,
} from "@/lib/channelApi";
import type { NextApiRequest, NextApiResponse } from "next";

const RESPONSE_BODY_LOG_LIMIT = 500;

function getChannelApiBaseUrl(): string {
  return process.env.CHANNEL_API_BASE_URL || process.env.NEXT_PUBLIC_CHANNEL_API_BASE_URL || "";
}

async function readUpstreamJson(upstream: Response, channelRef: string): Promise<unknown | null> {
  try {
    return await upstream.clone().json();
  } catch (error) {
    const body = await upstream.text().catch(() => "");
    console.error("[channel-capabilities] upstream JSON parse failure:", {
      channelRef,
      status: upstream.status,
      body: body.slice(0, RESPONSE_BODY_LOG_LIMIT),
      error,
    });
    return null;
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ChannelCapabilitiesData | { error: string }>,
) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const channelRef = typeof req.query.channelRef === "string" ? req.query.channelRef : "";
  if (!channelRef) {
    return res.status(400).json({ error: "Missing channelRef" });
  }

  const channelApiBaseUrl = getChannelApiBaseUrl();
  if (!channelApiBaseUrl) {
    return res.status(503).json({ error: "CHANNEL_API_BASE_URL is not configured" });
  }

  try {
    const upstream = await fetch(
      `${channelApiBaseUrl.replace(/\/$/, "")}/channels/${encodeURIComponent(channelRef)}/capabilities`,
      {
        headers: { Accept: "application/json" },
      },
    );

    const payload = await readUpstreamJson(upstream, channelRef);
    if (!payload) {
      return res.status(502).json({ error: "Invalid Channel API response" });
    }

    if (upstream.ok) {
      const diagnostics: ChannelCapabilitiesDiagnostics = { failedFields: [], logValidationFailures: true };
      const capabilities = channelCapabilitiesFromPayload(payload, channelRef, diagnostics);
      if (!capabilities) {
        console.error("[channel-capabilities] invalid upstream payload:", {
          channelRef,
          failedFields: diagnostics.failedFields,
        });
        return res.status(502).json({ error: "Invalid Channel API response" });
      }

      return res.status(200).json(capabilities);
    }

    const unavailable = channelCapabilitiesUnavailableFromErrorPayload(payload, channelRef);
    if (unavailable) {
      const statusCode = unavailable.unavailableReason === "channel-api-not-found" ? 404 : 200;
      return res.status(statusCode).json(unavailable);
    }

    console.error("[channel-capabilities] upstream failure:", { channelRef, status: upstream.status, payload });
    return res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({
      error: "Channel capabilities are unavailable",
    });
  } catch (error) {
    console.error("[channel-capabilities] proxy failure:", { channelRef, error });
    return res.status(502).json({
      error: "Failed to fetch channel capabilities",
    });
  }
}
