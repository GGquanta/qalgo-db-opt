import { useEffect, useState } from "react";

const IMAGE = "ghcr.io/ggquanta/qalgo-db-opt:latest";
const COMMANDS = `docker pull ${IMAGE}
docker tag ${IMAGE} qalgo-db-opt:local
docker compose up`;

export function ImagePull() {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const id = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(id);
  }, [copied]);

  function copy() {
    navigator.clipboard
      .writeText(COMMANDS)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  }

  return (
    <section className="panel pull-card" aria-labelledby="pull-h">
      <div className="pull-mark">
        <DockerMark />
        <span>linux/amd64</span>
      </div>
      <div className="pull-body">
        <div className="kicker">公开镜像</div>
        <h2 id="pull-h">把这台库拉到本机</h2>
        <p>latest 跟随 main。镜像里是 PostgreSQL 16，IMDb 已经装好。打上本地标签后再 compose 启动。</p>
        <div className="pull-row">
        <div className="pull-cmd">
          <pre>
            <code>{COMMANDS}</code>
          </pre>
          <button type="button" className={copied ? "key done" : "key"} onClick={copy}>
            {copied ? "已复制" : "复制"}
          </button>
        </div>
        <ol className="pull-flow" aria-label="拉取 latest，标成 qalgo-db-opt:local，compose 启动后驾驶舱在 8080，数据库在 5433">
          <li>
            <span className="pull-step" aria-hidden="true">1</span>
            <span className="pull-step-copy">
              <b>拉取</b>
              <code>:latest</code>
            </span>
          </li>
          <li className="pull-join" aria-hidden="true" />
          <li>
            <span className="pull-step" aria-hidden="true">2</span>
            <span className="pull-step-copy">
              <b>本地标签</b>
              <code>:local</code>
            </span>
          </li>
          <li className="pull-join" aria-hidden="true" />
          <li>
            <span className="pull-step" aria-hidden="true">3</span>
            <span className="pull-step-copy">
              <b>启动之后</b>
              <span className="pull-ports">
                <span><b>8080</b> 驾驶舱</span>
                <span><b>5433</b> 数据库</span>
              </span>
            </span>
          </li>
        </ol>
        </div>
        <p className="pull-note">
          数据库使用 trust 认证，端口只留给本机。
          <a href="https://github.com/GGquanta/qalgo-db-opt/pkgs/container/qalgo-db-opt">在 GHCR 查看</a>
        </p>
      </div>
    </section>
  );
}

function DockerMark() {
  return (
    <svg className="pull-whale" viewBox="0 0 24 24" role="img" aria-label="Docker">
      <path
        fill="currentColor"
        d="M13.983 11.078h2.119a.186.186 0 0 0 .186-.185V9.006a.186.186 0 0 0-.186-.186h-2.119a.185.185 0 0 0-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 0 0 .186-.186V3.574a.186.186 0 0 0-.186-.185h-2.118a.185.185 0 0 0-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 0 0 .186-.186V6.29a.186.186 0 0 0-.186-.185h-2.118a.185.185 0 0 0-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 0 0 .184-.186V6.29a.185.185 0 0 0-.185-.185H8.1a.185.185 0 0 0-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 0 0 .185-.186V6.29a.185.185 0 0 0-.185-.185H5.136a.186.186 0 0 0-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 0 0 .186-.185V9.006a.186.186 0 0 0-.186-.186h-2.118a.185.185 0 0 0-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 0 0 .184-.185V9.006a.185.185 0 0 0-.184-.186h-2.12a.185.185 0 0 0-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 0 0 .185-.185V9.006a.186.186 0 0 0-.186-.186h-2.118a.185.185 0 0 0-.185.186v1.887c0 .102.083.185.185.185m-2.92 0h2.12a.185.185 0 0 0 .184-.185V9.006a.185.185 0 0 0-.184-.186h-2.12a.185.185 0 0 0-.184.185v1.888c0 .102.082.185.184.185M23.763 9.39c-.065-.051-.672-.51-1.954-.51-.338.001-.676.03-1.01.087-.248-1.7-1.653-2.53-1.716-2.566l-.344-.199-.226.327c-.284.438-.49.922-.612 1.43-.23.97-.09 1.882.403 2.661-.595.332-1.55.413-1.744.42H.751a.751.751 0 0 0-.75.748c-.008.786.156 2.073.7 3.296.547 1.233 1.328 2.22 2.32 2.936 1.403 1.009 3.206 1.54 5.242 1.54h.12c1.95 0 3.77-.45 5.4-1.337 1.63-.89 2.98-2.16 4.01-3.78.95-1.5 1.48-3.2 1.57-5.05.39.15.84.22 1.29.22.97 0 1.63-.36 1.95-.73.16-.18.27-.4.32-.63.05-.22.04-.45-.02-.66z"
      />
    </svg>
  );
}
