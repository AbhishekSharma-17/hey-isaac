// Runs the functions of native/logins for the tests: one order per line on stdin, one answer per line on stdout.
// Everything is in hex, "-" means nothing. Nothing secret comes in as an argument.
// Built twice: plain, and with HOOKS, where a system call can fail or end the program and Argon2id can be made
// cheap. The hooks are only here, so they can't get into the app.
#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#endif
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <Security/SecRandom.h>
#include <sys/random.h>
#else
#include <sys/random.h>
#endif

#include "../../../native/logins/monocypher.h"
#include "../../../native/logins/store.h"

static char line[10 << 20], reply[5 << 20];
static size_t replied;
static int why;

static void say(const void *bytes, size_t size) {
  static const char digits[] = "0123456789abcdef";
  const uint8_t *b = bytes;
  reply[replied++] = ' ';
  if (!size) reply[replied++] = '-';
  for (size_t i = 0; i < size; i++) {
    reply[replied++] = digits[b[i] >> 4];
    reply[replied++] = digits[b[i] & 15];
  }
}

static void say_word(const char *word) {
  reply[replied++] = ' ';
  memcpy(reply + replied, word, strlen(word));
  replied += strlen(word);
}

#ifdef HOOKS
static char calls[4000];
static int count, fail_at, unwiped, known;
static uint32_t blocks;
static const char *how = "";

// Is this the system call that goes wrong?
static int stop(const char *name) {
  if (strlen(calls) + strlen(name) + 2 < sizeof calls) strcat(strcat(calls, name), ",");
  if (++count != fail_at) return 0;
  if (!strcmp(how, "die")) _exit(9);
  errno = !strcmp(how, "again") ? EINTR : ENOSPC;
  return 1;
}

// "end": the file ends in the middle of this piece.
static ssize_t get(int fd, void *to, size_t size) {
  int now = stop("read"), end = !strcmp(how, "end");
  if (end && count > fail_at) return 0;
  if (!now || end) return read(fd, to, now ? size / 2 : size);
  if (!strcmp(how, "more")) return 1;
  return -1;
}

// With "known", a new file key is c0 c1 c2 and so on, and a new salt is a0 a1 a2, so that a test can look for
// the keys that come of them.
static ssize_t random_from(void *to, size_t size) {
  uint8_t *b = to;
  if (stop("random")) return 5;
  if (getentropy(to, size)) return -1;
  for (size_t i = 0; known && i < size; i++)
    if (size == LOGINS_KEY || size == 16) b[i] = (uint8_t)((size == 16 ? 0xa0 : 0xc0) + i);
  return (ssize_t)size;
}

static ssize_t half(int fd, const void *bytes, size_t size) {
  if (!stop("write")) return write(fd, bytes, size);
  if (!strcmp(how, "half")) return write(fd, bytes, size / 2);
  if (!strcmp(how, "halfdie")) _exit(write(fd, bytes, size / 2) > 0 ? 9 : 8);
  return -1;
}

// The part of a piece of memory that was used: a cheap Argon2id leaves nearly all of its 256 MB untouched.
static size_t used_part(size_t size) { return blocks && size == (size_t)256 << 20 ? blocks * 1024 : size; }

static int unmap(void *at, size_t size) {
  const uint8_t *b = at;
  for (size_t i = 0; i < used_part(size); i++)
    if (b[i]) unwiped++;
  return munmap(at, size);
}

static void cheap_argon2(uint8_t *hash, uint32_t size, void *area, crypto_argon2_config config,
                         crypto_argon2_inputs inputs, crypto_argon2_extras extras) {
  if (blocks) config.nb_blocks = blocks;
  crypto_argon2(hash, size, area, config, inputs, extras);
}

#define open(...) (stop("open") ? -1 : open(__VA_ARGS__))
#define openat(...) (stop("openat") ? -1 : openat(__VA_ARGS__))
#define mkdir(...) (stop("mkdir") ? -1 : mkdir(__VA_ARGS__))
#define fstat(...) (stop("fstat") ? -1 : fstat(__VA_ARGS__))
#define fstatat(...) (stop("fstatat") ? -1 : fstatat(__VA_ARGS__))
#define fchmod(...) (stop("fchmod") ? -1 : fchmod(__VA_ARGS__))
#define read(...) get(__VA_ARGS__)
#define write(...) half(__VA_ARGS__)
#define fsync(...) (stop("flush") ? -1 : fsync(__VA_ARGS__))
#define fcntl(...) (stop("flush") ? -1 : fcntl(__VA_ARGS__))
#define close(fd) (close(fd) | (stop("close") ? -1 : 0))
#define flock(...) (stop("flock") ? -1 : flock(__VA_ARGS__))
#define renameat(...) (stop("rename") ? -1 : renameat(__VA_ARGS__))
#define unlinkat(...) (stop("unlink") ? -1 : unlinkat(__VA_ARGS__))
#define mmap(...) (stop("mmap") ? MAP_FAILED : mmap(__VA_ARGS__))
#define munmap(...) unmap(__VA_ARGS__)
#define mlock(at, size) mlock(at, used_part(size))
#define getrandom(to, size, flags) random_from(to, size)
#define SecRandomCopyBytes(from, size, to) (random_from(to, size) == (ssize_t)(size) ? errSecSuccess : -1)
#define geteuid() (geteuid() + (stop("owner") ? 1 : 0))
#define crypto_argon2(...) cheap_argon2(__VA_ARGS__)
#define crypto_wipe(at, size) crypto_wipe(at, used_part(size))
#include "../../../native/logins/store.c"
#undef open
#undef openat
#undef mkdir
#undef fstat
#undef fstatat
#undef fchmod
#undef read
#undef write
#undef fsync
#undef fcntl
#undef close
#undef flock
#undef renameat
#undef unlinkat
#undef mmap
#undef munmap
#undef mlock
#undef getrandom
#undef SecRandomCopyBytes
#undef geteuid
#undef crypto_argon2
#undef crypto_wipe

// In how many places of this program's memory does a piece of 8 bytes of this secret stand? A key can also be left
// over in parts. The secret comes in changed (each byte ^ 5a), so that this doesn't find the question itself. The
// buffers for orders and answers are left out: main wipes them.
static int places(const uint8_t *hidden, size_t size) {
  static char maps[1 << 16];
  uint64_t pieces[8], one;
  size_t used = 0, many = size / 8 > 8 ? 8 : size / 8;
  ssize_t n;
  int found = 0, fd = open("/proc/self/maps", O_RDONLY);
  if (fd < 0) return -1;
  while ((n = read(fd, maps + used, sizeof maps - 1 - used)) > 0) used += (size_t)n;
  close(fd);
  maps[used] = 0;
  memcpy(pieces, hidden, many * 8);
  for (char *at = maps; *at; at = strchr(at, '\n') + 1) {
    unsigned long from, to;
    char rights[5];
    if (sscanf(at, "%lx-%lx %4s", &from, &to, rights) != 3) return -1;
    if (rights[0] != 'r' || rights[1] != 'w') continue;
    for (; from + 8 <= to; from++) {
      if (from == (unsigned long)line) from += sizeof line;
      if (from == (unsigned long)reply) from += sizeof reply;
      if (from + 8 > to) break;
      memcpy(&one, (const void *)from, 8);
      one ^= 0x5a5a5a5a5a5a5a5a;
      for (size_t i = 0; i < many; i++) found += one == pieces[i];
    }
  }
  return found;
}
#endif

typedef struct {
  uint8_t *at; // NULL for "-"
  size_t size;
} part;

// The next word of the line, turned from hex into bytes in its own place, with a zero after it.
static part take_part(char **rest) {
  part p = {0};
  char *word = strsep(rest, " ");
  if (!word || !strcmp(word, "-")) return p;
  p.at = (uint8_t *)word;
  p.size = strlen(word) / 2;
  for (size_t i = 0; i < p.size; i++) {
    char two[3] = {word[2 * i], word[2 * i + 1], 0};
    p.at[i] = (uint8_t)strtoul(two, NULL, 16);
  }
  p.at[p.size] = 0;
  return p;
}

static uint32_t number(part p) { return p.at ? (uint32_t)strtoul((char *)p.at, NULL, 10) : 0; }

static int order(const char *what, part *p) {
  static const uint8_t none[LOGINS_KEY];
  const char *folder = (const char *)p[0].at;
  uint8_t key[LOGINS_KEY] = {0};
  logins_chip chip = {0};
  logins_ways ways = {0};
  int r = -1;
#define IS(name) (!strcmp(what, name))
#define WAYS(i) \
  ways.password = p[i].at, ways.password_size = p[i].size; \
  if (p[(i) + 1].at) memcpy(&chip, p[(i) + 1].at, sizeof chip), ways.chip = &chip

  if (IS("create")) {
    WAYS(1);
    r = logins_create(folder, &ways, p[3].at, p[3].size, key);
    say(key, sizeof key);
  } else if (IS("password")) {
    memset(key, 7, sizeof key);
    r = logins_open_password(folder, p[1].at, p[1].size, key);
    say(key, sizeof key);
  } else if (IS("chip")) {
    memset(key, 7, sizeof key);
    r = logins_open_chip(folder, p[1].at, key);
    say(key, sizeof key);
  } else if (IS("look")) {
    logins_info info;
    r = logins_look(folder, &info);
    say(info.store_id, sizeof info.store_id);
    say_word(info.has_password ? "password" : "-");
    say_word(info.has_chip ? "chip" : "-");
    say(info.chip_public, sizeof info.chip_public);
    say(info.once_public, sizeof info.once_public);
  } else if (IS("read")) {
    logins_body body;
    r = logins_read(folder, p[1].at ? p[1].at : none, &body);
    say(body.version, sizeof body.version);
    say(body.bytes, body.size);
    logins_forget(&body);
    logins_forget(&body);
  } else if (IS("write")) {
    WAYS(4);
    r = logins_write(folder, p[1].at, p[2].at, p[3].at, p[3].size, ways.chip);
  } else if (IS("add")) {
    WAYS(2);
    r = logins_add_ways(folder, p[1].at, &ways);
  } else if (IS("replace")) {
    WAYS(2);
    memcpy(key, p[1].at, sizeof key);
    r = logins_replace_ways(folder, key, &ways);
    say(key, sizeof key);
  } else if (IS("delete")) {
    r = logins_delete(folder);
  } else if (IS("site")) {
    char site[LOGINS_SITE_MAX];
    r = logins_site((const char *)p[0].at, p[0].size, site);
    say(site, strlen(site));
  } else if (IS("fits")) {
    // On the heap at its exact size, so that the address sanitizer sees one byte too far.
    uint8_t *exact = malloc(p[0].size ? p[0].size : 1);
    if (!exact) exit(2);
    if (p[0].size) memcpy(exact, p[0].at, p[0].size);
    r = logins_body_fits(exact, p[0].size) ? 0 : 1;
    free(exact);
  } else if (IS("argon")) { // password, salt, blocks, passes, lanes, key, extra data
    crypto_argon2_config config = {CRYPTO_ARGON2_ID, number(p[2]), number(p[3]), number(p[4])};
    crypto_argon2_inputs inputs = {p[0].at, p[1].at, (uint32_t)p[0].size, (uint32_t)p[1].size};
    crypto_argon2_extras extras = {p[5].at, p[6].at, (uint32_t)p[5].size, (uint32_t)p[6].size};
    void *area = malloc((size_t)config.nb_blocks * 1024);
    if (!area) exit(2);
    crypto_argon2(key, sizeof key, area, config, inputs, extras);
    free(area);
    r = 0;
    say(key, sizeof key);
  } else if (IS("seal")) { // key, nonce, extra data, text
    uint8_t mac[16];
    crypto_aead_lock(p[3].at, mac, p[0].at, p[1].at, p[2].at, p[2].size, p[3].at, p[3].size);
    r = 0;
    say(mac, sizeof mac);
    say(p[3].at, p[3].size);
  } else if (IS("rewrite")) { // folder, file key, two bodies in turn, -, chip, until somebody ends this
    WAYS(4);
    for (int i = 0;; i++) {
      logins_body body;
      if (logins_read(folder, p[1].at, &body)) exit(3);
      if (logins_write(folder, p[1].at, body.version, p[2 + i % 2].at, p[2 + i % 2].size, ways.chip)) exit(4);
      logins_forget(&body);
      if (!i && write(1, "0 going\n", 8) != 8) exit(5);
    }
  } else if (IS("hold")) { // the lock file of a folder, as another Isaac would
    int fd = openat(open(folder, O_RDONLY), "logins.lock", O_RDWR | O_CREAT, 0600);
    r = fd < 0 ? 1 : flock(fd, LOCK_EX);
#ifdef HOOKS
  } else if (IS("cost")) {
    blocks = number(p[0]);
    r = 0;
  } else if (IS("known")) {
    known = 1;
    r = 0;
  } else if (IS("fail")) { // the how manieth system call from here, and how
    static char kept[16];
    snprintf(kept, sizeof kept, "%s", p[1].at ? (char *)p[1].at : "");
    how = kept;
    fail_at = (int)number(p[0]);
    count = unwiped = 0;
    calls[0] = 0;
    r = 0;
  } else if (IS("calls")) { // since the last "fail": the names, and how many bytes were given back unwiped
    char word[20];
    say_word(calls[0] ? calls : "-");
    snprintf(word, sizeof word, "%d", unwiped);
    say_word(word);
    r = 0;
  } else if (IS("keep")) { // forgets to wipe these bytes
    static uint8_t kept[64];
    memcpy(kept, p[0].at, p[0].size);
    r = 0;
  } else if (IS("places")) {
    r = places(p[0].at, p[0].size);
#endif
  } else if (IS("why")) { // errno after the last failed order
    return why;
  }
  if (r == LOGINS_FAILED) why = errno;
  crypto_wipe(key, sizeof key);
  crypto_wipe(&chip, sizeof chip);
  return r;
}

// Orders run on a stack of their own that stays as they left it. Otherwise the next order would write over what
// a function forgot to wipe there, before "places" could find it.
static uint8_t stack[1 << 20] __attribute__((aligned(16384)));
typedef struct {
  const char *what;
  part *parts;
  int result;
} job;

static void *run(void *at) {
  job *j = at;
  j->result = order(j->what, j->parts);
  return NULL;
}

static int order_apart(const char *what, part *p) {
  job j = {what, p, -1};
  pthread_attr_t how;
  pthread_t thread;
  if (!strcmp(what, "places") || !strcmp(what, "calls") || !strcmp(what, "fail")) return order(what, p);
  if (pthread_attr_init(&how) || pthread_attr_setstack(&how, stack, sizeof stack) ||
      pthread_create(&thread, &how, run, &j) || pthread_join(thread, NULL) || pthread_attr_destroy(&how))
    exit(7);
  return j.result;
}

int main(void) {
  size_t used = 0;
  for (;;) {
    ssize_t n = read(0, line + used, sizeof line - 1 - used);
    if (n <= 0) return n < 0;
    used += (size_t)n;
    if (line[used - 1] != '\n') continue;
    line[used - 1] = 0;
    char *rest = line, first[8], *what = strsep(&rest, " ");
    part p[8];
    for (int i = 0; i < 8; i++) p[i] = take_part(&rest);
    replied = sizeof first;
    int r = order_apart(what, p);
    int size = snprintf(first, sizeof first, "%d", r);
    char *from = reply + sizeof first - size;
    memcpy(from, first, (size_t)size);
    reply[replied++] = '\n';
    for (char *end = reply + replied; from < end; from += n)
      if ((n = write(1, from, (size_t)(end - from))) <= 0) return 1;
    crypto_wipe(line, used);
    crypto_wipe(reply, replied);
    used = 0;
  }
}
