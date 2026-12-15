# Throwaway: a Linux computer for the scripted-Visit trial. Chrome from Google's repository, as the runner's system
# install takes it, the NSS tools, and Bun at the repo's version.
FROM debian:13
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg unzip openssl libnss3-tools util-linux procps iproute2 git fonts-liberation xz-utils \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
 && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/bun bash -s "bun-v1.4.4" && ln -s /opt/bun/bin/bun /usr/local/bin/bun
RUN useradd -m -u 2001 visitor && useradd -m -u 2002 ag-aaaa1111 && useradd -m -u 2003 ag-bbbb2222 && chmod 700 /home/ag-aaaa1111 /home/ag-bbbb2222
