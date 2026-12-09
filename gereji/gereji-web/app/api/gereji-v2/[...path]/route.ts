import { NextRequest, NextResponse } from "next/server";
import { gerejiApi } from "@/lib/hudumika/gereji-api";
import { errorResponse } from "@/lib/hudumika/client";

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await ctx.params;
    const qs = req.nextUrl.search || "";
    const target = `/v1/gereji/${path.join("/")}${qs}`;
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.json().catch(() => undefined);
    const data =
      req.method === "GET" ? await gerejiApi.get(target)
        : req.method === "POST" ? await gerejiApi.post(target, body)
          : req.method === "PATCH" ? await gerejiApi.patch(target, body)
            : req.method === "PUT" ? await gerejiApi.put(target, body)
              : await gerejiApi.delete(target);
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;
