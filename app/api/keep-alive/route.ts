import { NextResponse } from "next/server";
import { pingDatabase } from "@/lib/runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Called once a day by the keep-alive schedule in vercel.json, so Supabase doesn't pause the
 * project for being idle. A failure answers with an error status, so it shows up as a failed
 * run in Vercel's logs instead of passing quietly.
 */
export async function GET(req: Request) {
  // Vercel sends this header with every scheduled request once CRON_SECRET is set.
  // Without a secret the route is open, which gives a stranger nothing: one tiny read and
  // a status word.
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ status: "unauthorized" }, { status: 401 });
  }

  const status = await pingDatabase();
  const code = status === "ok" ? 200 : status === "not_configured" ? 503 : 500;
  return NextResponse.json({ status }, { status: code });
}
