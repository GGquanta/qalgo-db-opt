# SQLite + QAIA 连接顺序实验

SQLite 使用常规优化：`ANALYZE`、主键、连接列二级索引、自动索引与布隆过滤。数据做成热键多对多，并把高选择率谓词 `t1.status = 1` 与冷键绑定。默认规划器被小表 `t5` 与平均值扇出带向 `t5→t2→t1`，在热键上探测 `idx_t1_k`。外部用真实前缀探测工作量写 QUBO，SimCIM（QAIA）解码后经 `CROSS JOIN` 写回，比较 SQL 执行时间。动态规划作金标准。求解器时间与端到端另报。

不主张量子优势。

## 场景

- `t0` 维表；`t1`/`t2` 在 `k` 上多对多（半数行落在热键 0）；`t3`–`t5` 沿 `t2.id` 的 Zipf 外键链（偏向热键行）
- `t1.status = 1` 共 800 行，只打在冷键上；`ANALYZE` 见 `status` 两值，估计约 50%
- 行数：3000 / 40000 / 40000 / 8000 / 2000 / 400
- 无 `id + 0`，不关闭 `automatic_index`

## 运行

```bash
cd experiments/sqlite-qaia-join-order
python3 -m src.run --outdir results
```

依赖：`numpy`。可选 `torch`、`dwave-neal`。

## 对照

| 方法 | 顺序来源 | 写入 |
|------|----------|------|
| `from_order` | FROM 按 `t0`–`t5` | `CROSS JOIN` |
| `sqlite_default` | 引擎默认（含 ANALYZE） | 普通 `JOIN` |
| `qaia_simcim` | SimCIM，贪心投影 | `CROSS JOIN` |
| `neal` | 模拟退火 | `CROSS JOIN` |
| `dp_exact` | 真实工作量穷举 720 个 left-deep | `CROSS JOIN` |

输出：`results/metrics.csv`、`results/explain_*.txt`、`results/summary.json`。跑次记录见 [`实验结果与数据分析.md`](实验结果与数据分析.md)；方法、两轮对照与效度分析见 [`SQLite多表连接顺序-QAIA实验分析.md`](SQLite多表连接顺序-QAIA实验分析.md)。

## 指标口径

- `exec_ms`：查询执行中位数（3 次）
- `solver_ms`：给出顺序的墙钟时间
- `e2e_ms`：求解 + 执行
- `speedup_vs_sqlite`：相对 `sqlite_default` 的执行时间倍数
- `cost_model`：各步探测工作量之和（不是独立假设下的输出行数）
- `projected`：QUBO 原解不是排列、已作 \(O(n^2)\) 贪心投影（不对 \(n!\) 穷举）
