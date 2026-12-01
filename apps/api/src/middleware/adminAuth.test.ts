import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { createAdminAuthMiddleware } from "./adminAuth.js";

function makeReq(headers: Record<string, string> = {}): Request {
  return {
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

function makeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & { statusCode: number; body: unknown };
}

describe("adminAuth middleware", () => {
  it("fails closed with 503 on mainnet-beta when ADMIN_API_KEY is missing", () => {
    const mw = createAdminAuthMiddleware({ network: "mainnet-beta" });
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    mw(makeReq(), res, next);
    expect(res.statusCode).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows devnet requests when ADMIN_API_KEY is not configured", () => {
    const mw = createAdminAuthMiddleware({ network: "devnet" });
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    mw(makeReq(), res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects missing or wrong key with 401", () => {
    const mw = createAdminAuthMiddleware({
      network: "mainnet-beta",
      adminApiKey: "super-secret-key",
    });
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    mw(makeReq({ "x-api-key": "wrong-key" }), res, next);
    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("accepts valid x-api-key or Bearer token", () => {
    const mw = createAdminAuthMiddleware({
      network: "mainnet-beta",
      adminApiKey: "super-secret-key",
    });

    const next1 = vi.fn() as unknown as NextFunction;
    mw(makeReq({ "x-api-key": "super-secret-key" }), makeRes(), next1);
    expect(next1).toHaveBeenCalledOnce();

    const next2 = vi.fn() as unknown as NextFunction;
    mw(
      makeReq({ authorization: "Bearer super-secret-key" }),
      makeRes(),
      next2,
    );
    expect(next2).toHaveBeenCalledOnce();
  });
});
