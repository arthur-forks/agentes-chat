# The browser side of the measurement: the Chromium of Playwright's image (already on this machine) with the tools
# of its certificate store, NSS, which Chrome and Chromium use on Linux.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends libnss3-tools && rm -rf /var/lib/apt/lists/*
