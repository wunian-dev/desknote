/**
 * 闹铃声：WebAudio 实时合成「叮叮咚」双音铃（不依赖任何音频文件，离线可用）。
 * 一段铃声循环 10 秒（由调用方控制时长），每 0.8 秒敲一次，两个正弦音高交替，
 * 听起来像手机/闹钟的铃声。浏览器自动播放策略：首次用户交互后 AudioContext 才能 resume。
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let timer: number | undefined;
let active = false;

function ensureCtx(): AudioContext | null {
  try {
    const AC: typeof AudioContext | undefined =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    return ctx;
  } catch {
    return null;
  }
}

/** 敲一下铃：两个音（基音 + 上行五度）叠加，指数衰减，像金属铃铛的泛音 */
function chime(c: AudioContext, base: number, at: number, gain = 0.5) {
  const out = master;
  if (!out) return;
  const notes: Array<[number, number]> = [
    [base, 1],
    [base * 1.5, 0.35],
    [base * 2.0, 0.12],
  ];
  for (const [freq, amp] of notes) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain * amp, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
    osc.connect(g);
    g.connect(out);
    osc.start(at);
    osc.stop(at + 0.6);
  }
}

/** 开始响铃（循环到 stopAlarm 为止） */
export function startAlarm() {
  if (active) return;
  const c = ensureCtx();
  if (!c) return;
  void c.resume().catch(() => {});
  active = true;
  // 先敲一下（上行大二度），之后每 0.8s 交替
  const seq = [880, 1174.66, 880, 987.77]; // A5, D6, A5, B5
  let i = 0;
  const tick = () => {
    if (!active || !ctx) return;
    const t = ctx.currentTime + 0.01;
    chime(ctx, seq[i % seq.length], t);
    i += 1;
  };
  tick();
  timer = window.setInterval(tick, 800);
}

/** 停止响铃 */
export function stopAlarm() {
  active = false;
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

export function isAlarmActive() {
  return active;
}
