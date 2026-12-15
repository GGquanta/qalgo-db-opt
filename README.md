# qalgo-db-opt

关系库 QAIA 查询优化的冻结记录、驾驶舱和复现镜像。图查询不在这个仓库里。

IMDb 2013 快照只在构建镜像时装入，许可限于查询优化器的科研与工程复现。镜像里的数据库使用 trust 认证，不要把端口暴露到公网。绝对毫秒数会随 CPU 变化；冻结记录和本机重跑是两套读数。

## 镜像

```bash
docker compose build
docker compose up
```

公开镜像在 `ghcr.io/ggquanta/qalgo-db-opt`。`latest` 跟随 `main`，只提供 `linux/amd64`。

```bash
docker pull ghcr.io/ggquanta/qalgo-db-opt:latest
docker tag ghcr.io/ggquanta/qalgo-db-opt:latest qalgo-db-opt:local
docker compose up
```

驾驶舱在 8080，数据库在 5433。

```bash
docker compose run --rm lab analyze
docker compose run --rm lab reproduce --benchmark job --queries q7,q27,q46,q47,q24,q45
docker compose run --rm lab reproduce --full
docker compose run --rm lab sqlite
docker compose run --rm lab index
```

`reproduce --full` 重跑全部 JOB 与 CEB，不在启动时执行。

## Pages

```bash
cd cockpit
npm ci
npm run build
```

发布 `cockpit/dist`。
