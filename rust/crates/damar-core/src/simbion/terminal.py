"""A private PTY for one nano instance. Never inspect terminal pixels or buffer contents."""
import fcntl
import os
import pty
import select
import struct
import sys
import termios
import time

with open("caption.input", "rb") as source:
    replacement = source.read(801)
if not replacement or len(replacement)>800 or any(b<32 or b==127 for b in replacement):
    raise ValueError("invalid caption")
if sys.argv[3]=="1":
    replacement += b"\r"
pid, master = pty.fork()
if not pid:
    os.environ.update(TERM="xterm", LC_ALL="C.UTF-8")
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", int(sys.argv[1]), 80, 0, 0))
    os.execv("/usr/bin/nano", ["nano", "--ignorercfiles", "--nowrap", f"+{int(sys.argv[2])},1", "captions.srt"])
deadline = time.monotonic() + 5
try:
    while termios.tcgetattr(master)[3] & termios.ICANON:
        if time.monotonic() > deadline:
            raise TimeoutError("editor not ready")
        time.sleep(.005)
    # Ctrl-K replaces only the target line. Ctrl-O, Return, Ctrl-X save and quit.
    for keys in (b"\x0b", replacement, b"\x0f", b"\r", b"\x18"):
        os.write(master, keys)
        time.sleep(.025)
    while time.monotonic() < deadline:
        if select.select([master], [], [], .03)[0]:
            try:
                os.read(master, 8192)  # discard output to prevent TTY backpressure
            except OSError:
                break
        child, status = os.waitpid(pid, os.WNOHANG)
        if child:
            sys.exit(os.waitstatus_to_exitcode(status))
finally:
    os.close(master)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
