#include <Carbon/Carbon.h>
#include <libproc.h>
#include <node_api.h>
#include <spawn.h>
#include <sys/sysctl.h>

#include "monocypher.h"
#include "store.h"

// NSWorkspace learns of a change of the app in front too late, and only while a main loop runs. This asks the system directly.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
static inline pid_t isaac_front_pid(void) {
  ProcessSerialNumber n; pid_t p = 0;
  return GetFrontProcess(&n) == noErr && GetProcessPID(&n, &p) == noErr ? p : 0;
}
#pragma clang diagnostic pop
