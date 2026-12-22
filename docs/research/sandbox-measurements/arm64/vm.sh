#!/bin/sh
# vm.sh <kernel>   The rules under a kernel the runner does not have, in a virtual machine: 6.7 (the floor), 7.1.13 (the
# first line with Landlock's right over Unix sockets), 7.1.13-16k (16 KB pages, arm64 only). An arm64 runner has no
# /dev/kvm, so there the whole machine is emulated: what is refused is the kernel's own answer, times mean nothing.
set -e
here=$(cd "$(dirname "$0")" && pwd); arch=$(uname -m); work=$(mktemp -d)
deb=http://deb.debian.org/debian/pool/main/l; ubu=https://kernel.ubuntu.com/mainline
case "$1-$arch" in
  6.7-aarch64) url=$ubu/v6.7/arm64/linux-image-unsigned-6.7.0-060700-generic_6.7.0-060700.202401072033_arm64.deb; sum=fd2365b439cc0fef62a703b16e9ff9a6ec7ba86914e64c737e35a0d0c4274867 ;;
  6.7-x86_64) url=$ubu/v6.7/amd64/linux-image-unsigned-6.7.0-060700-generic_6.7.0-060700.202401072033_amd64.deb; sum=dc8308152986ea5eb1aaa7d424a8461843062ec2acf2cc8bb6d1ca4e812f45af ;;
  7.1.13-aarch64) url=$deb/linux-signed-arm64/linux-binary-7.1.13+deb13-arm64_7.1.13-1~bpo13+1_arm64.deb; sum=75228c1d5064d0c48cb13be484020f8a7b2d0b9b54af1fc70017dc8f35206ef2 ;;
  7.1.13-16k-aarch64) url=$deb/linux-signed-arm64/linux-binary-7.1.13+deb13-arm64-16k_7.1.13-1~bpo13+1_arm64.deb; sum=1a37db5b762564326238171ef65dbab3277c947cef14507626103bc44295ca5d ;;
  7.1.13-x86_64) url=$deb/linux-signed-amd64/linux-binary-7.1.13+deb13-amd64_7.1.13-1~bpo13+1_amd64.deb; sum=454df41f72dbc25c02c7941055d1c8d2a0deb891b8d962241423e8ca4ab81d1e ;;
  *) echo "no such kernel: $1 on $arch"; exit 1 ;;
esac
curl -fsSL --retry 3 -o "$work/k.deb" "$url"; echo "$sum  $work/k.deb" | sha256sum -c -
dpkg-deb -x "$work/k.deb" "$work/k"; kernel=$(ls "$work"/k/boot/vmlinuz-*)
if [ "$(od -An -tx1 -N2 "$kernel" | tr -d ' ')" = 1f8b ]; then gzip -dc < "$kernel" > "$work/Image"; kernel=$work/Image; fi
# the guest's files: the base the product's image is made from, the scripts, workerd; all of it in the first RAM disk
root=$work/root; mkdir -p "$root"; id=$(docker create oven/bun:1.4.4); docker export "$id" | sudo tar -x -C "$root" --exclude=usr/share/doc --exclude=usr/share/locale; docker rm "$id" >/dev/null
sudo mkdir -p "$root/bench" "$root/arm64" "$root/deps/node_modules/@cloudflare" "$root/proc" "$root/sys" "$root/dev" "$root/tmp" "$root/etc/ssl/certs"
sudo cp -r "$here/../confinement/bin" "$here"/../confinement/*.ts "$here"/../confinement/app.js "$root/bench/"
sudo cp "$here"/*.ts "$here"/*.js "$root/arm64/"; sudo cp -r "$here"/../confinement/deps/node_modules/@cloudflare/workerd-linux-* "$root/deps/node_modules/@cloudflare/"
sudo cp -L /etc/ssl/certs/ca-certificates.crt "$root/etc/ssl/certs/"
sudo tee "$root/init" >/dev/null <<EOF
#!/bin/sh
export PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin HOME=/tmp START_MS=180000 REPS=${REPS:-3} STEP=${STEP:-64} TRIES=${TRIES:-1} FLOOR_ONLY=1
date -s @$(date +%s) >/dev/null; mount -t proc proc /proc; mount -t sysfs sys /sys; mount -t devtmpfs dev /dev; exec </dev/console >/dev/console 2>&1; mount -t tmpfs -o mode=1777,size=1g tmp /tmp
for s in ${SCRIPTS:-a1-rules a2-key a3-memory}; do echo "=== \$s"; setpriv --reuid=1000 --regid=1000 --clear-groups --bounding-set=-all --inh-caps=-all --no-new-privs bun /arm64/\$s.ts 2>&1; echo "[exit \$?]"; done
echo "=== the guest is done"; sync; echo o > /proc/sysrq-trigger; sleep 30
EOF
sudo chmod 755 "$root/init"; (cd "$root" && sudo find . -print0 | sudo cpio --null -o -H newc --quiet) > "$work/initrd"; ls -la "$work/initrd" "$kernel"
args="quiet loglevel=3 panic=-1 lsm=landlock,lockdown,yama,integrity"
if [ -e /dev/kvm ]; then sudo chmod 666 /dev/kvm; accel="-accel kvm -cpu host"; else accel="-accel tcg,thread=multi -cpu neoverse-n1"; fi
echo "accelerator: $accel"
if [ "$arch" = aarch64 ]; then set -- qemu-system-aarch64 -M virt,gic-version=3 $accel; args="$args console=ttyAMA0"; else set -- qemu-system-x86_64 -M q35 $accel; args="$args console=ttyS0"; fi
timeout "${LIMIT:-660}" "$@" -smp 4 -m 6G -kernel "$kernel" -initrd "$work/initrd" -append "$args" -display none -monitor none -serial stdio -no-reboot -nic none < /dev/null | tr -d '\r' > "$work/log" || echo "the machine was stopped after ${LIMIT:-660} s"
cat "$work/log"; grep -q "=== the guest is done" "$work/log"; ! grep -E "^\[exit [^0]" "$work/log"
