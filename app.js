// 출근길 영어: 듣기 → 따라 말하기 → 음성으로 채점, 손 안 쓰고 반복
const $ = (id) => document.getElementById(id);
const STORE = "commuteEnglish.v1";

// ---------- 저장 ----------
const defaults = {
  levels: [1], situations: Object.keys(SITUATIONS), minutes: 50,
  rate: 0.85, koFirst: false, showText: true, tries: 2,
  wrong: {},            // 문장 영어 -> 틀린 횟수
  stats: { total: 0, days: {} },
};
let S = load();
function load() {
  try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(STORE) || "{}")); }
  catch { return { ...defaults }; }
}
function save() { localStorage.setItem(STORE, JSON.stringify(S)); }
const today = () => new Date().toLocaleDateString("sv-SE");

// ---------- 설정 화면 ----------
function chips(el, items, isOn, onTap) {
  el.innerHTML = "";
  for (const [value, label] of items) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip" + (isOn(value) ? " on" : ""); b.textContent = label;
    b.onclick = () => { onTap(value); renderSetup(); };
    el.appendChild(b);
  }
}
function toggle(arr, v) { return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]; }

function renderSetup() {
  chips($("levels"), Object.entries(LEVELS).map(([k, v]) => [+k, v]),
    (v) => S.levels.includes(v), (v) => { const n = toggle(S.levels, v); if (n.length) S.levels = n; save(); });
  chips($("situations"), Object.entries(SITUATIONS),
    (v) => S.situations.includes(v), (v) => { const n = toggle(S.situations, v); if (n.length) S.situations = n; save(); });
  chips($("durations"), [[10, "10분"], [20, "20분"], [40, "40분"], [50, "50분"], [60, "60분"]],
    (v) => S.minutes === v, (v) => { S.minutes = v; save(); });
  $("rate").value = S.rate; $("rateLabel").textContent = S.rate.toFixed(2) + "배";
  $("koFirst").checked = S.koFirst; $("showText").checked = S.showText; $("tries").value = S.tries;
  const pool = buildPool().length;
  const t = S.stats.days[today()] || 0;
  $("stats").textContent = `선택한 문장 ${pool}개 · 오늘 ${t}문장 · 지금까지 ${S.stats.total}문장 연습`;
}
$("rate").oninput = (e) => { S.rate = +e.target.value; save(); renderSetup(); };
$("koFirst").onchange = (e) => { S.koFirst = e.target.checked; save(); };
$("showText").onchange = (e) => { S.showText = e.target.checked; save(); };
$("tries").onchange = (e) => { S.tries = +e.target.value; save(); };

// ---------- 음성 ----------
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let voices = [];
function loadVoices() { voices = speechSynthesis.getVoices(); }
if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
function pickVoice(lang) {
  const exact = voices.filter((v) => v.lang.replace("_", "-") === lang);
  return exact.find((v) => /google/i.test(v.name)) || exact[0] ||
    voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
}

let testing = false; // 마이크 테스트 중에는 연습이 멈춰 있어도 말하고 듣기
async function speak(text, lang = "en-US", rate = S.rate) {
  await waitIfPaused();
  return new Promise((resolve) => {
    if (stopped && !testing) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang; u.rate = lang.startsWith("ko") ? Math.max(rate, 0.95) : rate;
    const v = pickVoice(lang); if (v) u.voice = v;
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(guard); resolve(); } };
    const guard = setTimeout(finish, 1500 + text.length * 150); // 안드로이드에서 onend가 안 오는 경우 대비
    u.onend = finish; u.onerror = finish;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

let activeRec = null;
function listen(seconds = 7) {
  return new Promise((resolve) => {
    if (!Recognition || (stopped && !testing)) return resolve([]);
    const rec = new Recognition();
    activeRec = rec;
    rec.lang = "en-US"; rec.interimResults = false; rec.maxAlternatives = 5; rec.continuous = false;
    let results = []; let error = null;
    const timer = setTimeout(() => rec.abort(), seconds * 1000);
    rec.onresult = (e) => {
      const r = e.results[0];
      for (let i = 0; i < r.length; i++) results.push(r[i].transcript);
    };
    rec.onerror = (e) => { error = e.error; };
    rec.onend = () => {
      clearTimeout(timer); activeRec = null;
      if (error === "not-allowed" || error === "service-not-allowed") results.denied = true;
      resolve(results);
    };
    try { rec.start(); } catch { clearTimeout(timer); resolve([]); }
  });
}

// ---------- 채점 ----------
const NUM = ["zero","one","two","three","four","five","six","seven","eight","nine","ten",
  "eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen","twenty"];
const CONTRACT = { "i'm":"i am", "it's":"it is", "that's":"that is", "there's":"there is", "what's":"what is",
  "let's":"let us", "i'll":"i will", "i'd":"i would", "i've":"i have", "you're":"you are", "we're":"we are",
  "don't":"do not", "didn't":"did not", "can't":"cannot", "can not":"cannot", "isn't":"is not",
  "doesn't":"does not", "won't":"will not", "he's":"he is", "she's":"she is", "they're":"they are", "o'clock":"oclock" };
function words(text) {
  let t = text.toLowerCase().replace(/[’`]/g, "'");
  for (const [a, b] of Object.entries(CONTRACT)) t = t.split(a).join(b);
  t = t.replace(/[^a-z0-9' ]/g, " ").replace(/'/g, "");
  return t.split(/\s+/).filter(Boolean).map((w) => (/^\d+$/.test(w) && NUM[+w]) ? NUM[+w] : w);
}
function lcs(a, b) {
  const dp = Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length];
}
function score(target, said) {
  const t = words(target), s = words(said);
  if (!t.length || !s.length) return 0;
  return lcs(t, s) / Math.max(t.length, s.length);
}
function bestOf(target, alts) {
  let best = { text: "", score: 0 };
  for (const a of alts) { const sc = score(target, a); if (sc > best.score) best = { text: a, score: sc }; }
  if (!best.text && alts.length) best.text = alts[0];
  return best;
}

// ---------- 문장 고르기 ----------
function buildPool() {
  return SENTENCES.filter(([lv, sit]) => S.levels.includes(lv) && S.situations.includes(sit));
}
let deck = [];
function nextSentence(last) {
  if (!deck.length) {
    const pool = buildPool();
    deck = [];
    for (const s of pool) {
      deck.push(s);
      const w = Math.min(S.wrong[s[2]] || 0, 3); // 자주 틀린 문장은 더 자주
      for (let i = 0; i < w; i++) deck.push(s);
    }
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  }
  let s = deck.pop();
  if (last && s === last && deck.length) { deck.unshift(s); s = deck.pop(); }
  return s;
}

// ---------- 연습 흐름 ----------
let stopped = true, paused = false, skip = false, startAt = 0, pausedMs = 0, pauseStart = 0, count = 0;
let wakeLock = null, tick = null;

async function keepAwake() {
  try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch {}
}
document.addEventListener("visibilitychange", () => { if (!stopped && document.visibilityState === "visible") keepAwake(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitIfPaused() { while (paused && !stopped) await sleep(300); }
const elapsed = () => Date.now() - startAt - pausedMs - (paused ? Date.now() - pauseStart : 0);

function show(status, en = null, ko = null) {
  $("status").textContent = status;
  if (en !== null) $("en").textContent = S.showText ? en : "";
  if (ko !== null) $("ko").textContent = S.showText ? ko : "";
}
function showResult(heard, sc) {
  $("heard").textContent = heard ? `들린 말: "${heard}"` : "";
  const el = $("score");
  if (sc === null) { el.textContent = ""; el.className = "score"; return; }
  const p = Math.round(sc * 100);
  el.textContent = p + "점"; el.className = "score " + (sc >= 0.8 ? "good" : sc >= 0.5 ? "mid" : "bad");
}

async function practiceOne(item) {
  const [, , en, ko] = item;
  showResult("", null);
  if (S.koFirst) {
    show("한국어 뜻", "", ko); await speak(ko, "ko-KR");
    await sleep(300);
  } else {
    show("잘 들어 보세요", en, ko); await speak(en); await sleep(200); await speak(ko, "ko-KR");
  }
  for (let attempt = 1; attempt <= S.tries; attempt++) {
    if (stopped || skip) return;
    await waitIfPaused();
    if (S.koFirst && attempt > 1) { show("다시 들어 보세요", en, ko); await speak(en); }
    show(attempt === 1 ? "따라 말해 보세요" : "한 번 더 말해 보세요");
    const alts = await listen();
    if (stopped || skip) return;
    if (paused) { await waitIfPaused(); attempt--; continue; }
    if (alts.denied) { await speak("마이크 권한이 필요해요.", "ko-KR"); stop(); return; }
    const best = bestOf(en, alts);
    showResult(best.text, alts.length ? best.score : null);
    if (!alts.length) {
      show("소리가 안 들렸어요"); await speak("소리가 안 들렸어요.", "ko-KR");
      continue;
    }
    if (best.score >= 0.8) {
      show("좋아요!", en, ko); await speak(best.score >= 0.95 ? "Perfect!" : "Good!");
      if (S.wrong[en]) { S.wrong[en] = Math.max(0, S.wrong[en] - 1); save(); }
      return;
    }
    show(best.score >= 0.5 ? "거의 맞았어요" : "다시 해 볼까요", en, ko);
    await speak(best.score >= 0.5 ? "거의 맞았어요." : "다시 들어 보세요.", "ko-KR");
    if (attempt < S.tries) { await speak(en, "en-US", Math.max(0.6, S.rate - 0.1)); }
  }
  // 시도 횟수를 다 쓰면 기록하고 정답 한 번 더 들려주기
  S.wrong[en] = (S.wrong[en] || 0) + 1; save();
  show("정답을 한 번 더 들어요", en, ko);
  await speak(en);
}

async function run() {
  let last = null;
  await speak(`${S.minutes}분 연습을 시작할게요.`, "ko-KR");
  while (!stopped) {
    await waitIfPaused();
    if (stopped) break;
    if (elapsed() >= S.minutes * 60000) {
      show("오늘 연습 끝!"); await speak(`오늘 ${count}문장을 연습했어요. 수고했어요!`, "ko-KR");
      stop(); break;
    }
    skip = false;
    const item = nextSentence(last); last = item;
    await practiceOne(item);
    if (stopped) break;
    if (!skip) {
      count++; S.stats.total++; S.stats.days[today()] = (S.stats.days[today()] || 0) + 1; save();
      $("count").textContent = count + "문장";
    }
    await sleep(600);
  }
}

function start() {
  if (!buildPool().length) return;
  stopped = false; paused = false; count = 0; pausedMs = 0; startAt = Date.now(); deck = [];
  $("setup").hidden = true; $("practice").hidden = false;
  $("count").textContent = "0문장"; $("pauseBtn").textContent = "일시정지";
  show("준비 중", "", ""); showResult("", null);
  keepAwake();
  tick = setInterval(() => {
    const s = Math.floor(elapsed() / 1000);
    $("timer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")} / ${S.minutes}분`;
  }, 500);
  run();
}
function stop() {
  stopped = true; paused = false;
  speechSynthesis.cancel(); if (activeRec) activeRec.abort();
  clearInterval(tick);
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  $("practice").hidden = true; $("setup").hidden = false; renderSetup();
}

$("startBtn").onclick = start;
$("stopBtn").onclick = stop;
$("skipBtn").onclick = () => { skip = true; speechSynthesis.cancel(); if (activeRec) activeRec.abort(); };
$("pauseBtn").onclick = () => {
  paused = !paused;
  if (paused) { pauseStart = Date.now(); speechSynthesis.cancel(); if (activeRec) activeRec.abort(); $("pauseBtn").textContent = "계속하기"; show("일시정지"); }
  else { pausedMs += Date.now() - pauseStart; $("pauseBtn").textContent = "일시정지"; }
};

$("micTest").onclick = async () => {
  $("micResult").textContent = "\"Hello, nice to meet you\" 라고 말해 보세요...";
  testing = true;
  await speak("Hello, nice to meet you.");
  const alts = await listen(6);
  testing = false;
  if (alts.denied) { $("micResult").textContent = "마이크 권한이 막혀 있어요. 주소창 왼쪽 자물쇠에서 마이크를 허용해 주세요."; return; }
  if (!alts.length) { $("micResult").textContent = "소리가 안 들렸어요. 다시 해 보세요."; return; }
  const b = bestOf("Hello, nice to meet you.", alts);
  $("micResult").textContent = `들린 말: "${b.text}" (${Math.round(b.score * 100)}점)`;
};

// ---------- 지원 여부 ----------
if (!Recognition || !("speechSynthesis" in window)) {
  $("support").hidden = false;
  $("support").textContent = "이 브라우저는 음성 인식을 지원하지 않아요. 안드로이드 크롬에서 열어 주세요.";
}
renderSetup();
