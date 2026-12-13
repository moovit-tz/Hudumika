import { NextRequest, NextResponse } from "next/server";
import { gulaxApi } from "@/lib/hudumika/gulax-api";
import { errorResponse } from "@/lib/hudumika/client";

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await ctx.params;
    const qs = req.nextUrl.search || "";
    const target = `/v1/gulax/${path.join("/")}${qs}`;
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.json().catch(() => undefined);
    const data =
      req.method === "GET" ? await gulaxApi.get(target)
        : req.method === "POST" ? await gulaxApi.post(target, body)
          : req.method === "PATCH" ? await gulaxApi.patch(target, body)
            : req.method === "PUT" ? await gulaxApi.put(target, body)
              : await gulaxApi.delete(target);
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
