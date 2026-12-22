#!/usr/bin/env bash
# Installs Playwright with a browser: browser.sh webkit, browser.sh --only-shell chromium. Usually takes half a minute, but the package mirror next
# to GitHub's machines sometimes crawls: then it is stopped early and another one is used.
set -u
npm install --no-save playwright@1 || exit 1
printf '%s\n' 'DPkg::Lock::Timeout "120";' 'Acquire::Retries "3";' 'Acquire::http::Timeout "20";' | sudo tee /etc/apt/apt.conf.d/99patient > /dev/null

for limit in 120 240 420; do
  timeout "$limit" npx playwright install --with-deps "$@" && exit 0
  echo "::notice::Installation dauerte länger als $limit s, neuer Versuch mit anderem Server"
  # what is left of this try still holds the lock
  sudo pkill -x apt-get
  sleep 3
  sudo dpkg --configure -a
  # (what has been downloaded is kept)
  sudo sed -i '/azure\.archive\.ubuntu\.com/d' /etc/apt/apt-mirrors.txt 2> /dev/null
  grep -q . /etc/apt/apt-mirrors.txt 2> /dev/null || echo 'http://archive.ubuntu.com/ubuntu/' | sudo tee /etc/apt/apt-mirrors.txt > /dev/null
  sudo sed -i 's|azure\.archive\.ubuntu\.com|archive.ubuntu.com|g' /etc/apt/sources.list /etc/apt/sources.list.d/* 2> /dev/null
done
exit 1
