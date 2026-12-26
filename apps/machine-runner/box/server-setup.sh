#!/bin/bash
# Turns a new Ubuntu 24.04 server into a computer for one person's bots. Run it once, as root, on a server used for
# nothing else:
#
#   curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/box/server-setup.sh -o setup.sh
#   sudo bash setup.sh
#
# It asks for one thing, near the end: the short code to approve in Context. No Claude, Codex or GitHub login goes on
# the server; those stay in the bot's environment. Running it again changes nothing that is already right.
#
# Reasons: docs/decisions/app-and-console/server-boxes.md.
set -euo pipefail

# The account the runs are started in. It has no password, no ssh key and no way to root.
ACCOUNT=bots

die() { echo "error: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run this as root: sudo bash $0"
. /etc/os-release
[ "$ID:$VERSION_ID" = "ubuntu:24.04" ] || die "this is for Ubuntu 24.04, not $PRETTY_NAME"
[ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ] || die "this system can't limit a box's memory (no cgroup v2)"

# Passwords over ssh are turned off below, so somebody's key has to be here first.
keys=0
while IFS=: read -r _ _ _ _ _ home _; do
  [ ! -s "$home/.ssh/authorized_keys" ] || keys=1
done < /etc/passwd
[ "$keys" = 1 ] || die "add your ssh key first (ssh-copy-id), or you would be locked out"

echo "Installing the system's updates and what boxes need..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -y -q
# passt is for building the boxes' image, which downloads the tools. A box itself has no network.
apt-get install -y -q curl ca-certificates podman uidmap catatonit passt dbus-user-session ufw unattended-upgrades

echo "Making the account the bots' work runs in..."
id "$ACCOUNT" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$ACCOUNT"
for group in sudo admin docker lxd; do
  if id -nG "$ACCOUNT" | grep -qw "$group"; then die "$ACCOUNT is in the group $group, which can become root"; fi
done
grep -q "^$ACCOUNT:" /etc/subuid && grep -q "^$ACCOUNT:" /etc/subgid || die "$ACCOUNT has no accounts of its own to give to boxes"
chmod 0700 "/home/$ACCOUNT"
# Its session is there with nobody signed in: that is where podman puts a box's limits.
loginctl enable-linger "$ACCOUNT"

echo "Closing what is not needed..."
cat > /etc/ssh/sshd_config.d/00-context-machine.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
DenyUsers bots
CONF
sshd -t
systemctl reload ssh
ufw default deny incoming
ufw allow OpenSSH
ufw --force enable

# Security updates every day. A new kernel needs a restart, taken when it is quiet, at 9:30 UTC (4:30 or 5:30 AM
# Eastern). A run it ends is started again by Context.
cat > /etc/apt/apt.conf.d/90-context-machine <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "09:30";
CONF

echo "Installing the runner..."
installer="$(mktemp)"
trap 'rm -f "$installer"' EXIT
curl -fsSL -o "$installer" https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/install.sh
sh "$installer" --service=system --for "$ACCOUNT" --server

echo
echo "Done. The server is now building the boxes' image, which takes about ten minutes; until then it shows as offline."
echo "Follow it with: journalctl -fu context-machine"
