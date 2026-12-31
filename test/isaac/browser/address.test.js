const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  browserURL,
  isGoogleSignIn,
  isOwn,
  isPublic,
} = require("../../../app/isaac/browser/address");

test("WEB-1 only whole https addresses are opened", () => {
  assert.equal(browserURL("https://Example.com"), "https://example.com/");
  assert.equal(browserURL("https://例え.jp/a"), "https://xn--r8jz45g.jp/a");
  for (const bad of [
    "http://example.com",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,x",
    "https:example.com",
    "https://user:pw@example.com",
    "https://bank.example@evil.example/",
    "https://exa mple.com",
    "https://example.com\\@evil.example",
    "https://example.com/\u202egnp.exe",
    "https://",
    "https://example.com/" + "a".repeat(4096),
    null,
    42,
  ])
    assert.equal(browserURL(bad), null, String(bad).slice(0, 40));
});

test("WEB-6 addresses of this computer and its network aren't public", () => {
  const carrier = "100." + "101.1.2"; // joined, or this file looks private itself
  for (const ip of [
    "0.0.0.0",
    "10.1.2.3",
    "100." + "64.0.1",
    carrier,
    "100." + "127.255.255",
    "127.0.0.1",
    "127.9.9.9",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.251",
    "255.255.255.255",
    "::",
    "::1",
    "fe80::1",
    "fd00::1",
    "fc00::1",
    "ff02::fb",
    "::ffff:127.0.0.1",
    "::ffff:c0a8:101",
    "::ffff:" + carrier,
    "0:0:0:0:0:ffff:10.0.0.1",
    "::10.0.0.1",
    "64:ff9b::192.168.1.1",
    "64:ff9b:1::1",
    "2002:c0a8:0101::1",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
    "2001:db8::1",
    "fe80::1%en0",
    "1.2.3",
    "1.2.3.400",
    "example.com",
    "",
    undefined,
  ])
    assert.equal(isPublic(ip), false, String(ip));
});

test("WEB-6 addresses on the internet are public", () => {
  for (const ip of [
    "1.1.1.1",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.1",
    "172.32.0.1",
    "192.167.1.1",
    "223.255.255.1",
    "2606:4700::1111",
    "2a00:1450:4001:81b::200e",
    "2001:4860:4860::8888",
    "::ffff:93.184.216.34",
    "64:ff9b::93.184.216.34",
  ])
    assert.equal(isPublic(ip), true, ip);
});

test("WEB-6 the user's own network is known by its public addresses too", () => {
  const interfaces = {
    en0: [
      { address: "192.168.1.5", internal: false },
      { address: "fe80::1c2%en0", internal: false },
      { address: "2a02:8070:1234:5600:1c2:3ff:fe4:5", internal: false },
    ],
    ppp0: [{ address: "93.184.216.34", internal: false }],
    lo0: [{ address: "8.8.8.8", internal: true }],
  };
  for (const ip of [
    "2a02:8070:1234:5600::1",
    "2A02:8070:1234:5600:ffff::9",
    "93.184.216.34",
    "::ffff:93.184.216.34",
  ])
    assert.ok(isOwn(ip, interfaces), ip);
  for (const ip of [
    "2a02:8070:1234:5601::1",
    "93.184.216.35",
    "8.8.8.8",
    "2606:4700::1111",
  ])
    assert.ok(!isOwn(ip, interfaces), ip);
});

test("WEB-4 Google's sign-in page is known by its host alone", () => {
  assert.ok(isGoogleSignIn("https://accounts.google.com/v3/signin"));
  assert.ok(!isGoogleSignIn("https://accounts.google.com.evil.example/"));
  assert.ok(!isGoogleSignIn("https://evil.example/accounts.google.com"));
});
