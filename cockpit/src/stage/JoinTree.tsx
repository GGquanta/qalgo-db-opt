import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipNext, SkipPrev } from "reicon-react";
import { compact, type CostStep } from "../cout";

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function JoinPlayer({
  names,
  steps,
  operators,
  leading,
  resetKey,
  showCost = true,
  onStep,
}: {
  names: string[];
  steps: CostStep[];
  operators: (string | null)[];
  leading: string | null;
  resetKey: string;
  showCost?: boolean;
  onStep?: (step: number) => void;
}) {
  const last = Math.max(names.length - 1, 0);
  const [step, setStep] = useState(() => (reducedMotion() ? last : 0));
  const [playing, setPlaying] = useState(false);
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;

  useEffect(() => {
    setStep(reducedMotion() ? last : 0);
    setPlaying(false);
  }, [resetKey, last]);

  useEffect(() => {
    onStepRef.current?.(step);
  }, [step]);

  useEffect(() => {
    if (!playing) return undefined;
    const id = window.setInterval(() => {
      setStep((current) => {
        if (current >= last) {
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 700);
    return () => window.clearInterval(id);
  }, [playing, last]);

  if (names.length === 0) {
    return <p className="caption">留在默认计划。记录里没有可回放的连接顺序。</p>;
  }

  const shown = steps[step];
  const prefix = names.slice(0, step + 1).join(" ");

  return (
    <div className="player">
      <div className="player-bar">
        <button type="button" onClick={() => setStep((value) => Math.max(0, value - 1))} aria-label="上一步">
          <SkipPrev size={16} weight="Outline" />
        </button>
        <button
          type="button"
          onClick={() => {
            if (step >= last) setStep(0);
            setPlaying((value) => !value);
          }}
          aria-label={playing ? "暂停" : "播放"}
        >
          <span className="icon-swap">
            <span className={playing ? "off" : "on"}>
              <Play size={16} weight="Outline" />
            </span>
            <span className={playing ? "on" : "off"}>
              <Pause size={16} weight="Outline" />
            </span>
          </span>
        </button>
        <button type="button" onClick={() => setStep((value) => Math.min(last, value + 1))} aria-label="下一步">
          <SkipNext size={16} weight="Outline" />
        </button>
        <span className="caption">
          {step + 1}/{names.length}
        </span>
      </div>
      <ol className="tree">
        {names.map((alias, index) => (
          <li key={`${alias}-${index}`} className={index === step ? "on" : index < step ? "done" : "wait"}>
            <i />
            <b>{alias}</b>
            <span>{operators[index] ?? (index === 0 ? "扫描" : "左深")}</span>
          </li>
        ))}
      </ol>
      {showCost && shown && (
        <div className="player-read">
          <div>
            <span className="kicker">中间基数</span>
            <strong>{compact(shown.intermediate)}</strong>
          </div>
          <div>
            <span className="kicker">累计 C_out</span>
            <strong>{compact(shown.cout)}</strong>
          </div>
        </div>
      )}
      <p className="caption leading">Leading ({prefix})</p>
      {leading && step === last && <pre className="hint-text">{leading}</pre>}
    </div>
  );
}

export function SequencePlayer({ names }: { names: string[] }) {
  return (
    <JoinPlayer
      names={names}
      steps={names.map((alias) => ({ alias, intermediate: 0, cout: 0 }))}
      operators={names.map((_, index) => (index === 0 ? "扫描" : "左深"))}
      leading={names.length ? `/*+\n    Leading (${names.join(" ")})\n*/` : null}
      resetKey={names.join(",")}
      showCost={false}
    />
  );
}
