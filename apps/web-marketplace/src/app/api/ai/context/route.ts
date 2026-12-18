import { NextRequest, NextResponse } from "next/server";
import {
  buildTruckerGroundedChips,
  resolveTruckerContextEnvelope,
  TRUCKER_SUBAGENTS,
} from "@/lib/aiContextEnvelope";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const envelope = await resolveTruckerContextEnvelope(req, {
      route: sp.get("route") || "/",
      locale: sp.get("lang") || "ar",
      accent: sp.get("accent") || undefined,
      currency: sp.get("currency") || "USD",
    });
    const { followUpChips, actionChips } = buildTruckerGroundedChips(envelope, envelope.dialect);
    return NextResponse.json({
      success: true,
      contextEnvelope: envelope,
      subagents: envelope.allowedSubagents.map((id) => TRUCKER_SUBAGENTS[id]),
      followUpChips: followUpChips.slice(0, 3),
      actionChips: actionChips.slice(0, 3),
    });
  } catch (err) {
    console.error("GET /api/ai/context error:", err);
    return NextResponse.json(
      { success: false, error: "Unable to resolve Trucker AI context envelope." },
      { status: 500 }
    );
  }
}
