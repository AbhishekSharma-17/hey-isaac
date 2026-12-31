// The encrypted file with the user's logins. docs/PASSWORDS.md section 3 describes it to the byte.
// Files: store.c (locking and writing), body.c (what may stand inside), monocypher.c (all cryptography).
// On the Mac also link the Security framework, for random bytes.
//
// `folder` is <data folder>/logins, without a slash at the end. The file in it is always "logins.isaac".
// Nothing here keeps anything between two calls, prints anything, or uses global data.
//
// THE FILE KEY. Opening gives the caller 32 bytes that open everything. The caller
//   - calls mlock on that memory before it hands it to a function here,
//   - keeps it only until the store locks (section 4), and never copies it,
//   - ends with crypto_wipe(key, 32), and only then munlock.
// The caller wipes master passwords, chip keys and bodies that it hands in, in the same way.
//
// THE CHIP (Mac). This file knows nothing about the chip or the store secret. The caller makes the
// 32-byte key for the slot (HKDF, section 3) and must itself keep these rules:
//   - a new store secret, and with it a new logins_chip, for every logins_replace_ways and every
//     logins_write of a store with a chip slot. This takes no finger;
//   - the new secret is added to those in the keychain before the call, and never takes the place of
//     one. The others go only after LOGINS_OK from a call that was given the new logins_chip. After any
//     other answer, or a crash, all stay, because the file may need any of them. Opening tries them all.
#ifndef ISAAC_LOGINS_STORE_H
#define ISAAC_LOGINS_STORE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define LOGINS_KEY 32
#define LOGINS_POINT 65            // a public key: 04, x, y
#define LOGINS_VERSION 24
#define LOGINS_BODY_MAX (256 * 4096)
#define LOGINS_PASSWORD_MAX 1024   // bytes
#define LOGINS_SITE_MAX 268        // "https://", 253 for the host, ":65535" and the closing zero

typedef enum {
  LOGINS_OK = 0,
  LOGINS_NO_FILE,   // there is no store here
  LOGINS_REFUSED,   // not a file this key's Isaac wrote, or changed since. Forget the file key
  LOGINS_WRONG_KEY, // the master password or chip key doesn't open its slot, or the slot was changed. Say
                    // to the user: "wrong password, or the file is damaged"
  LOGINS_NO_SLOT,   // the store has no such way in
  LOGINS_EXISTS,    // there is a store already, or it has this way in already
  LOGINS_CHANGED,   // somebody else wrote since this version was read. Read again, then change again
  LOGINS_BUSY,      // another copy of Isaac has held the lock file for 5 seconds
  LOGINS_FULL,      // the logins need more than 1 MB
  LOGINS_BAD_INPUT, // what the caller handed in doesn't fit the description
  LOGINS_FAILED,    // the system said no, errno says why. The old file is untouched
  LOGINS_UNSURE     // the change is made, but the disk didn't confirm it: a power cut now could undo it.
                    // Read again before the next change, and don't repeat this one blindly
} logins_result;

// The chip slot. `key` is the finished 32-byte key, the rest is public.
typedef struct {
  uint8_t chip_public[LOGINS_POINT];
  uint8_t once_public[LOGINS_POINT];
  uint8_t key[LOGINS_KEY];
} logins_chip;

// One or two ways in. `password` is UTF-8, on the Mac in its composed form (NFC). NULL: not this way.
typedef struct {
  const uint8_t *password;
  size_t password_size;
  const logins_chip *chip;
} logins_ways;

// What anybody can read from the file without a key. Nothing here is proven genuine.
typedef struct {
  uint8_t store_id[16];
  bool has_password;
  bool has_chip;
  uint8_t chip_public[LOGINS_POINT];
  uint8_t once_public[LOGINS_POINT];
} logins_info;

// The logins as JSON, without the filling spaces. `version` names this state of the file.
typedef struct {
  uint8_t *bytes;
  size_t size;
  uint8_t version[LOGINS_VERSION];
} logins_body;

// Which ways in the file has, and the public keys the chip needs. Only the file's form is checked.
logins_result logins_look(const char *folder, logins_info *info);

// Makes a new store, and the folder if it is missing. Never replaces a store. Gives its file key.
logins_result logins_create(const char *folder, const logins_ways *ways, const uint8_t *json,
                            size_t size, uint8_t key[LOGINS_KEY]);

// Opens the store and checks all of it. Gives the file key, or 32 zeros. Takes about a second.
logins_result logins_open_password(const char *folder, const uint8_t *password, size_t size,
                                   uint8_t key[LOGINS_KEY]);

// The same with the finished key for the chip slot.
logins_result logins_open_chip(const char *folder, const uint8_t chip_key[LOGINS_KEY],
                               uint8_t key[LOGINS_KEY]);

// Reads the logins. Always give them back with logins_forget, soon. Two may have the same id, so look
// for one only among those of the page at hand.
logins_result logins_read(const char *folder, const uint8_t key[LOGINS_KEY], logins_body *body);

// Wipes the logins and gives their memory back. Safe to call twice and after an error.
void logins_forget(logins_body *body);

// Writes new logins over the version that was read. A store with a chip slot needs `chip`, which locks
// that slot anew. For any other store it is NULL.
logins_result logins_write(const char *folder, const uint8_t key[LOGINS_KEY],
                           const uint8_t version[LOGINS_VERSION], const uint8_t *json, size_t size,
                           const logins_chip *chip);

// Adds the way or ways in that are missing. The file key stays the same.
logins_result logins_add_ways(const char *folder, const uint8_t key[LOGINS_KEY],
                              const logins_ways *ways);

// For a new master password or a way in less: the store has exactly these ways afterwards, and a new
// file key, which replaces the one in `key` (after LOGINS_OK and LOGINS_UNSURE only).
// It takes any password as the new one. To keep the present one, prove what the user typed with
// logins_open_password first, or a slip of the finger locks them out. Let a new one be typed twice.
logins_result logins_replace_ways(const char *folder, uint8_t key[LOGINS_KEY],
                                  const logins_ways *ways);

// Deletes the file, whatever is in it. On the Mac the keychain entry goes first.
logins_result logins_delete(const char *folder);

// The one function for sites: turns a page's address into the form in which sites are saved, such as
// "https://www.amazon.in" or "https://example.com:8443". Two sites are the same if these texts are.
// Anything but https, a plain host (xn-- form, not Unicode) and a port is LOGINS_BAD_INPUT.
logins_result logins_site(const char *address, size_t size, char site[LOGINS_SITE_MAX]);

// Used by store.c. The first: are these logins as section 3 describes them? The second: is it UTF-8?
bool logins_body_fits(const uint8_t *json, size_t size);
bool logins_utf8_fits(const uint8_t *text, size_t size);

#ifdef __cplusplus
}
#endif
#endif
