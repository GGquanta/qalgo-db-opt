FROM node:22-bookworm AS cockpit
WORKDIR /src
COPY cockpit/package.json cockpit/package-lock.json ./
RUN npm ci
COPY cockpit/ ./
RUN npm run build:docker

FROM postgres:16-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        ca-certificates \
        curl \
        git \
        python3 \
        python3-pip \
        python3-venv \
        postgresql-server-dev-16 \
        postgresql-16-hypopg \
    && git clone --depth 1 --branch REL16_1_6_2 https://github.com/ossc-db/pg_hint_plan.git /tmp/pg_hint_plan \
    && make -C /tmp/pg_hint_plan \
    && make -C /tmp/pg_hint_plan install \
    && rm -rf /tmp/pg_hint_plan /var/lib/apt/lists/*

COPY lab/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/qalgo/venv \
    && /opt/qalgo/venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt

ARG QDBO_SHA=6a7391da313e4052937e3d33c5d53e5269ec9ab8
RUN git clone --filter=blob:none --no-checkout https://github.com/ihanwen99/VLDB26-QDBO.git /opt/qalgo/third_party/VLDB26-QDBO \
    && git -C /opt/qalgo/third_party/VLDB26-QDBO fetch --depth 1 origin "${QDBO_SHA}" \
    && git -C /opt/qalgo/third_party/VLDB26-QDBO checkout FETCH_HEAD \
    && rm -rf /opt/qalgo/third_party/VLDB26-QDBO/.git

ENV PGDATA=/opt/qalgo/pgdata \
    PATH="/opt/qalgo/venv/bin:${PATH}" \
    PYTHONPATH=/opt/qalgo \
    WORKLOAD_ROOT=/opt/qalgo/third_party/VLDB26-QDBO/workloads/join_ordering \
    COCKPIT_ROOT=/opt/qalgo/cockpit \
    COCKPIT_DATA=/opt/qalgo/cockpit/data \
    LIVE_DIR=/var/qalgo/live

COPY docker/load_imdb.sh /opt/qalgo/load_imdb.sh
RUN chmod +x /opt/qalgo/load_imdb.sh && /opt/qalgo/load_imdb.sh

COPY lab /opt/qalgo/lab
COPY --from=cockpit /src/dist /opt/qalgo/cockpit
COPY docker/entrypoint.sh /opt/qalgo/entrypoint.sh
RUN chmod +x /opt/qalgo/entrypoint.sh \
    && mkdir -p /var/qalgo/live \
    && chown -R postgres:postgres /opt/qalgo/pgdata

EXPOSE 5432 8080
ENTRYPOINT ["/opt/qalgo/entrypoint.sh"]
CMD ["postgres"]
