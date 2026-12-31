#!/bin/bash
# Runs inside the container of check-browser.js. As root it only gives this empty
# network its addresses. Everything else runs as an ordinary user.
set -e
echo "nameserver 127.0.0.1" > /etc/resolv.conf
python3 - 93.184.216.34 192.168.1.1 <<'PY'
import fcntl, socket, struct, sys
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
for n, ip in enumerate(sys.argv[1:]):
    name = ("lo:%d" % n).encode()
    for call, address in ((0x8916, ip), (0x891C, "255.255.255.255")):
        fcntl.ioctl(s, call, struct.pack("16sH2s4s8s", name, socket.AF_INET, b"\0\0", socket.inet_aton(address), b"\0" * 8))
PY
cd /tmp
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj /CN=test 2>/dev/null
chmod 644 key.pem
# No sandbox and no real certificates: both only here, never in the app.
exec setpriv --reuid 1000 --regid 1000 --clear-groups \
  timeout -k 5 300 xvfb-run -a -s "-screen 0 2800x2000x24" \
  /isaac/node_modules/electron/dist/electron --force-device-scale-factor="$SCALE" \
  --no-sandbox --disable-gpu --ozone-platform=x11 --ignore-certificate-errors \
  /isaac/scripts/browser/checks.js
