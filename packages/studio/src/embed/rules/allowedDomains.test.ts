import { expect, test } from "vite-plus/test";

import { isLoopbackDomain } from "./allowedDomains.js";

test.each([
  "localhost",
  "localhost:5173",
  "app.localhost:3000",
  "LOCALHOST:5173",
  "www.localhost:5173",
  "127.0.0.1",
  "127.0.0.1:4173",
  "www.127.0.0.1:4173",
  "127.255.10.2:8080",
  "[::1]",
  "[::1]:3000",
  "[0:0:0:0:0:0:0:1]:3000",
  "::1",
  "[::ffff:127.0.0.1]:80",
])("%s is a loopback entry, whatever its port", (entry) => {
  expect(isLoopbackDomain(entry)).toBe(true);
});

test.each([
  "maps.example.com",
  "www.example.com",
  "localhost.example.com",
  "mylocalhost:3000",
  "128.0.0.1:3000",
  "www.128.0.0.1",
  "127.0.0.01",
  "127.1",
  "10.0.0.1:3000",
  "0.0.0.0:3000",
  "[::2]:3000",
  "[::1]x",
  "[::1",
  "",
])("%j is not a loopback entry", (entry) => {
  expect(isLoopbackDomain(entry)).toBe(false);
});
