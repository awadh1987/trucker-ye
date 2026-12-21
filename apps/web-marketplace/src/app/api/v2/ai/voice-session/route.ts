import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    const auth = req.headers.get("authorization");
    if (!auth) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    const mode = body?.mode === "duplex" ? "duplex" : "live";
    const locale = typeof body?.locale === "string" ? body.locale : "ar-YE";

    // Delegate minting to FastAPI backend so server secrets never reach the browser.
    const apiBase = process.env.TRUCKER_API_INTERNAL_URL || "http://127.0.0.1:18040";
    const resp = await fetch(`${apiBase}/api/v2/ai/voice-session`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: auth,
            "X-Trucker-Tenant-Subdomain": req.headers.get("x-trucker-tenant-subdomain") || "",
            "X-Forwarded-Host": req.headers.get("host") || "",
        },
        body: JSON.stringify({ mode, locale, dialect_glossary: "trucker-ye-logistics-v1" }),
        cache: "no-store",
    });

    const data = await resp.json().catch(() => ({}));
    return NextResponse.json(data, { status: resp.status });
}