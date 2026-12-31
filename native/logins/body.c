// What may stand inside the logins file: the JSON of docs/PASSWORDS.md section 3, and the form of a site.
// Its shape is fixed, so this never calls itself and needs no memory of its own.
#include "store.h"

#include <string.h>

#include "monocypher.h"

typedef struct {
  const uint8_t *at, *end;
} reader;

// The length of the UTF-8 letter at `at`, or 0. Refuses long spellings, halves of pairs, and above 10FFFF.
static size_t letter(const uint8_t *at, const uint8_t *end) {
  size_t left = (size_t)(end - at);
  uint8_t a = left ? at[0] : 0xff;
  if (a < 0x80) return 1;
  size_t size = a >= 0xc2 && a <= 0xdf ? 2 : (a & 0xf0) == 0xe0 ? 3 : a >= 0xf0 && a <= 0xf4 ? 4 : 0;
  if (!size || left < size) return 0;
  for (size_t i = 1; i < size; i++)
    if ((at[i] & 0xc0) != 0x80) return 0;
  if ((a == 0xe0 && at[1] < 0xa0) || (a == 0xed && at[1] > 0x9f)) return 0;
  if ((a == 0xf0 && at[1] < 0x90) || (a == 0xf4 && at[1] > 0x8f)) return 0;
  return size;
}

bool logins_utf8_fits(const uint8_t *text, size_t size) {
  const uint8_t *end = text + size;
  while (text < end) {
    size_t step = letter(text, end);
    if (!step) return false;
    text += step;
  }
  return true;
}

// Skips gaps, then takes this one character if it comes next.
static bool next(reader *r, char wanted) {
  while (r->at < r->end && (*r->at == ' ' || *r->at == '\n' || *r->at == '\r' || *r->at == '\t'))
    r->at++;
  if (r->at >= r->end || *r->at != (uint8_t)wanted) return false;
  r->at++;
  return true;
}

static bool hex4(reader *r, uint32_t *value) {
  if (r->end - r->at < 4) return false;
  *value = 0;
  for (int i = 0; i < 4; i++) {
    uint8_t c = *r->at++;
    uint32_t digit = c >= '0' && c <= '9'   ? c - (uint32_t)'0'
                     : c >= 'a' && c <= 'f' ? c - (uint32_t)'a' + 10
                     : c >= 'A' && c <= 'F' ? c - (uint32_t)'A' + 10
                                            : 16;
    if (digit > 15) return false;
    *value = *value << 4 | digit;
  }
  return true;
}

// One escaped letter, after its backslash, as UTF-8 in `out`. Gives its length, or 0.
static size_t escaped(reader *r, uint8_t out[4]) {
  static const char from[] = "\"\\/bfnrt", to[] = "\"\\/\b\f\n\r\t";
  if (r->at >= r->end) return 0;
  uint8_t c = *r->at++;
  if (c != 'u') {
    const char *found = c ? strchr(from, c) : NULL;
    if (!found) return 0;
    out[0] = (uint8_t)to[found - from];
    return 1;
  }
  uint32_t code, low;
  if (!hex4(r, &code) || !code) return 0; // a zero would end the text early in C
  if (code >= 0xd800 && code <= 0xdfff) {
    if (code > 0xdbff || r->end - r->at < 2 || r->at[0] != '\\' || r->at[1] != 'u') return 0;
    r->at += 2;
    if (!hex4(r, &low) || low < 0xdc00 || low > 0xdfff) return 0;
    code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
  }
  size_t size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  static const uint8_t first[] = {0, 0, 0xc0, 0xe0, 0xf0};
  for (size_t i = size; i-- > 1; code >>= 6) out[i] = (uint8_t)(0x80 | (code & 0x3f));
  out[0] = (uint8_t)(first[size] | code);
  return size;
}

// A text. With `out`, what it says is put there with a closing zero, and must fit into `room`.
static bool text(reader *r, char *out, size_t room) {
  uint8_t one[4];
  size_t used = 0, size = 1;
  if (!next(r, '"')) return false;
  while (size && r->at < r->end && *r->at != '"') {
    if (*r->at == '\\') {
      r->at++;
      size = escaped(r, one);
    } else {
      size = *r->at < 0x20 ? 0 : letter(r->at, r->end);
      memcpy(one, r->at, size);
      r->at += size;
    }
    if (out && size >= room - used) size = 0;
    if (out) memcpy(out + used, one, size);
    used += size;
  }
  crypto_wipe(one, sizeof one);
  if (!size || r->at >= r->end) return false;
  if (out) out[used] = 0;
  r->at++;
  return true;
}

// A whole number from `least` up, without sign, fraction or needless zeros, at most 15 digits.
static bool whole(reader *r, uint64_t least, uint64_t most) {
  uint64_t value = 0;
  int digits = 0;
  if (next(r, '0')) return least == 0;
  for (; r->at < r->end && *r->at >= '0' && *r->at <= '9' && digits < 15; digits++)
    value = value * 10 + (uint64_t)(*r->at++ - '0');
  return digits > 0 && value >= least && value <= most;
}

static bool yes_or_no(reader *r) {
  size_t size = next(r, 't') ? 3 : next(r, 'f') ? 4 : 0;
  if (!size || (size_t)(r->end - r->at) < size || memcmp(r->at, size == 3 ? "rue" : "alse", size))
    return false;
  r->at += size;
  return true;
}

// The next name of an object and its colon. Gives its place in `names`, or -1 if unknown or seen before.
static int name(reader *r, const char *const *names, int count, unsigned *seen) {
  char found[16];
  if (!text(r, found, sizeof found) || !next(r, ':')) return -1;
  for (int i = 0; i < count; i++) {
    if (strcmp(found, names[i])) continue;
    if (*seen & 1u << i) return -1;
    *seen |= 1u << i;
    return i;
  }
  return -1;
}

static bool approve(reader *r) {
  char say[16];
  return text(r, say, sizeof say) &&
         (!strcmp(say, "click_or_name") || !strcmp(say, "click") || !strcmp(say, "touch_id"));
}

static bool settings(reader *r) {
  static const char *const names[] = {"approve", "minutes"};
  unsigned seen = 0;
  if (!next(r, '{')) return false;
  do {
    int which = name(r, names, 2, &seen);
    if (which < 0 || !(which ? whole(r, 1, 24 * 60) : approve(r))) return false;
  } while (next(r, ','));
  return next(r, '}') && seen == 3;
}

static bool id(reader *r) {
  char say[33];
  return text(r, say, sizeof say) && strspn(say, "0123456789abcdef") == 32;
}

// Only sites in their saved form, so that comparing two of them is comparing two texts.
static bool sites(reader *r) {
  char say[LOGINS_SITE_MAX], saved[LOGINS_SITE_MAX];
  bool fits = next(r, '[');
  if (fits && !next(r, ']')) {
    do fits = text(r, say, sizeof say) && logins_site(say, strlen(say), saved) == LOGINS_OK && !strcmp(say, saved);
    while (fits && next(r, ','));
    fits = fits && next(r, ']');
  }
  crypto_wipe(say, sizeof say);
  crypto_wipe(saved, sizeof saved);
  return fits;
}

static bool login(reader *r) {
  static const char *const names[] = {"id",    "label",     "username", "password",
                                      "sites", "protected", "savedAt"};
  unsigned seen = 0;
  if (!next(r, '{')) return false;
  do {
    int which = name(r, names, 7, &seen);
    bool fits = which == 0                 ? id(r)
                : which >= 1 && which <= 3 ? text(r, NULL, 0)
                : which == 4               ? sites(r)
                : which == 5               ? yes_or_no(r)
                                           : which == 6 && whole(r, 0, UINT64_MAX);
    if (!fits) return false;
  } while (next(r, ','));
  return next(r, '}') && seen == 127;
}

static bool logins(reader *r) {
  if (!next(r, '[')) return false;
  if (next(r, ']')) return true;
  do
    if (!login(r)) return false;
  while (next(r, ','));
  return next(r, ']');
}

bool logins_body_fits(const uint8_t *json, size_t size) {
  static const char *const names[] = {"settings", "logins"};
  reader r = {json, json + size};
  unsigned seen = 0;
  if (!next(&r, '{')) return false;
  do {
    int which = name(&r, names, 2, &seen);
    if (which < 0 || !(which ? logins(&r) : settings(&r))) return false;
  } while (next(&r, ','));
  if (!next(&r, '}') || seen != 3) return false;
  while (r.at < r.end && *r.at == ' ') r.at++;
  return r.at == r.end;
}

// Browsers read "1", "0x7f.1" and "127.1" as addresses too. Only the plain spelling is taken.
static bool number_host_fits(const char *host) {
  int parts = 0;
  for (;; host++) {
    size_t digits = strspn(host, "0123456789");
    int value = 0;
    if (digits < 1 || digits > 3 || (digits > 1 && *host == '0')) return false;
    for (; digits; digits--) value = value * 10 + (*host++ - '0');
    if (value > 255 || ++parts > 4) return false;
    if (!*host) return parts == 4;
    if (*host != '.') return false;
  }
}

logins_result logins_site(const char *address, size_t size, char site[LOGINS_SITE_MAX]) {
  enum { START = 8, HOST_MAX = 253, LABEL_MAX = 63 };
  const char *end = address + size, *at = address, *last;
  size_t used = START, label = 0;
  memset(site, 0, LOGINS_SITE_MAX);
  // Browsers drop gaps and line ends from an address, so the same text could mean two things.
  for (; at < end; at++)
    if ((uint8_t)*at <= ' ' || *at == 127) goto no;
  if (size <= START) goto no;
  for (at = address; at < address + START; at++)
    site[at - address] = (char)(*at >= 'A' && *at <= 'Z' ? *at + 32 : *at);
  if (memcmp(site, "https://", START)) goto no;
  // Everything up to the first / ? # must be host and port. An @ or \ in it is refused here.
  for (; at < end && !strchr(":/?#", *at); at++) {
    char c = (char)(*at >= 'A' && *at <= 'Z' ? *at + 32 : *at);
    if (used == START + HOST_MAX) goto no;
    if (c == '.' ? !label : !(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') && c != '-' && c != '_')
      goto no;
    label = c == '.' ? 0 : label + 1;
    if (label > LABEL_MAX) goto no;
    site[used++] = c;
  }
  if (!label) goto no; // no host, or a dot at its end
  last = strrchr(site, '.');
  last = last ? last + 1 : site + START;
  if (*last >= '0' && *last <= '9' && !number_host_fits(site + START)) goto no;
  if (at < end && *at == ':') {
    unsigned long port = 0;
    const char *from = ++at;
    for (; at < end && *at >= '0' && *at <= '9' && at - from < 5; at++)
      port = port * 10 + (unsigned long)(*at - '0');
    if (at == from || port < 1 || port > 65535 || (at < end && !strchr("/?#", *at))) goto no;
    if (port != 443) {
      char digits[5];
      int count = 0;
      for (; port; port /= 10) digits[count++] = (char)('0' + port % 10);
      site[used++] = ':';
      while (count) site[used++] = digits[--count];
    }
  }
  return LOGINS_OK;
no:
  crypto_wipe(site, LOGINS_SITE_MAX);
  return LOGINS_BAD_INPUT;
}
