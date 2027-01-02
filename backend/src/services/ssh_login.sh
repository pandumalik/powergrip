set -e
PATH=$PATH:/usr/sbin:/sbin
user=$1
owner=$2
group=$3
if [ "$group" = powergrip-root-superadmin ]; then
  logger -t powergrip "root shell opened for $user ($owner)" 2>/dev/null || true
  exec su -
fi
shell=$(command -v bash || echo /bin/sh)
if entry=$(getent passwd "$user"); then
  if [ "$(echo "$entry" | cut -d: -f5)" != "$owner" ]; then
    echo "PowerGrip: the account $user already exists on this server and does not belong to you in PowerGrip. Ask the server administrator."
    exit 1
  fi
elif command -v useradd >/dev/null; then
  useradd -m -s "$shell" -c "$owner" "$user"
else
  adduser -D -s "$shell" -g "$owner" "$user"
fi
for level in read-only operator read-write admin root-superadmin; do
  name=powergrip-$level
  if [ "$name" = "$group" ]; then
    if command -v useradd >/dev/null; then
      groupadd -f "$name"
      usermod -aG "$name" "$user"
    else
      getent group "$name" >/dev/null || addgroup "$name"
      addgroup "$user" "$name"
    fi
  elif id -nG "$user" | tr " " "\n" | grep -qx "$name"; then
    if command -v gpasswd >/dev/null; then
      gpasswd -d "$user" "$name" >/dev/null
    else
      delgroup "$user" "$name"
    fi
  fi
done
exec su - "$user"
