import { test } from "node:test";
import assert from "node:assert/strict";
import { retryable } from "./db.js";

const neonError = (code: string) => Object.assign(new Error("Error connecting to database: TypeError: fetch failed"), { sourceError: Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) }) });

test("a query the network never sent is retried, read or write", () => {
  assert.equal(retryable(neonError("ENOTFOUND"), "SELECT 1"), true);
  assert.equal(retryable(neonError("ENOTFOUND"), "INSERT INTO t VALUES (1)"), true);
});

test("a cut-off connection is retried only for a read", () => {
  assert.equal(retryable(neonError("ECONNRESET"), "SELECT value FROM settings WHERE key = ?"), true);
  assert.equal(retryable(neonError("ECONNRESET"), "UPDATE applications SET status = ?"), false);
  assert.equal(retryable(neonError("ECONNRESET"), "INSERT INTO events (a) VALUES (?) RETURNING id"), false);
});

test("a database error is not retried", () => {
  assert.equal(retryable(Object.assign(new Error("syntax error"), { code: "42601" }), "SELECT"), false);
  assert.equal(retryable(new Error("boom"), "SELECT 1"), false);
});
