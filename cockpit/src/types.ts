export type Bucket = "faster" | "slower" | "short" | "out";

export interface QueryRow {
  query: string;
  n: number | null;
  default_ms: number;
  routed_ms: number;
  method: string | null;
  speedup: number;
  bucket: Bucket;
}

export interface Saved {
  query: string;
  saved_ms: number;
  speedup: number;
  method: string;
  default_ms: number;
  routed_ms: number;
}

export interface Bin {
  label: string;
  count: number;
}

export interface Workload {
  name: string;
  catalog_size: number;
  measured: number;
  default_ms: number;
  routed_ms: number;
  strict_ms: number;
  speedup: number;
  strict_speedup: number;
  saved_ms: number;
  strict_saved_ms: number;
  median_speedup: number;
  counts: { faster: number; slower: number; short: number; out: number; participating: number };
  bins_all: Bin[];
  bins_participating: Bin[];
  waterfall: Saved[];
  queries: QueryRow[];
}

export interface Hit {
  query: string;
  label: string;
  method: string;
  speedup: number;
  default_ms: number;
  exec_ms: number;
}

export interface Admitted {
  query: string;
  method: string;
  speedup: number | null;
  default_ms: number | null;
  exec_ms: number | null;
}

export interface Pathway {
  id: string;
  title: string;
  status: string;
  text: string;
  rows?: Admitted[];
}

export interface Snapshot {
  host: {
    engine: string;
    shared_buffers: string;
    work_mem: string;
    parallel: string;
    sampler: string;
    reads: number;
    steps: number;
    seed: number;
  };
  rule: string;
  job: Workload;
  ceb: Workload;
  ceb_without_q80: number;
  frozen_six: Hit[];
  frozen_six_median: number;
  frozen_six_note: string;
  pathways: Pathway[];
  correlation: { accepted: boolean; simcim_true: number; dp_true: number; control_dp: number };
  index: {
    status: string;
    solver_s: number;
    empty_ms: number;
    qaia_ms: number;
    greedy_ms: number;
    dp_ms: number;
    gap_s: number;
    same_indexes: boolean;
    indexes: string[];
  };
  sqlite: {
    default_ms: number;
    qaia_ms: number;
    solver_ms: number;
    e2e_ms: number;
    speedup: number;
    order: string;
  };
  literature: {
    id: string;
    year: string;
    title: string;
    authors: string;
    venue: string;
    href: string;
    claim: string;
    scope: string;
  }[];
  datasets: { id: string; title: string; count: string; source: string; body: string }[];
}

export interface LiveRun {
  source: string;
  phases: string[];
  queries: string[];
  rows: {
    benchmark: string;
    query: string;
    method: string;
    exec_ms: number | null;
    speedup: number | null;
    hint_ok: boolean | null;
    participates: boolean;
    error: string;
  }[];
}
