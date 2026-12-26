import assert from "node:assert/strict";
import test from "node:test";
import { statusMessage, connectionMessage } from "./src/diagnostics.ts";

test("a status without a model reply never counts as a successful test", () => {
  for (const code of [200,204]) assert.match(statusMessage(code), /No text reply/);
  for (const code of [400,405,422]) assert.match(statusMessage(code), /endpoint and model/);
  assert.match(statusMessage(403), /API Key/);
  for (const code of [301,302,307,308]) assert.match(statusMessage(code), /redirected.+Base URL/);
  assert.match(statusMessage(401), /API Key/);
  assert.match(statusMessage(404), /model name/);
  assert.match(statusMessage(429), /rate limiting/);
  assert.match(statusMessage(502), /gateway/);
  for (const reason of ["DNS lookup failed","TLS verification failed","Connection refused","proxy","Request timed out","unexpected"])
    assert.doesNotMatch(connectionMessage(reason + " private server text"), /private/);
});
