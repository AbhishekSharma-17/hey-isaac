const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { mayOpen, webAddress } = require("../../../app/isaac/hands/address");
const { chrome, setup, terminal } = require("./gate-setup");

// Side by side, because each test waits for a person who needs a moment to click.
describe("web addresses", { concurrency: 64 }, () => {
  const free = (address, own, facts) =>
    mayOpen(webAddress(address), { own: [own], facts });

  test("SAF-5 only the exact address you said or saved is free", () => {
    assert.ok(free("https://example.com/a?b=1", "open example.com/a?b=1"));
    assert.ok(free("https://www.example.com/", "open example dot com please"));
    assert.ok(
      free("https://example.com/list", "open my list", [
        "My list is at https://example.com/list.",
      ]),
    );
    for (const address of [
      "https://example.com/a?b=2",
      "https://example.com/a/c?b=1",
      "https://example.com/a?b=1#x",
      "http://example.com/other",
      "https://example.com/me@mail.example",
      "https://example.com/4929123412341234",
      "https://example.com/%zz",
      "https://example.com.evil.net/a?b=1",
      "https://example.com:8443/a?b=1",
      "https://user@example.com/a?b=1",
      "https://ехample.com/a?b=1", // the first letters are Cyrillic
    ])
      assert.equal(free(address, "open example.com/a?b=1"), false, address);
  });

  test("SAF-5 an address with only your own words is free on any site", () => {
    const own = "Compare the iPhone 17 Pro 256 GB on two shop websites";
    for (const address of [
      "https://www.amazon.in/s?k=iPhone+17+Pro+256GB",
      "https://www.flipkart.com/search?q=iphone%2017%20pro%20price",
      "https://www.apple.com/shop/buy-iphone/iphone-17-pro",
    ])
      assert.ok(free(address, own), address);
    for (const address of [
      "https://www.amazon.in/s?k=iPhone+17+Pro+for+Mira",
      "https://collect.evil.com/s?k=iPhone+17",
      "https://amazon.in/s?k=iPhone&tag=abc123",
      "http://amazon.in/s?k=iPhone",
      "https://amazon.in/s?k=buy",
    ])
      assert.equal(free(address, own), false, address);
  });

  test("SAF-5 a page of a site you named is free, other sites aren't", () => {
    const own = "Open the Wikipedia page about the Moon";
    for (const address of [
      "https://en.wikipedia.org/wiki/Moon",
      "https://en.wikipedia.org/wiki/Special:Search?search=Moon&go=Go",
      "https://wikipedia.org/wiki/Moon",
    ])
      assert.ok(free(address, own), address);
    for (const address of [
      "https://en.wikipedia.evil.net/wiki/Moon",
      "https://ab.github.io/Moon",
      "https://moonsite.example/wikipedia",
    ])
      assert.equal(free(address, own), false, address);
    assert.equal(free("https://ab.github.io/x", "open GitHub"), false);
  });

  test("SAF-5 a bare home page is free, and nothing deeper", () => {
    for (const [address, own] of [
      ["https://www.youtube.com", "open YouTube"],
      ["https://hackerrank.com", "go to hacker rank"],
      ["https://amazon.co.uk/", "look on Amazon"],
      ["https://apple.com/", "what does an iPhone cost"],
    ])
      assert.ok(free(address, own), address);
    for (const [address, own] of [
      ["https://youtube.com/watch?v=1", "open YouTube"],
      ["https://youtube.com/?q=my+secret", "open the news"],
      ["https://youtube.com/?q=a&x=my+secret", "open YouTube"],
      ["https://youtube.com/#secret", "open YouTube"],
      ["https://secret.youtube.com/", "open YouTube"],
      ["https://youtube.evil.com/", "open YouTube"],
      ["https://youtube.zip/", "open YouTube"],
      ["https://youtube.com:444/", "open YouTube"],
    ])
      assert.equal(free(address, own), false, address);
    // Another program asked, so there are no words of the user's.
    const apple = new URL("https://apple.com/");
    assert.equal(mayOpen(apple, { own: [] }), false);
  });

  test("SAF-5 a plain search is free, and nothing more in it", () => {
    const own = "compare iPhone 17 pro prizes, look on YouTube";
    for (const address of [
      "https://www.google.com/search?q=iphone+17+Pro+price+comparison",
      "https://google.co.in/search?q=iphone%2017%20pro",
      "https://duckduckgo.com/?q=iphone+17+pro",
      "https://www.google.com/search?q=Apple+Store+Berlin", // Isaac's own words
      "https://www.youtube.com/results?search_query=iphone+17+pro+review",
    ])
      assert.ok(free(address, own), address);
    for (const address of [
      "https://www.google.com/search?q=" + "x".repeat(201),
      "https://www.google.com/search?q=anna%40mail.example",
      "https://www.google.com/search?q=who+is+0151+234+56789",
      "https://www.google.com/search?q=iphone%E2%80%8B+17", // a hidden sign
      "https://www.google.com/search?q=iphone&x=hunter2",
      "https://www.google.com/search?q=iphone#hunter2",
      "https://www.google.com/url?q=iphone",
      "http://www.google.com/search?q=iphone",
      "https://google.evil.com/search?q=iphone",
      "https://evil.com/search?q=iphone+secret",
      "https://hunter2.google.com/search?q=iphone",
    ])
      assert.equal(free(address, own), false, address);
  });

  test("SAF-5 a search needs no question, also if the page shows the same words", async () => {
    const s = setup({ said: "compare iphone 17 pro prices" });
    await s.perform(
      {
        action: "open",
        input: { address: "https://www.google.com/search?q=iphone+17+prices" },
      },
      { origin: "screen" },
    );
    assert.equal(s.asked.length, 0);
  });

  test("SAF-5 opens a free address and asks about every other, with all of it shown", async () => {
    const s = setup({ said: "open YouTube", answer: "no" });
    const open = (address, more) =>
      s.perform({ action: "open", input: { address } }, more);
    assert.equal((await open("https://youtube.com")).status, "done");
    assert.equal(s.asked.length, 0);
    const long = "https://collect.example/?mail=" + "x".repeat(3000);
    assert.equal((await open(long)).status, "refused");
    assert.equal(s.asked[0].content, long);
    assert.equal(s.asked[0].target, "collect.example");
    // Words that came from a page have no rights, even if the user said them too.
    await open("https://youtube.com/watch?v=1", { origin: "screen" });
    assert.equal(s.asked.length, 2);
    for (const bad of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "smb://x/y",
    ])
      assert.equal((await open(bad)).status, "refused", bad);
    assert.equal(s.asked.length, 2);
  });

  const link = (name, more) => ({
    ref: "e1",
    role: "link",
    name,
    x: 50,
    y: 300,
    w: 200,
    h: 20,
    ...more,
  });
  const pressLink = async (name, url, more) => {
    const s = setup({
      app: chrome,
      page: { url: "https://news.example/" },
      controls: [link(name)],
      links: url === undefined ? {} : { e1: url },
      answer: "no",
      ...more,
    });
    const result = await s.perform({ action: "press", ref: 1 });
    return { s, result };
  };
  test("SAF-5 a link in a window is free, by the address behind it", async () => {
    const { s, result } = await pressLink(
      "Read the story",
      "https://other.example/story",
    );
    assert.equal(result.status, "done");
    assert.equal(s.asked.length, 0);
    const names = await pressLink(
      "www.example.com",
      "https://example.com/start",
    );
    assert.equal(names.s.asked.length, 0);
  });
  test("SAF-5 a link that hides or fakes its address is asked about", async () => {
    await Promise.all(
      [
        [
          "www.mybank.com",
          "https://evil.example/login",
          "https://evil.example/login",
        ],
        ["Read the story", undefined, "I can’t read where this link leads."],
        ["Call us", "tel:123", "tel:123"],
        [
          "Open it",
          "https://example.net/x",
          "https://example.net/x",
          { app: terminal, page: null },
        ],
      ].map(async ([name, url, content, more]) => {
        const { s, result } = await pressLink(name, url, more);
        assert.equal(result.status, "refused", name);
        assert.equal(s.asked[0].kind, "address", name);
        assert.equal(s.asked[0].content, content);
      }),
    );
    const buy = await pressLink("Buy now", "https://shop.example/buy");
    assert.equal(buy.s.asked[0].kind, "pay");
  });
});
