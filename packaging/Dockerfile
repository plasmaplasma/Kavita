FROM ubuntu:noble
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y \
    curl libicu-dev libgdiplus libjemalloc2 tzdata util-linux \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /kavita
COPY app/ ./
COPY entrypoint.sh /entrypoint.sh
COPY start.sh /start.sh
RUN mkdir /config && ln -s /config config && chmod +x Kavita kepubify
ENV DOTNET_RUNNING_IN_CONTAINER=true TZ=UTC HOME=/config
EXPOSE 5000
HEALTHCHECK --start-period=60s CMD curl -fsS http://localhost:5000/api/health || exit 1
ENTRYPOINT ["/bin/bash", "/start.sh"]
