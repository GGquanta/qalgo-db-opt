# 用量子启发式退火选择连接顺序

本仓库记录一套关系库查询优化：把多表连接顺序写成 QUBO，用量子启发式退火算法（QAIA）在 CPU 上求解，再以 PostgreSQL 的 Leading 提示写回执行。数据库引擎保持原样。仓库包含 JOB 与 CEB 的冻结执行记录、阅读这些记录的驾驶舱，以及可以在本机重跑的镜像。图查询不在这个仓库里。

中科国光 · AI 研究小组。[项目说明](https://ai-squad.qubitlab.cc/)。

## 问题

多表查询的执行代价很大程度上取决于表的连接顺序。合法顺序的数量随表数成阶乘增长，优化器无法逐个枚举。JOB 与 CEB 都跑在 2013 年的 IMDb 上：数据真实，连接多，分布不均匀，默认优化器容易选错顺序。

本记录考察的是：顺序写成能量函数之后，CPU 上的 QAIA 能否给出可执行、并且在闸门之内快于默认计划的连接顺序。

## 方法

一次求解分五步。

1. 从数据库统计中读取基数和选择率。
2. 按 Liu 等（PVLDB 2026）的分组，把左深连接顺序展开成 QUBO。变量分三段：关系、过滤谓词、各连接步的松弛变量。
3. 用 QAIA 在 CPU 上演化 Ising 自旋。采样器实现了 SimCIM、弹道模拟分叉（bSB）和离散模拟分叉（dSB）。一次求解做 64 次读出，每次 80 步，种子为 0。
4. 从低能量状态解码出连接顺序。
5. 以 Leading 提示写回 PostgreSQL 16。提示不成立、结果签名不一致，或预估不比默认更好时，查询留在默认计划。

进入路由的查询同时满足：默认执行不低于 10 毫秒，提示生效，结果签名一致，顺序不同于贪心，速度至少是默认的 80%。

QAIA 的动力学来自 Zeng 等在最大割上的工作。QUBO 的变量分组来自 QDBO。本仓库把这两部分接到 PostgreSQL 的提示写回和按查询路由上，并保留可核对的执行记录。同一份 QUBO 可以交给量子退火机；这一版的求解和总时间都在 CPU 上完成。

## 结果

实验主机是 PostgreSQL 16.15，`shared_buffers` 128MB，`work_mem` 32MB，并行关闭。总时间比等于全部查询的默认总时间除以路由后总时间。单条速度比的中位数接近 1，因为多数查询停在默认计划；总时间比由进入路由的查询拉开。

| 基准 | 查询数 | 进入路由 | 默认总时间 | 路由后 | 总时间比 | 单条中位数 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| JOB | 113 | 76 | 227.7 s | 160.2 s | 1.42× | 1.00× |
| CEB | 80 | 31 | 484.0 s | 361.7 s | 1.34× | 1.00× |

JOB 少掉的时间是 67.5 s。CEB 去掉 q80 后，总时间比为 1.07×。冻结下来单独回放的六条是 q7、q24、q27、q45、q46、q47，速度比中位数 4.18×；q7 的顺序与贪心相同，记在贪心名下。

上表是冻结记录。绝对毫秒数会随 CPU 变化，本机重跑是另一套读数。QDBO 论文在 CEB 上报告过约 49.36×，那是 D-Wave 采样下的数字，采样次数和时间口径与本记录不同，不并入上表。

## 仓库

| 路径 | 内容 |
| --- | --- |
| `lab/qaiadb` | QUBO、QAIA 采样、PostgreSQL 写回和路由 |
| `lab/reports` | JOB 与 CEB 的冻结执行记录 |
| `cockpit` | 驾驶舱。`npm run build` 发布落地页；`npm run build:docker` 才包含服务页和 SQL 页 |
| `docker-compose.yml` | 数据库、驾驶舱，以及手动实验入口 |

## 复现

公开镜像是 `ghcr.io/ggquanta/qalgo-db-opt`。`latest` 跟随 `main`，只提供 `linux/amd64`。镜像里已经装好 PostgreSQL 16 和 IMDb。

```bash
docker pull ghcr.io/ggquanta/qalgo-db-opt:latest
docker tag ghcr.io/ggquanta/qalgo-db-opt:latest qalgo-db-opt:local
docker compose up
```

驾驶舱在 8080，数据库在 5433。数据库使用 trust 认证，端口只留给本机，不要暴露到公网。

从源码构建：

```bash
docker compose build
docker compose up
```

核对冻结记录，或在本机重跑：

```bash
docker compose run --rm lab analyze
docker compose run --rm lab reproduce --benchmark job --queries q7,q27,q46,q47,q24,q45
docker compose run --rm lab reproduce --full
```

`reproduce --full` 重跑全部 JOB 与 CEB，启动镜像时不会执行。`lab sqlite` 和 `lab index` 是另外两条实验入口。

## 落地页

落地页只发布冻结记录，不连接数据库。

```bash
cd cockpit
npm ci
npm run build
```

静态文件在 `cockpit/dist`。构建需要 Node.js 20.19+ 或 22.12+。

## 参考文献

- Zeng 等. Performance of quantum annealing inspired algorithms. *Communications Physics* 7, 249 (2024). <https://doi.org/10.1038/s42005-024-01705-7>
- Leis 等. How Good Are Query Optimizers, Really? *PVLDB* 9(3), 2015. <https://doi.org/10.14778/2850583.2850594>
- Schönberger、Trummer、Mauerer. Quantum-Inspired Digital Annealing for Join Ordering. *PVLDB* 17(3), 2023. <https://doi.org/10.14778/3632093.3632112>
- Nayak 等. Quantum Join Ordering by Splitting the Search Space of QUBO Problems. *Datenbank-Spektrum*, 2024. <https://doi.org/10.1007/s13222-024-00468-3>
- Liu、Kumar、Spedalieri、Sabek. QDBO: A Real-time Quantum-augmented Database System Optimizer. *PVLDB* 19:3606. <https://github.com/ihanwen99/VLDB26-QDBO>
- Schönberger、Trummer、Mauerer. Hybrid Mixed Integer Linear Programming for Large-Scale Join Order Optimisation. VLDB, 2025. <https://arxiv.org/abs/2510.20308>

## 数据

IMDb 2013 快照只在构建镜像时装入，使用范围限于查询优化器的科研与工程复现。JOB 查询来自 [gregrahn/join-order-benchmark](https://github.com/gregrahn/join-order-benchmark)。CEB 查询来自 [VLDB26-QDBO](https://github.com/ihanwen99/VLDB26-QDBO) 仓库的固定提交。
