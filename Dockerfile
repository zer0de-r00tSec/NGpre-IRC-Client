# syntax=docker/dockerfile:1
ARG BASE=ubuntu:24.04

FROM ${BASE} AS build
# ZoiteChat 2.19.1; patch_core.py stops the build if the source no longer fits
ARG ZOITECHAT_COMMIT=58208b81f2f89271e16e9871439dabf075708c4d
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates git gcc meson ninja-build pkg-config gettext python3-dev python3-cffi \
      libglib2.0-dev libglib2.0-dev-bin libssl-dev libjson-glib-dev libarchive-dev liblua5.4-dev \
  && rm -rf /var/lib/apt/lists/*
RUN git init -q /src && cd /src \
  && git fetch -q --depth 1 https://github.com/ZoiteChat/zoitechat.git "$ZOITECHAT_COMMIT" \
  && git checkout -q FETCH_HEAD
COPY core /ngpre-core
RUN python3 /ngpre-core/patch_core.py /src \
  && meson setup /build /src --prefix=/opt/ngpre --libdir=lib --buildtype=release --strip \
       -Dgtk-frontend=false -Ddbus=disabled -Dlibcanberra=disabled -Dwith-perl=false \
       -Dinstall-appdata=false \
  && ninja -C /build && DESTDIR=/out ninja -C /build install \
  && rm -rf /out/opt/ngpre/share/icons /out/opt/ngpre/share/applications /out/opt/ngpre/include

FROM ${BASE}
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates libglib2.0-0t64 libssl3t64 libjson-glib-1.0-0 libarchive13t64 liblua5.4-0 \
      libpython3.12t64 python3 python3-aiohttp python3-cffi-backend python3-cryptography python3-yaml tzdata \
  && rm -rf /var/lib/apt/lists/* \
  && (userdel -r ubuntu 2>/dev/null || true) && useradd --uid 1000 --create-home ngpre \
  && install -d -o ngpre -g ngpre -m 700 /config /data /keys
COPY --from=build /out/opt/ngpre /opt/ngpre
COPY gateway /opt/ngpre/gateway
# the same interface as in the desktop app, for the web app
COPY app/src /opt/ngpre/app/src
COPY app/build/icon.png /opt/ngpre/app/build/icon.png
COPY web /opt/ngpre/web
ENV PYTHONPATH=/opt/ngpre/gateway PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 LANG=C.UTF-8
USER ngpre
EXPOSE 7697 7698
VOLUME ["/config", "/data", "/keys"]
HEALTHCHECK --interval=30s --timeout=8s --start-period=10s CMD ["python3", "-m", "ngpre_gateway", "health"]
ENTRYPOINT ["python3", "-m", "ngpre_gateway"]
