// Locks the logins file and writes it safely. docs/PASSWORDS.md section 3 is the description, store.h the
// guide for callers. Every function has one way out, where it wipes what it knew.
#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#endif
#include "store.h"

#include <errno.h>
#include <fcntl.h>
#include <stdio.h> // renameat
#include <string.h>
#include <sys/file.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <Security/SecRandom.h>
#else
#include <sys/random.h>
#endif

#include "monocypher.h"

static const char FILE_NAME[] = "logins.isaac", NEW_NAME[] = "logins.isaac.new", LOCK_NAME[] = "logins.lock";
static const uint8_t MAGIC[8] = {'I', 'S', 'A', 'A', 'C', 'P', 'W', '1'};

enum {
  ID = 16,
  NONCE = 24,
  MAC = 16,
  PAGE = 4096,
  OWNER = 8 + ID,                          // magic and store id
  SLOTS = OWNER + 1,                       // here the slots begin
  SALT = 16,
  PASSWORD_PUBLIC = 1 + SALT,              // a slot's own bytes before its nonce
  CHIP_PUBLIC = 1 + LOGINS_POINT + LOGINS_POINT,
  LOCKED_KEY = NONCE + MAC + LOGINS_KEY,
  PASSWORD_SLOT = PASSWORD_PUBLIC + LOCKED_KEY,
  CHIP_SLOT = CHIP_PUBLIC + LOCKED_KEY,
  HEAD_MAX = SLOTS + PASSWORD_SLOT + CHIP_SLOT,
  FILE_MIN = SLOTS + PASSWORD_SLOT + NONCE + MAC + PAGE,
  FILE_MAX = HEAD_MAX + NONCE + MAC + LOGINS_BODY_MAX,
  ARGON_BLOCKS = 262144,                   // of 1,024 bytes: 256 MB
  ARGON_PASSES = 3
};
_Static_assert(PASSWORD_SLOT == 89 && CHIP_SLOT == 203 && FILE_MIN > HEAD_MAX + NONCE + MAC, "layout");

// The slots exactly as they stand in the file. Nothing in them is secret.
typedef struct {
  bool has_password, has_chip;
  uint8_t password[PASSWORD_SLOT], chip[CHIP_SLOT];
} slots;

// A file that was read and whose form fits.
typedef struct {
  uint8_t *bytes; // FILE_MAX of them
  size_t head;    // the body's nonce starts here
  size_t body;    // the size of the locked logins, without nonce and check value
  slots slots;
} file;

// Whole pages of their own, so that wiping and locking them touches nothing else. Keeping them off the disk
// is tried only: the system allows few programs 256 MB of it. The file key's own page is the caller's (store.h).
static uint8_t *take(size_t size) {
  void *at = mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  if (at == MAP_FAILED) return NULL;
  if (mlock(at, size)) errno = 0;
#ifdef MADV_DONTDUMP
  if (madvise(at, size, MADV_DONTDUMP)) errno = 0; // Linux: not in a crash file either
#endif
  return at;
}

// Also right after an error: errno stays what it was.
static void give_back(uint8_t *at, size_t size) {
  int why = errno;
  if (!at) return;
  crypto_wipe(at, size);
  (void)munmap(at, size); // fails only for wrong numbers, and it is wiped already
  errno = why;
}

static logins_result random_bytes(uint8_t *out, size_t size) {
#ifdef __APPLE__
  if (SecRandomCopyBytes(kSecRandomDefault, size, out) == errSecSuccess) return LOGINS_OK;
#else
  if (getrandom(out, size, 0) == (ssize_t)size) return LOGINS_OK;
#endif
  errno = EIO;
  return LOGINS_FAILED;
}

// ---- Locking ----

static logins_result password_key(const uint8_t *password, size_t size, const uint8_t salt[SALT],
                                  uint8_t key[LOGINS_KEY]) {
  const crypto_argon2_config config = {CRYPTO_ARGON2_ID, ARGON_BLOCKS, ARGON_PASSES, 1};
  const crypto_argon2_inputs inputs = {password, salt, (uint32_t)size, SALT};
  uint8_t *area = take((size_t)ARGON_BLOCKS * 1024);
  if (!area) return LOGINS_FAILED;
  crypto_argon2(key, LOGINS_KEY, area, config, inputs, crypto_argon2_no_extras);
  give_back(area, (size_t)ARGON_BLOCKS * 1024);
  return LOGINS_OK;
}

// A slot's extra data: magic, store id, and the slot's own bytes before its nonce.
static size_t slot_extra(uint8_t extra[OWNER + CHIP_PUBLIC], const uint8_t *owner, const uint8_t *slot,
                         size_t before) {
  memcpy(extra, owner, OWNER);
  memcpy(extra + OWNER, slot, before);
  return OWNER + before;
}

static logins_result lock_slot(uint8_t *slot, size_t before, const uint8_t owner[OWNER],
                               const uint8_t with[LOGINS_KEY], const uint8_t key[LOGINS_KEY]) {
  uint8_t extra[OWNER + CHIP_PUBLIC], *nonce = slot + before;
  size_t size = slot_extra(extra, owner, slot, before);
  if (random_bytes(nonce, NONCE)) return LOGINS_FAILED;
  crypto_aead_lock(nonce + NONCE + MAC, nonce + NONCE, with, nonce, extra, size, key, LOGINS_KEY);
  return LOGINS_OK;
}

static logins_result open_slot(const uint8_t *slot, size_t before, const uint8_t owner[OWNER],
                               const uint8_t with[LOGINS_KEY], uint8_t key[LOGINS_KEY]) {
  uint8_t extra[OWNER + CHIP_PUBLIC];
  const uint8_t *nonce = slot + before;
  size_t size = slot_extra(extra, owner, slot, before);
  return crypto_aead_unlock(key, nonce + NONCE, with, nonce, extra, size, nonce + NONCE + MAC, LOGINS_KEY)
             ? LOGINS_WRONG_KEY
             : LOGINS_OK;
}

static logins_result lock_chip_slot(slots *s, const logins_chip *chip, const uint8_t owner[OWNER],
                                    const uint8_t key[LOGINS_KEY]) {
  s->has_chip = true;
  s->chip[0] = 2;
  memcpy(s->chip + 1, chip->chip_public, LOGINS_POINT);
  memcpy(s->chip + 1 + LOGINS_POINT, chip->once_public, LOGINS_POINT);
  return lock_slot(s->chip, CHIP_PUBLIC, owner, chip->key, key);
}

// Everything before the body's nonce is its extra data. Checks the JSON too, and leaves its filling out.
static logins_result open_body(const file *f, const uint8_t key[LOGINS_KEY], logins_body *body) {
  const uint8_t *nonce = f->bytes + f->head;
  body->bytes = take(LOGINS_BODY_MAX);
  if (!body->bytes) return LOGINS_FAILED;
  if (crypto_aead_unlock(body->bytes, nonce + NONCE, key, nonce, f->bytes, f->head, nonce + NONCE + MAC, f->body) ||
      !logins_body_fits(body->bytes, f->body)) {
    logins_forget(body);
    return LOGINS_REFUSED;
  }
  body->size = f->body;
  while (body->bytes[body->size - 1] == ' ') body->size--; // stops at the closing bracket
  memcpy(body->version, nonce, NONCE);
  return LOGINS_OK;
}

// ---- Reading ----

// With a slash at the end, the system would follow a link.
static bool path_fits(const char *path) { return path && *path && path[strlen(path) - 1] != '/'; }

static logins_result open_folder(const char *path, int *folder) {
  if (!path_fits(path)) return LOGINS_BAD_INPUT;
  *folder = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (*folder >= 0) return LOGINS_OK;
  return errno == ENOENT ? LOGINS_NO_FILE : errno == ELOOP || errno == ENOTDIR ? LOGINS_REFUSED : LOGINS_FAILED;
}

static void shut(int fd) {
  int why = errno;
  if (fd >= 0) (void)close(fd); // only for files that were read, folders and the lock
  errno = why;
}

// Finds the slots. Every length here is fixed, and FILE_MIN is more than the longest head.
static bool find_parts(file *f, size_t size) {
  const uint8_t *b = f->bytes;
  size_t at = SLOTS;
  if (memcmp(b, MAGIC, sizeof MAGIC) || b[OWNER] < 1 || b[OWNER] > 2) return false;
  for (int left = b[OWNER]; left; left--) {
    if (b[at] == 1 && at == SLOTS) {
      f->slots.has_password = true;
      memcpy(f->slots.password, b + at, PASSWORD_SLOT);
      at += PASSWORD_SLOT;
    } else if (b[at] == 2 && !f->slots.has_chip && b[at + 1] == 4 && b[at + 1 + LOGINS_POINT] == 4) {
      f->slots.has_chip = true;
      memcpy(f->slots.chip, b + at, CHIP_SLOT);
      at += CHIP_SLOT;
    } else {
      return false;
    }
  }
  f->head = at;
  f->body = size - at - NONCE - MAC;
  return f->body >= PAGE && f->body <= LOGINS_BODY_MAX && f->body % PAGE == 0;
}

static logins_result fill_from(int fd, file *f) {
  struct stat about;
  size_t got = 0;
  uint8_t more;
  if (fstat(fd, &about)) return LOGINS_FAILED;
  if (!S_ISREG(about.st_mode) || about.st_size < FILE_MIN || about.st_size > FILE_MAX) return LOGINS_REFUSED;
  size_t size = (size_t)about.st_size;
  f->bytes = take(FILE_MAX);
  if (!f->bytes) return LOGINS_FAILED;
  for (;;) {
    // One byte more than there should be: a file that grows meanwhile doesn't fit.
    ssize_t n = got < size ? read(fd, f->bytes + got, size - got) : read(fd, &more, 1);
    if (n < 0 && errno == EINTR) continue;
    if (n < 0) return LOGINS_FAILED;
    if (n == 0) break;
    if (got == size) return LOGINS_REFUSED;
    got += (size_t)n;
  }
  return got == size && find_parts(f, size) ? LOGINS_OK : LOGINS_REFUSED;
}

// Gives the file back with drop_file, also after an error.
static logins_result read_file(int folder, file *f) {
  // O_NONBLOCK: a pipe in the file's place must not hold Isaac up.
  int fd = openat(folder, FILE_NAME, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  if (fd < 0) return errno == ENOENT ? LOGINS_NO_FILE : errno == ELOOP ? LOGINS_REFUSED : LOGINS_FAILED;
  logins_result r = fill_from(fd, f);
  shut(fd);
  return r;
}

static void drop_file(file *f) {
  give_back(f->bytes, FILE_MAX);
  f->bytes = NULL;
}

static logins_result read_folder(const char *path, file *f) {
  int folder = -1;
  logins_result r = open_folder(path, &folder);
  if (!r) r = read_file(folder, f);
  shut(folder);
  return r;
}

// ---- Writing ----

// All the way to the disk, not only to the drive's own memory.
static int flush(int fd) {
#ifdef __APPLE__
  return fcntl(fd, F_FULLFSYNC) == -1 ? -1 : 0;
#else
  return fsync(fd);
#endif
}

// Only one copy of Isaac writes at a time. The lock ends with `lock`, also when the program dies.
static logins_result lock_folder(int folder, int *lock) {
  const struct timespec pause = {0, 50 * 1000 * 1000};
  struct stat about;
  if (fstat(folder, &about)) return LOGINS_FAILED;
  if (about.st_uid != geteuid()) return LOGINS_REFUSED;
  if ((about.st_mode & 07777) != 0700 && fchmod(folder, 0700)) return LOGINS_FAILED;
  // On macOS, one of two programs that make the same file at once is told that it doesn't exist.
  for (int tries = 0; tries < 20; tries++) {
    *lock = openat(folder, LOCK_NAME, O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0600);
    if (*lock >= 0 || errno != ENOENT) break;
  }
  if (*lock < 0) return errno == ELOOP ? LOGINS_REFUSED : LOGINS_FAILED;
  for (int tries = 0; flock(*lock, LOCK_EX | LOCK_NB); tries++) {
    if (errno != EWOULDBLOCK && errno != EINTR) return LOGINS_FAILED;
    if (tries == 100) return LOGINS_BUSY;
    (void)nanosleep(&pause, NULL); // woken early only means trying sooner
  }
  return LOGINS_OK;
}

static logins_result put(int fd, const uint8_t *bytes, size_t size) {
  if (fchmod(fd, 0600)) return LOGINS_FAILED;
  while (size) {
    ssize_t n = write(fd, bytes, size);
    if (n < 0 && errno == EINTR) continue;
    if (n == 0) errno = EIO;
    if (n <= 0) return LOGINS_FAILED;
    bytes += n;
    size -= (size_t)n;
  }
  return flush(fd) ? LOGINS_FAILED : LOGINS_OK;
}

// A new file beside the old one, flushed, renamed over it, then the folder flushed.
static logins_result save(int folder, const uint8_t *bytes, size_t size) {
  if (unlinkat(folder, NEW_NAME, 0) && errno != ENOENT) return LOGINS_FAILED; // left by a power cut
  int fd = openat(folder, NEW_NAME, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) return LOGINS_FAILED;
  logins_result r = put(fd, bytes, size);
  if (r) shut(fd);
  else if (close(fd)) r = LOGINS_FAILED;
  if (!r && renameat(folder, NEW_NAME, folder, FILE_NAME)) r = LOGINS_FAILED;
  if (r) {
    int why = errno;
    (void)unlinkat(folder, NEW_NAME, 0); // the next write tries again
    errno = why;
    return r;
  }
  return flush(folder) ? LOGINS_UNSURE : LOGINS_OK;
}

// Puts the file together, with a new nonce, and saves it. The logins were checked before.
static logins_result lock_and_save(int folder, const uint8_t owner[OWNER], const slots *s,
                                   const uint8_t key[LOGINS_KEY], const uint8_t *json, size_t size) {
  uint8_t *b = take(FILE_MAX);
  size_t at = SLOTS, body = (size + PAGE - 1) / PAGE * PAGE;
  if (!b) return LOGINS_FAILED;
  memcpy(b, owner, OWNER);
  b[OWNER] = (uint8_t)(s->has_password + s->has_chip);
  if (s->has_password) {
    memcpy(b + at, s->password, PASSWORD_SLOT);
    at += PASSWORD_SLOT;
  }
  if (s->has_chip) {
    memcpy(b + at, s->chip, CHIP_SLOT);
    at += CHIP_SLOT;
  }
  uint8_t *nonce = b + at, *text = nonce + NONCE + MAC;
  logins_result r = random_bytes(nonce, NONCE);
  if (!r) {
    memcpy(text, json, size);
    memset(text + size, ' ', body - size);
    crypto_aead_lock(text, nonce + NONCE, key, nonce, b, at, text, body);
    r = save(folder, b, at + NONCE + MAC + body);
  }
  give_back(b, FILE_MAX);
  return r;
}

// ---- What callers use ----

static logins_result password_fits(const uint8_t *password, size_t size) {
  return password && size && size <= LOGINS_PASSWORD_MAX && logins_utf8_fits(password, size) ? LOGINS_OK
                                                                                             : LOGINS_BAD_INPUT;
}

static logins_result ways_fit(const logins_ways *w) {
  if (!w || (!w->password && !w->chip)) return LOGINS_BAD_INPUT;
  if (w->chip && (w->chip->chip_public[0] != 4 || w->chip->once_public[0] != 4)) return LOGINS_BAD_INPUT;
  return w->password ? password_fits(w->password, w->password_size) : LOGINS_OK;
}

static logins_result json_fits(const uint8_t *json, size_t size) {
  if (size > LOGINS_BODY_MAX) return LOGINS_FULL;
  return json && logins_body_fits(json, size) ? LOGINS_OK : LOGINS_BAD_INPUT;
}

// A new salt and the key it gives, before the lock file is taken: this takes a second.
static logins_result new_password_key(const logins_ways *w, uint8_t salt[SALT], uint8_t with[LOGINS_KEY]) {
  if (!w || !w->password) return LOGINS_OK;
  logins_result r = random_bytes(salt, SALT);
  return r ? r : password_key(w->password, w->password_size, salt, with);
}

static logins_result lock_ways(slots *s, const logins_ways *w, const uint8_t salt[SALT],
                               const uint8_t with[LOGINS_KEY], const uint8_t owner[OWNER],
                               const uint8_t key[LOGINS_KEY]) {
  logins_result r = LOGINS_OK;
  if (w->password) {
    s->has_password = true;
    s->password[0] = 1;
    memcpy(s->password + 1, salt, SALT);
    r = lock_slot(s->password, PASSWORD_PUBLIC, owner, with, key);
  }
  if (!r && w->chip) r = lock_chip_slot(s, w->chip, owner, key);
  return r;
}

logins_result logins_look(const char *path, logins_info *info) {
  file f = {0};
  logins_result r = read_folder(path, &f);
  memset(info, 0, sizeof *info);
  if (!r) {
    memcpy(info->store_id, f.bytes + sizeof MAGIC, ID);
    info->has_password = f.slots.has_password;
    info->has_chip = f.slots.has_chip;
    memcpy(info->chip_public, f.slots.chip + 1, LOGINS_POINT);
    memcpy(info->once_public, f.slots.chip + 1 + LOGINS_POINT, LOGINS_POINT);
  }
  drop_file(&f);
  return r;
}

logins_result logins_create(const char *path, const logins_ways *ways, const uint8_t *json, size_t size,
                            uint8_t key[LOGINS_KEY]) {
  uint8_t owner[OWNER], salt[SALT] = {0}, with[LOGINS_KEY] = {0};
  slots s = {0};
  struct stat about;
  int folder = -1, parent = -1, lock = -1;
  crypto_wipe(key, LOGINS_KEY);
  logins_result r = path_fits(path) ? ways_fit(ways) : LOGINS_BAD_INPUT;
  if (!r) r = json_fits(json, size);
  if (r) return r;
  if (mkdir(path, 0700) && errno != EEXIST) return LOGINS_FAILED;
  r = open_folder(path, &folder);
  if (!r) r = new_password_key(ways, salt, with);
  if (!r) r = lock_folder(folder, &lock);
  if (!r && !fstatat(folder, FILE_NAME, &about, AT_SYMLINK_NOFOLLOW)) r = LOGINS_EXISTS;
  else if (!r && errno != ENOENT) r = LOGINS_FAILED;
  memcpy(owner, MAGIC, sizeof MAGIC);
  if (!r) r = random_bytes(owner + sizeof MAGIC, ID);
  if (!r) r = random_bytes(key, LOGINS_KEY);
  if (!r) r = lock_ways(&s, ways, salt, with, owner, key);
  if (!r) r = lock_and_save(folder, owner, &s, key, json, size);
  if (!r) {
    // The folder may be new too.
    parent = openat(folder, "..", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (parent < 0 || flush(parent)) r = LOGINS_UNSURE;
  }
  if (r && r != LOGINS_UNSURE) crypto_wipe(key, LOGINS_KEY);
  crypto_wipe(with, sizeof with);
  shut(parent);
  shut(lock);
  shut(folder);
  return r;
}

// Opens one slot and then the body: a file key from a slot counts only if it opens the rest too.
static logins_result open_with(const file *f, const uint8_t *slot, size_t before, const uint8_t with[LOGINS_KEY],
                               uint8_t key[LOGINS_KEY]) {
  logins_body body = {0};
  logins_result r = open_slot(slot, before, f->bytes, with, key);
  if (!r) r = open_body(f, key, &body);
  logins_forget(&body);
  if (r) crypto_wipe(key, LOGINS_KEY);
  return r;
}

logins_result logins_open_password(const char *path, const uint8_t *password, size_t size,
                                   uint8_t key[LOGINS_KEY]) {
  file f = {0};
  uint8_t with[LOGINS_KEY] = {0};
  crypto_wipe(key, LOGINS_KEY);
  logins_result r = password_fits(password, size);
  if (!r) r = read_folder(path, &f);
  if (!r && !f.slots.has_password) r = LOGINS_NO_SLOT;
  if (!r) r = password_key(password, size, f.slots.password + 1, with);
  if (!r) r = open_with(&f, f.slots.password, PASSWORD_PUBLIC, with, key);
  crypto_wipe(with, sizeof with);
  drop_file(&f);
  return r;
}

logins_result logins_open_chip(const char *path, const uint8_t chip_key[LOGINS_KEY], uint8_t key[LOGINS_KEY]) {
  file f = {0};
  crypto_wipe(key, LOGINS_KEY);
  logins_result r = read_folder(path, &f);
  if (!r && !f.slots.has_chip) r = LOGINS_NO_SLOT;
  if (!r) r = open_with(&f, f.slots.chip, CHIP_PUBLIC, chip_key, key);
  drop_file(&f);
  return r;
}

logins_result logins_read(const char *path, const uint8_t key[LOGINS_KEY], logins_body *body) {
  file f = {0};
  memset(body, 0, sizeof *body);
  logins_result r = read_folder(path, &f);
  if (!r) r = open_body(&f, key, body);
  drop_file(&f);
  return r;
}

void logins_forget(logins_body *body) {
  give_back(body->bytes, LOGINS_BODY_MAX);
  body->bytes = NULL;
  body->size = 0;
}

typedef enum { RELOCK, ADD, REPLACE } change;

// The one way in which a store changes: read and prove the old file under the lock, then write the new one.
// Without `json` the logins stay. Only REPLACE makes a new file key.
static logins_result change_store(const char *path, const uint8_t key[LOGINS_KEY], change what,
                                  const logins_ways *ways, const uint8_t *version, const uint8_t *json,
                                  size_t size, uint8_t new_key[LOGINS_KEY]) {
  uint8_t salt[SALT] = {0}, with[LOGINS_KEY] = {0};
  file f = {0};
  logins_body old = {0};
  int folder = -1, lock = -1;
  logins_result r = open_folder(path, &folder);
  if (!r) r = new_password_key(ways, salt, with);
  if (!r) r = lock_folder(folder, &lock);
  if (!r) r = read_file(folder, &f);
  if (!r) r = open_body(&f, key, &old);
  if (!r && version && memcmp(version, old.version, LOGINS_VERSION)) r = LOGINS_CHANGED;
  if (!r && what == RELOCK && ways && !f.slots.has_chip) r = LOGINS_NO_SLOT;
  // Else an older copy with looser settings would still open with the finger.
  if (!r && what == RELOCK && !ways && f.slots.has_chip) r = LOGINS_BAD_INPUT;
  if (!r && what == ADD && ((ways->password && f.slots.has_password) || (ways->chip && f.slots.has_chip)))
    r = LOGINS_EXISTS;
  if (!r && what == REPLACE) {
    f.slots.has_password = f.slots.has_chip = false;
    r = random_bytes(new_key, LOGINS_KEY);
    key = new_key;
  }
  if (!r && ways) r = lock_ways(&f.slots, ways, salt, with, f.bytes, key);
  if (!r) r = lock_and_save(folder, f.bytes, &f.slots, key, json ? json : old.bytes, json ? size : old.size);
  crypto_wipe(with, sizeof with);
  logins_forget(&old);
  drop_file(&f);
  shut(lock);
  shut(folder);
  return r;
}

logins_result logins_write(const char *path, const uint8_t key[LOGINS_KEY], const uint8_t version[LOGINS_VERSION],
                           const uint8_t *json, size_t size, const logins_chip *chip) {
  const logins_ways ways = {NULL, 0, chip};
  logins_result r = version ? json_fits(json, size) : LOGINS_BAD_INPUT;
  if (!r && chip) r = ways_fit(&ways);
  return r ? r : change_store(path, key, RELOCK, chip ? &ways : NULL, version, json, size, NULL);
}

logins_result logins_add_ways(const char *path, const uint8_t key[LOGINS_KEY], const logins_ways *ways) {
  logins_result r = ways_fit(ways);
  return r ? r : change_store(path, key, ADD, ways, NULL, NULL, 0, NULL);
}

logins_result logins_replace_ways(const char *path, uint8_t key[LOGINS_KEY], const logins_ways *ways) {
  uint8_t new_key[LOGINS_KEY] = {0};
  logins_result r = ways_fit(ways);
  if (!r) r = change_store(path, key, REPLACE, ways, NULL, NULL, 0, new_key);
  if (!r || r == LOGINS_UNSURE) memcpy(key, new_key, LOGINS_KEY);
  crypto_wipe(new_key, sizeof new_key);
  return r;
}

logins_result logins_delete(const char *path) {
  int folder = -1, lock = -1;
  logins_result r = open_folder(path, &folder);
  if (!r) r = lock_folder(folder, &lock);
  // What a power cut left goes first: it holds logins too.
  if (!r && unlinkat(folder, NEW_NAME, 0) && errno != ENOENT) r = LOGINS_FAILED;
  if (!r && unlinkat(folder, FILE_NAME, 0)) r = errno == ENOENT ? LOGINS_NO_FILE : LOGINS_FAILED;
  if (!r && flush(folder)) r = LOGINS_UNSURE;
  shut(lock);
  shut(folder);
  return r;
}
