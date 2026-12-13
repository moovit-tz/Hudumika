import { headers } from "next/headers";
import { readSessionToken } from "./session-token";
import { HudumikaError } from "./client";

const GULAX_API_BASE = (process.env.GULAX_API_URL ?? process.env.GEREJI_API_URL ?? "http://127.0.0.1:3003").replace(/\/+$/, "");

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const h = await headers();
  const token = await readSessionToken(h);
  // The session cookie decodes to an object; the Ondi access token is one field of it.
  if (!token?.accessToken) {
    throw new HudumikaError(401, "Authentication required");
  }
  const url = `${GULAX_API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
  const options: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${token.accessToken}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  };
  let res: Response;
  try {
    res = await fetch(url, options);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new HudumikaError(503, "The Gulax service is unavailable. Try again shortly.");
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    throw new HudumikaError(res.status, data?.error || data?.message || `Gulax API error (${res.status})`, data);
  }
  return data as T;
}

export const gulaxApi = {
  get: <T = any>(path: string) => request<T>("GET", path),
  post: <T = any>(path: string, body?: unknown) => request<T>("POST", path, body),
  patch: <T = any>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  put: <T = any>(path: string, body?: unknown) => request<T>("PUT", path, body),
  delete: <T = any>(path: string) => request<T>("DELETE", path),
};
