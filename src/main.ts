// 画面の操作：ステージを選ぶ、部材を置く・選んで直す、地震で試験する、結果を見る。
//
// このファイルの並び（「// ---------- 」で区切ってある）
//   状態 → ステージの切り替え → ステージ一覧 → パネル → 予想 → 地震の試験（結果カード）
//   → スロー再生 → ふりかえり・ランキング → 遊び方 → 入力（キー・指・マウス）→ 描画ループ
// ほかのファイル
//   physics/ 物理の計算（授業の前提なので、数値を変えるときはテストと指導案も確かめる）
//   game/    ステージ・採点・予想・記録の保存など、画面を持たない決まりごと（テストあり）
//   render.ts キャンバスに描く / ui/ 窓や結果カードなどの画面の部品

import { addMember, designCost, designHeight, emptyDesign, frameDesign, ISOLATION_COST_PER_BASE, removeMember, setMemberMaterial, type Design } from './physics/design';
import { MATERIALS, MATERIAL_IDS, type MaterialId } from './physics/materials';
import { groundOffset, makeQuake, QUAKE_LEVELS, QUAKE_TYPES, TEST_DURATION, type QuakeLevel, type QuakeType } from './physics/quake';
import { brokenCount, createWorld, SETTLE_TIME, step, type World } from './physics/world';
import { distanceToSegment } from './physics/geometry';
import { canStartTest, clearConditions, evaluate, safetyNote } from './game/evaluate';
import { breakAdvice, breakFloor, judgePrediction, describeMember, type Prediction } from './game/predict';
import { compareTries } from './game/compare';
import { applyFrame, captureFrame, frameIndexAt, type Frame } from './game/replay';
import { loadDesign, loadLastStage, loadLastTry, loadProgress, logAttempt, recordResult, saveDesign, saveLastStage, saveLastTry, clearAllRecords } from './game/progress';
import { CHAPTER_NAMES, nextStage, stageById, stageFullTitle, stageLabel, STAGES, starStages, type Stage } from './game/stages';
import { TUTORIAL_ID, tutorialStep, type TutorialStep } from './game/tutorial';
import { $, askConfirm, closeOnBackdrop, escapeHtml, starsHtml } from './ui/dom';
import { setupClassPanel, type LastResult } from './ui/classPanel';
import { setupReflectionSheet } from './ui/reflectionSheet';
import { setupAboutDialog } from './ui/aboutDialog';
import { setupTitleScreen, titleSummary } from './ui/titleScreen';
import { confetti, placeResultBox, resultTitle, resultWord } from './ui/resultCard';
import { type BuildGuide, drawAimRing, drawDesign, drawDust, drawErased, drawImpact, drawLoupe, drawRumble, drawWorld, firstBreakScreen, makeViewport, MAX_MEMBER_LENGTH, toScreen, toWorld, VIEW, viewHeightFor, type Viewport } from './render';
import { loadSoundOn, saveSoundOn, setSoundOn, sound } from './ui/sound';

const FREE_ID = 'free';

const canvas = $<HTMLCanvasElement>('canvas');
const ctx = canvas.getContext('2d')!;
const hint = $<HTMLParagraphElement>('hint');
const resultBox = $<HTMLDivElement>('result');
const startBtn = $<HTMLButtonElement>('start');
const resetBtn = $<HTMLButtonElement>('reset');
const levelSelect = $<HTMLSelectElement>('quake-level');
const typeSelect = $<HTMLSelectElement>('quake-type');
const slowCheck = $<HTMLInputElement>('slow');
const fastBtn = $<HTMLButtonElement>('fast');
const soundCheck = $<HTMLInputElement>('sound');
const menu = $<HTMLDivElement>('menu');
const materialBox = $<HTMLDivElement>('materials');
const predictBox = $<HTMLDivElement>('predict-box');
const predictGo = $<HTMLButtonElement>('predict-go');
const replayBar = $<HTMLDivElement>('replay-bar');
const replaySeek = $<HTMLInputElement>('replay-seek');
const replayPlay = $<HTMLButtonElement>('replay-play');
const replaySpeed = $<HTMLSelectElement>('replay-speed');

/** null のときは「自由に作る」モード */
let stage: Stage | null = null;
let design: Design = emptyDesign();
let material: MaterialId = 'wood';
let tool: 'place' | 'load' = 'place';
/** build：組み立て / predict：予想 / test：試験中 / result：結果 / replay：再生 */
type Phase = 'build' | 'predict' | 'test' | 'result' | 'replay';
let phase: Phase = 'build';
let world: World | null = null;
let prediction: Prediction | null = null;
let frames: Frame[] = [];
let replayTime = 0;
let replayPlaying = false;
/** いちばん最近の試験結果（クラスに送る用） */
let lastResult: LastResult | null = null;
let viewport: Viewport = makeViewport(1, 1);
/** 画面に映す高さ（m）。ステージに合わせて拡大する */
let viewMaxY: number = VIEW.maxY;
/** 「1つ戻す」用の、変更前の設計図 */
let undoStack: string[] = [];
const UNDO_LIMIT = 50;
let cssWidth = 1;
let cssHeight = 1;

// ---------- 手応えの演出の状態 ----------
/** 試験を2倍の速さで見る（結果は同じ。待ち時間を半分にする） */
let fast = false;
/** この時刻（performance.now）までは計算を止める（こわれた瞬間の「ため」） */
let freezeUntil = 0;
/** こわれた瞬間の印 */
let breakFx: { at: number; label: string; color: string } | null = null;
/** 倒れた瞬間（揺れと土ぼこり） */
let collapseFx: number | null = null;
/** 置いたばかりの部材（白く光らせる） */
let placedFx: { indices: number[]; at: number } | null = null;
/** 消したばかりの部材（薄れて消える） */
let erasedFx: { segments: { a: { x: number; y: number }; b: { x: number; y: number }; color: string }[]; at: number } | null = null;
// ---------- 詰まったときの手助け ----------
/** ステージごとの、続けて倒れた回数（この画面を開いている間だけ数える） */
const failStreak = new Map<string, number>();
/** 続けてこの回数倒れたら、見直す階を帯で示す */
const HELP_AFTER_FAILS = 3;
/** 組み立て中に出す手助け（見直す階の帯・お手本の線）。次の試験を始めたら消す */
let guide: BuildGuide = {};
/**
 * 倒れたあとに用意しておく手助け。自動では出さず、生徒が「ヒント」を押したときだけ出す
 * （自分で考える前に答えの手がかりが出てしまわないように）
 */
let pendingHelp: { advice: string | null; guide: BuildGuide } = { advice: null, guide: {} };
/** はじめて開いた人（れんしゅうから始める） */
let firstVisit = false;
const isTutorial = () => stage?.id === TUTORIAL_ID;

/** こわれた瞬間に止める時間（ミリ秒） */
const BREAK_FREEZE_MS = 300;
const BREAK_FX_MS = 1000;
const COLLAPSE_FX_MS = 900;
const PLACED_FX_MS = 220;
const ERASED_FX_MS = 200;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

let dragStart: { x: number; y: number } | null = null;
let dragEnd: { x: number; y: number } | null = null;
let hoverMember: number | null = null;
/** タップで選んだ部材（材料を変える・消す）。設計図の形が変わったら選びなおし */
let selectedMember: number | null = null;

/** 画面をおおう窓（ステージ一覧・遊び方・確認など）が開いているか */
const isDialogOpen = () => document.querySelector('.menu:not([hidden])') !== null;
const designId = () => stage?.id ?? FREE_ID;
const goalHeight = () => stage?.goalHeight ?? 0;
const allowedMaterials = () => stage?.materials ?? MATERIAL_IDS;

// ---------- ステージの切り替え ----------

/** fresh なら作りかけを使わず、ステージの最初の形から（タイトルの「はじめから」） */
function openStage(s: Stage | null, fresh = false): void {
  resetTest();
  selectMember(null);
  stage = s;
  design = (fresh ? null : loadDesign(designId())) ?? (s ? s.initial() : frameDesign({ floors: 3 }));
  if (fresh) saveDesign(designId(), design);
  undoStack = [];
  fitView();
  if (!allowedMaterials().includes(material)) material = allowedMaterials()[0];
  saveLastStage(designId());
  menu.hidden = true;

  $('stage-no').textContent = s ? stageLabel(s) : '実験';
  const loadBtn = $<HTMLButtonElement>('tool-load');
  loadBtn.hidden = !s?.load;
  // 「部材を置く」は、機械を置くステージで道具を切りかえるときだけ出す
  $('tool-place').hidden = !s?.load;
  if (s?.load) loadBtn.textContent = `${s.load.name}を置く`;
  if (!s?.load && tool === 'load') tool = 'place';
  $('stage-name').textContent = s ? s.title : '自由に作る';
  $('request').textContent = s ? s.request : '好きな形・材料で建てて、地震の強さや揺れ方を変えて試してみよう。';
  guide = {};
  pendingHelp = { advice: null, guide: {} };
  // 1-1 をまだ試していない人には、まず今の建物のまま試験してもらう（四角のままだとどうなるか見る）
  hint.textContent =
    s?.id === TUTORIAL_ID
      ? ''
      : (fresh || !loadProgress()['1-1']) && s?.id === '1-1'
        ? 'まずはこのまま「地震スタート！」を押して、この建物がどうなるか見てみよう。'
        : '点から点へドラッグして部材を置こう。置いた部材はタップすると、材料を変えたり消したりできます。';
  $('stage-tools').hidden = !s;
  // 何もない所から始まるステージでは「最初に戻す」＝全部消すなので、そう書く
  $('restart').textContent = s && s.initial().members.length === 0 ? '全部消す' : '最初に戻す';
  $('samples').hidden = !!s;
  $('quake-choice').hidden = !!s;
  $('quake-fixed').textContent = s
    ? s.wind
      ? `強い風（風速${s.wind}m/s、突風まじり）`
      : `強さ　${QUAKE_LEVELS[s.quake.level].name}\n揺れ方　${QUAKE_TYPES[s.quake.type].name}`
    : '';
  $('test-title').textContent = s?.wind ? '風の試験' : '地震';

  $('toggle-iso').hidden = !!s && !s.isolation;
  $('open-sheet').hidden = s?.chapter !== 'challenge';
  classPanel.refreshRankingButtons();
  sheet.hide();
  buildMaterialButtons();
  refreshPanel();
  // ステージを変えたら、案内を必ず出し直す（出す・しまうのどちらでも）
  lastCoachKey = '-';
  refreshCoach();
}

/** 画面に映す高さを、ステージの目標と建物の高さに合わせる */
function fitView(): void {
  const next = stage ? viewHeightFor(stage.goalHeight, designHeight(design)) : VIEW.maxY;
  if (next !== viewMaxY) {
    viewMaxY = next;
    resize();
  }
}

/** 設計図を変える前に呼ぶ（「1つ戻す」で戻れるように） */
function remember(): void {
  undoStack.push(JSON.stringify(design));
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}

function undo(): void {
  if (phase !== 'build') return;
  const prev = undoStack.pop();
  if (!prev) {
    hint.textContent = 'これ以上は戻せません。';
    return;
  }
  design = JSON.parse(prev);
  selectMember(null);
  persist();
  refreshPanel();
  // 消した上の階を戻したときに、画面の上で切れないよう映す高さを合わせ直す
  fitView();
  hint.textContent = '1つ前に戻しました。';
}

function persist(): void {
  saveDesign(designId(), design);
}

// ---------- ステージ一覧 ----------

function openMenu(): void {
  if (phase === 'test') return;
  const progress = loadProgress();
  const list = $('menu-list');
  list.innerHTML = '';
  // 集めた星を見せて、「あと少しで全部」という目標を目の前に置く
  const starsOf = (ids: Stage[]) => ids.reduce((n, s) => n + (progress[s.id]?.stars ?? 0), 0);
  const counted = starStages();
  const got = starsOf(counted);
  const total = document.createElement('p');
  total.className = 'menu-total';
  total.innerHTML = `集めた星 <b>★ ${got}</b> / ${counted.length * 3}${got === counted.length * 3 ? '<span class="complete">ぜんぶ集めた！</span>' : ''}`;
  list.appendChild(total);
  for (const chapter of ['0', '1', '2', 'challenge', '3', '4', '5', '6']) {
    const h = document.createElement('h3');
    h.textContent = CHAPTER_NAMES[chapter];
    const inChapter = STAGES.filter((x) => String(x.chapter) === chapter);
    if (chapter !== 'challenge' && chapter !== '0') {
      const n = starsOf(inChapter);
      const max = inChapter.length * 3;
      const badge = document.createElement('span');
      badge.className = `chapter-stars${n === max ? ' complete' : ''}`;
      badge.textContent = n === max ? `★ ${n}/${max} コンプリート！` : `★ ${n}/${max}`;
      h.append(badge);
    }
    list.appendChild(h);
    const cards = document.createElement('div');
    cards.className = 'stage-cards';
    for (const s of STAGES.filter((x) => String(x.chapter) === chapter)) {
      const rec = progress[s.id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'stage-card';
      const sub =
        s.chapter === 'challenge'
          ? rec?.bestHeight
            ? `記録 ${rec.bestHeight} m`
            : 'まだ記録なし'
          : s.chapter === 0
            ? rec?.stars
              ? 'クリア'
              : 'はじめての人はここから'
            : `<span class="card-stars">${starsHtml(rec?.stars ?? 0)}</span>`;
      b.innerHTML = `<span class="no">${stageLabel(s)}</span><br>${escapeHtml(s.title)}<br>${sub}`;
      b.addEventListener('click', () => openStage(s));
      cards.appendChild(b);
    }
    list.appendChild(cards);
  }
  menu.hidden = false;
}

$('open-menu').addEventListener('click', openMenu);
$('free-mode').addEventListener('click', () => openStage(null));
$('reset-records').addEventListener('click', async () => {
  const ok = await askConfirm(
    'この端末の今までの記録をすべて消して、最初からやり直しますか？　星・チャレンジの記録・作りかけの建物・倒れた回数・ふりかえりの書きこみが消えます。元には戻せません。（クラスランキングに送った記録は消えません）',
    '記録を消す',
  );
  if (!ok) return;
  clearAllRecords();
  // 倒れた回数などの、画面を開いている間だけの記録も消すため、開き直す
  location.reload();
});
closeOnBackdrop(menu);

// ---------- パネル ----------

function buildMaterialButtons(): void {
  materialBox.innerHTML = '';
  // いくつの中から選べるかを見出しに書く（Chromebookでは全部が一度に見えないことがあるため）
  const count = allowedMaterials().length;
  $('mat-count').textContent = count > 1 ? `${count}種類から選ぶ` : '';
  for (const id of allowedMaterials()) {
    const m = MATERIALS[id];
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.material = id;
    const t = m.traits;
    const traits =
      'note' in t
        ? `<span class="traits">${escapeHtml(t.note)}</span>`
        : `<span class="traits">強さ${starsHtml(t.strength)} 重さ${starsHtml(t.weight)} ねばり${starsHtml(t.toughness)}</span>`;
    const merit = m.merit ? `<span class="merit">${escapeHtml(m.merit)}</span>` : '';
    b.innerHTML = `<span class="mat-top"><span class="swatch" style="background:${m.color}"></span>${m.name}<span class="price">${m.costPerMeter}万円/m</span></span>${traits}${merit}`;
    b.addEventListener('click', () => {
      material = id;
      refreshPanel();
    });
    materialBox.appendChild(b);
  }
}

for (const [id, info] of Object.entries(QUAKE_LEVELS)) levelSelect.add(new Option(info.name, id));
levelSelect.value = 'medium';
for (const [id, info] of Object.entries(QUAKE_TYPES)) typeSelect.add(new Option(info.name, id));
typeSelect.value = 'mixed';

document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) =>
  b.addEventListener('click', () => {
    tool = b.dataset.tool as typeof tool;
    selectMember(null);
    refreshPanel();
    if (tool === 'place') hint.textContent = '点から点へドラッグして部材を置こう。';
  }),
);

function setDesign(d: Design): void {
  if (phase !== 'build') return;
  remember();
  design = d;
  selectMember(null);
  persist();
  refreshPanel();
  fitView();
}

$('sample-square').addEventListener('click', () => setDesign(frameDesign({ floors: 3, material })));
$('sample-braced').addEventListener('click', () => setDesign(frameDesign({ floors: 3, material, braced: true })));
$('clear').addEventListener('click', () => setDesign(emptyDesign()));
$('restart').addEventListener('click', async () => {
  if (!stage || phase !== 'build') return;
  const start = stage.initial();
  const message =
    start.members.length > 0
      ? 'ステージを始めたときの建物に戻しますか？ いま作っている建物は消えます。'
      : '置いた部材を全部消しますか？（このステージは何もない所から始まります）';
  if (await askConfirm(message, start.members.length > 0 ? '最初に戻す' : '全部消す')) setDesign(start);
});
$('show-hint').addEventListener('click', () => {
  if (!stage) return;
  // 倒れたあとなら、こわれ方に合わせた一言と、見直す場所の印（点線・帯）もここで出す
  guide = pendingHelp.guide;
  const extra = guide.ghost
    ? '黄色の点線のように、点から点へドラッグしてななめの部材を置いてみよう。'
    : guide.band
      ? '黄色の帯の階が、最初にこわれた所です。'
      : '';
  hint.textContent = [`ヒント：${stage.hint}`, pendingHelp.advice, extra].filter(Boolean).join(' ');
});
$('toggle-iso').addEventListener('click', () => {
  if (phase !== 'build') return;
  remember();
  design.isolated = !design.isolated;
  persist();
  refreshPanel();
  hint.textContent = design.isolated
    ? `建物の下に免震ゴムを入れました（基礎1か所につき${ISOLATION_COST_PER_BASE}万円）。`
    : '免震ゴムを外しました。';
});
startBtn.addEventListener('click', () => (phase === 'predict' ? startQuake() : startPredict()));
/** 試験を始めるボタンの名前（風のステージは「強風スタート！」） */
function startLabel(): string {
  return stage?.wind ? '強風スタート！' : '地震スタート！';
}
function refreshFast(): void {
  fastBtn.textContent = fast ? '早送り中（ふつうにもどす）' : '早送り ×2';
  fastBtn.classList.toggle('active', fast);
}
fastBtn.addEventListener('click', () => {
  fast = !fast;
  refreshFast();
});
refreshFast();
soundCheck.checked = loadSoundOn();
setSoundOn(soundCheck.checked);
soundCheck.addEventListener('change', () => {
  setSoundOn(soundCheck.checked);
  saveSoundOn(soundCheck.checked);
  if (soundCheck.checked) sound.place();
});
$('undo').addEventListener('click', undo);
resetBtn.addEventListener('click', backToBuild);

/** 左の欄が下へスクロールできるときだけ、「下にまだ続きがあります」の目印を出す */
const panelEl = document.querySelector<HTMLElement>('.panel')!;
const panelGo = document.querySelector<HTMLElement>('.panel-go')!;
function refreshMoreCue(): void {
  const more = panelEl.scrollHeight - panelEl.clientHeight - panelEl.scrollTop > 8;
  if (panelGo.classList.contains('more') !== more) panelGo.classList.toggle('more', more);
}
panelEl.addEventListener('scroll', refreshMoreCue, { passive: true });
new ResizeObserver(refreshMoreCue).observe(panelEl);

function refreshPanel(): void {
  const running = phase !== 'build';
  materialBox.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.material === material);
    b.disabled = running;
  });
  document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === tool);
    b.disabled = running;
  });
  for (const id of ['sample-square', 'sample-braced', 'clear', 'restart', 'show-hint', 'undo']) $<HTMLButtonElement>(id).disabled = running;
  // 予想のあいだは、同じ場所のボタンが「この予想でスタート！」になる（押した所のまま、もう一度押せば始まる）
  const predicting = phase === 'predict';
  startBtn.disabled = predicting ? prediction === null : running || design.members.length === 0;
  const go = startLabel();
  startBtn.textContent = predicting ? `この予想で${go}` : go;
  const iso = $<HTMLButtonElement>('toggle-iso');
  iso.disabled = running;
  iso.classList.toggle('active', !!design.isolated);
  iso.textContent = design.isolated ? '免震ゴムを外す' : '免震ゴムを入れる';
  // 試験の前は「地震スタート！」、試験のあとは「組み立てにもどる」だけを出す
  startBtn.hidden = running && !predicting;
  resetBtn.hidden = !running || predicting;
  // 試験中の「もどる」は、目立たない「試験をやめる」にする（いちばん大きいボタンを取り消しにしない）
  const testing = phase === 'test';
  resetBtn.textContent = testing ? '試験をやめる' : '組み立てにもどる';
  resetBtn.classList.toggle('primary', !testing);
  resetBtn.classList.toggle('quiet', testing);
  fastBtn.hidden = phase !== 'test';
  resetBtn.disabled = !running;
  // 試験中は開けないので、押せないことが見て分かるようにする
  for (const id of ['open-menu', 'open-sheet', 'open-howto']) $<HTMLButtonElement>(id).disabled = phase === 'test';
  levelSelect.disabled = running;
  typeSelect.disabled = running;

  const height = designHeight(design);
  const cost = designCost(design);
  $('stat-height').textContent = String(height);
  // チャレンジでは、星3つのままの自己ベストを「今の高さ / 自己ベスト」の形でいつも見せる（目の前の目標）
  const isChallenge = stage?.chapter === 'challenge';
  const best3 = isChallenge ? loadProgress()[stage!.id]?.best3 : undefined;
  $('stat-height-label').textContent = isChallenge ? '高さ・★3ベスト' : '高さ';
  $('stat-goal').textContent = isChallenge
    ? best3
      ? ` / ${best3}m`
      : ' / まだなし'
    : stage && stage.goalHeight > 0
      ? ` / ${stage.goalHeight}m`
      : ' m';
  $('stat-cost').textContent = String(cost);
  $('stat-budget').textContent = stage ? ` / ${stage.budget}万円` : ' 万円';
  $('cost-line').classList.toggle('over', !!stage && cost > stage.budget);
  refreshConditions();
  refreshMoreCue();
}

/** 依頼書の下の「クリアの条件」。高さ・費用は今の建物で ✓／✕ を付ける */
let lastConditionsKey = '';
function refreshConditions(): void {
  const box = $('conditions');
  const items = stage ? clearConditions(stage, design) : [];
  const key = JSON.stringify(items);
  if (key === lastConditionsKey) return;
  lastConditionsKey = key;
  box.hidden = !stage;
  $('condition-list').innerHTML = items
    .map((c) => `<li class="${c.ok === true ? 'ok' : c.ok === false ? 'ng' : ''}">${escapeHtml(c.label)}</li>`)
    .join('');
}

// ---------- れんしゅうの案内 ----------

const coach = $<HTMLDivElement>('coach');
let lastCoachKey = '';
/** いまのれんしゅうの手順（れんしゅう以外では null） */
let coachStep: TutorialStep | null = null;
/** 結果が出たとき、クリアしたか（れんしゅうの最後の案内に使う） */
let lastCleared = false;

/** れんしゅうの「次にやること」を出す。変わったときだけ書きかえる（毎コマ呼ぶ） */
function refreshCoach(): void {
  coachStep = isTutorial()
    ? tutorialStep({ design, phase, selected: selectedMember !== null, cleared: lastCleared, budget: stage!.budget })
    : null;
  // スロー再生中は、上の再生バーと重なるので案内をしまう
  const show = !!coachStep && phase !== 'replay';
  const key = show && coachStep ? `${coachStep.no}|${coachStep.title}|${coachStep.text}|${phase}` : '';
  if (key === lastCoachKey) return;
  lastCoachKey = key;
  coach.hidden = !show;
  stageBox.classList.toggle('coaching', show);
  if (!show || !coachStep) return;
  $('coach-no').textContent = `れんしゅう ${coachStep.no}/${coachStep.total}`;
  $('coach-title').textContent = coachStep.title;
  $('coach-text').textContent = coachStep.text;
  $('coach-skip').hidden = phase !== 'build';
  stageBox.style.setProperty('--coach-h', `${coach.offsetHeight}px`);
}

/** 組み立て画面に出す手助け：れんしゅうの点線・枠と、ヒントで出した点線・帯 */
function buildGuide(): BuildGuide {
  if (!coachStep) return guide;
  return { ...guide, ghost: coachStep.ghost ?? guide.ghost, focus: coachStep.focus };
}

$('coach-skip').addEventListener('click', () => {
  const first = stageById('1-1');
  if (first) openStage(first);
});

// ---------- 予想 ----------

function startPredict(): void {
  if (phase !== 'build') return;
  // れんしゅうでは、置く・消すを終えてから試験する（一手ずつ覚える）
  if (coachStep && !coachStep.ready) {
    hint.textContent = `先に、上の札の「${coachStep.title}」をやってみよう。`;
    return;
  }
  const can = canStartTest(stage, design);
  if (!can.ok) {
    hint.textContent = can.reason!;
    return;
  }
  selectMember(null);
  // マウスを押したまま Enter を押したとき、予想の画面で部材が置かれてしまわないよう、置きかけを捨てる
  endPress();
  phase = 'predict';
  prediction = null;
  updatePredictBox();
  predictBox.hidden = false;
  hint.textContent = '';
  refreshPanel();
}

function updatePredictBox(): void {
  $('predict-text').textContent =
    prediction === null
      ? 'いちばん先にこわれそうな部材をタップしてください。'
      : prediction.kind === 'none'
        ? 'わたしの予想：どこもこわれない'
        : `わたしの予想：${describeMember(design, prediction.index)}`;
  predictGo.disabled = prediction === null;
  predictGo.textContent = `この予想で${startLabel()}`;
  refreshPanel();
  $('predict-none').classList.toggle('active', prediction?.kind === 'none');
}

$('predict-none').addEventListener('click', () => {
  prediction = { kind: 'none' };
  updatePredictBox();
});
$('predict-cancel').addEventListener('click', () => {
  if (phase !== 'predict') return;
  phase = 'build';
  prediction = null;
  predictBox.hidden = true;
  hint.textContent = '組み立てにもどりました。';
  refreshPanel();
});
predictGo.addEventListener('click', startQuake);

// ---------- 地震の試験 ----------

function startQuake(): void {
  if (phase !== 'predict' || prediction === null) return;
  const quake = stage
    ? makeQuake(stage.quake.level, stage.quake.type)
    : makeQuake(levelSelect.value as QuakeLevel, typeSelect.value as QuakeType);
  const wind = stage?.wind ? { speed: stage.wind, duration: TEST_DURATION } : null;
  world = createWorld(design, wind ? null : quake, wind);
  frames = [captureFrame(world, 0)];
  simLag = 0;
  freezeUntil = 0;
  breakFx = null;
  collapseFx = null;
  guide = {};
  phase = 'test';
  predictBox.hidden = true;
  resultBox.hidden = true;
  hint.textContent = wind
    ? '強い風が吹きます…　赤くなる所が、こわれそうな所です。'
    : '地震が来ます…　赤くなる所が、こわれそうな所です。';
  refreshPanel();
}

/** 試験の状態をすべて片付ける */
function resetTest(): void {
  phase = 'build';
  world = null;
  prediction = null;
  frames = [];
  replayPlaying = false;
  resultBox.hidden = true;
  predictBox.hidden = true;
  replayBar.hidden = true;
}

function backToBuild(): void {
  resetTest();
  hint.textContent = 'どこを直せば強くなるか考えて、作り直してみよう。';
  refreshPanel();
}

const VERDICT_LABEL = { hit: '大当たり', near: 'おしい', miss: 'はずれ' } as const;

function showResult(w: World): void {
  phase = 'result';
  refreshPanel();
  const ev = evaluate(stage, design, w);
  lastCleared = ev.cleared;
  const judge = judgePrediction(design, prediction ?? { kind: 'none' }, w.firstBreak);
  const isChallenge = stage?.chapter === 'challenge';
  const cost = designCost(design);
  const prevBest = stage ? loadProgress()[stage.id]?.bestHeight ?? 0 : 0;
  const newRecord = isChallenge && ev.cleared && ev.stars > 0 && ev.height > prevBest;
  if (stage) recordResult(stage.id, ev.stars, isChallenge && ev.cleared ? ev.height : undefined);
  logAttempt({
    at: new Date().toISOString(),
    stageId: designId(),
    stageTitle: stage ? stageFullTitle(stage) : '自由に作る',
    cleared: ev.cleared,
    stars: stage ? ev.stars : 0,
    height: ev.height,
    cost,
    predicted: judge.predicted,
    actual: judge.actual,
    verdict: judge.verdict,
  });

  lastResult = stage
    ? {
        stage: stageFullTitle(stage),
        // ランキングを高さで並べたとき、倒れた建物が上に来ないよう、クリアしなかったら 0m にする
        height: ev.cleared ? ev.height : 0,
        stars: ev.stars,
        cost,
        result: resultWord(ev),
      }
    : null;

  const title = resultTitle(ev, isChallenge ? 'challenge' : stage ? 'stage' : 'free', goalHeight());

  // 3つの項目を上から順に出し、合格した項目ごとに星を1つずつ光らせる（ほめる演出）
  const starSpans = [0, 1, 2].map((i) => `<span class="star ${i < ev.stars ? 'on' : 'off'}" style="--i:${i}">★</span>`).join('');
  let html = `<div class="result-head"><h3>${title}</h3>${stage ? `<span class="stars">${starSpans}</span>` : ''}</div>`;
  if (newRecord) html += `<p class="new-record">新記録！（これまで ${prevBest > 0 ? `${prevBest} m` : 'なし'}）</p>`;
  html += `<ul>${ev.checks.map((c, i) => `<li class="${c.ok ? 'ok' : ''}" style="--i:${i}">${escapeHtml(c.label)}</li>`).join('')}</ul>`;
  // 前回とくらべる（星が増えない小さな改良も「よくなった」と分かるように）
  const broken = brokenCount(w);
  const summary = { stars: ev.stars, fell: ev.fell, driftCm: Math.round(w.maxDrift * 100), broken: broken.members + broken.joints, cost, height: ev.height };
  const diffs = compareTries(loadLastTry(designId()), summary);
  saveLastTry(designId(), summary);
  if (diffs.length > 0)
    html += `<p class="compare"><strong>前回とくらべて</strong>${diffs.map((d) => `<span class="${d.better === true ? 'up' : d.better === false ? 'down' : ''}">${escapeHtml(d.text)}</span>`).join('')}</p>`;
  html += `<div class="answer ${judge.verdict}"><span class="verdict">${VERDICT_LABEL[judge.verdict]}</span><div><strong>予想の答え合わせ</strong><br>${escapeHtml(judge.message)}<br><small>予想　${escapeHtml(judge.predicted)}<br>結果　${escapeHtml(judge.actual)}</small></div></div>`;
  const note = isChallenge ? safetyNote(ev) : null;
  const rankNote = note && classPanel.classForm()?.ranking ? 'クラスランキングは、星3つのままの高さで並びます。' : '';
  if (note) html += `<p class="safety-note">${escapeHtml(note)}${rankNote ? `<br>${escapeHtml(rankNote)}` : ''}</p>`;
  const fails = ev.fell !== 'none' ? (failStreak.get(designId()) ?? 0) + 1 : 0;
  failStreak.set(designId(), fails);
  pendingHelp = { advice: null, guide: {} };
  if (stage && ev.cleared)
    html += `<div class="lesson"><strong>なぜ？</strong><p class="lesson-point">${escapeHtml(stage.point)}</p><details><summary>くわしく読む</summary>${escapeHtml(stage.lesson)}</details></div>`;
  else if (ev.fell !== 'none') {
    const partly = ev.fell === 'partly' ? '建物の一部が折れて、元の高さから落ちました。くずれた所がある建物は「倒れなかった」になりません。' : '';
    // ヒントは自動では出さない。用意だけしておき、「ヒント」ボタンを押したときに出す
    pendingHelp = { advice: breakAdvice(design, w.firstBreak), guide: helpGuide(w, fails) };
    const ask = stage ? '自分で考えてもわからないときは、組み立て画面の「ヒント」を押そう。' : '';
    html += `<div class="lesson"><strong>見直そう</strong>${partly}スロー再生で、最初にこわれた所（黄色の輪）を確かめよう。${ask}</div>`;
  }
  // れんしゅうの結果はクラスに送らない
  const canSend = lastResult !== null && classPanel.classForm() !== null && !isTutorial();
  const canRank = isChallenge && !!classPanel.classForm()?.ranking;
  html += `<div class="buttons">${canSend ? '<button type="button" data-act="send">クラスに送る</button>' : ''}${canRank ? '<button type="button" data-act="ranking">ランキングを見る</button>' : ''}<button type="button" data-act="replay">スロー再生で見る</button>`;
  // チャレンジでは、次の章（発展）へ進まず、同じタワーを改良するのを主なボタンにする
  if (isChallenge) html += `<button type="button" data-act="sheet">ふりかえりを書く</button><button type="button" class="primary" data-act="rebuild">もっと高くする</button>`;
  // クリアできなかったときは、すぐ作り直せるよう「組み立てにもどる」をいちばん目立つボタンにする
  else html += `<button type="button"${ev.cleared ? '' : ' class="primary"'} data-act="rebuild">組み立てにもどる</button>`;
  const next = stage && ev.cleared && !isChallenge ? nextStage(stage.id) : undefined;
  if (next) html += `<button type="button" class="primary" data-act="next">次のステージへ</button>`;
  if (stage && ev.cleared && !next && !isChallenge) html += `<button type="button" class="primary" data-act="menu">ステージ一覧へ</button>`;
  html += `</div>`;

  resultBox.innerHTML = html;
  resultBox.className = `result reveal ${ev.cleared ? 'ok' : 'fail'}`;
  if (stage && ev.stars === 3) resultBox.append(confetti());
  resultBox.hidden = false;
  resultShownAt = performance.now();
  if (stage) for (let i = 0; i < ev.stars; i++) setTimeout(() => sound.star(i), STAR_DELAY_MS * (i + 1));
  placeResultBox(resultBox, w.nodes.map((n) => toScreen(viewport, n.x, n.y).sx), cssWidth);
  resultBox.querySelector('[data-act=replay]')?.addEventListener('click', startReplay);
  resultBox.querySelector('[data-act=send]')?.addEventListener('click', classPanel.openSend);
  resultBox.querySelector('[data-act=ranking]')?.addEventListener('click', () => classPanel.openRanking());
  resultBox.querySelector('[data-act=sheet]')?.addEventListener('click', sheet.open);
  resultBox.querySelector('[data-act=rebuild]')?.addEventListener('click', backToBuild);
  resultBox.querySelector('[data-act=next]')?.addEventListener('click', () => next && openStage(next));
  resultBox.querySelector('[data-act=menu]')?.addEventListener('click', openMenu);
  hint.textContent = w.firstBreak
    ? '「スロー再生で見る」で、こわれた瞬間をもう一度見られます。'
    : '「スロー再生で見る」で、揺れ方をもう一度見られます。';
  refreshPanel();
}

/**
 * 倒れたときの手助け。1-1 をはじめて倒したときは、ななめの部材のお手本（点線）。
 * 同じステージで続けて何回も倒れたら、最初にこわれた階を帯で示す（答えそのものは見せない）。
 */
function helpGuide(w: World, fails: number): BuildGuide {
  if (stage?.id === '1-1' && fails === 1) {
    const hasDiagonal = design.members.some((m) => design.nodes[m.a].x !== design.nodes[m.b].x && design.nodes[m.a].y !== design.nodes[m.b].y);
    const ground = design.nodes.filter((n) => n.y === 0);
    const first = design.nodes.filter((n) => n.y === 3);
    if (!hasDiagonal && ground.length >= 2 && first.length >= 2) {
      const left = ground.reduce((a, b) => (b.x < a.x ? b : a));
      const right = first.reduce((a, b) => (b.x > a.x ? b : a));
      return { ghost: { x1: left.x, y1: 0, x2: right.x, y2: 3 } };
    }
  }
  if (fails >= HELP_AFTER_FAILS && w.firstBreak) {
    const floor = breakFloor(design, w.firstBreak);
    return { band: { y0: (floor - 1) * 3, y1: floor * 3, label: `ここを見直そう：${floor}階のあたり` } };
  }
  return {};
}

/** 星が1つ光るまでの間（ミリ秒）。CSS の --star-delay と同じ */
const STAR_DELAY_MS = 200;

// ---------- スロー再生 ----------

const replayStart = () => frames[0]?.time ?? 0;
const replayEnd = () => frames[frames.length - 1]?.time ?? 0;

/** 最初にこわれた少し前から再生する */
function breakReplayTime(): number {
  const fb = world?.firstBreak;
  return fb ? Math.max(replayStart(), fb.time - 1.5) : Math.max(replayStart(), SETTLE_TIME);
}

function startReplay(): void {
  if (phase !== 'result' || !world || frames.length < 2) return;
  phase = 'replay';
  resultBox.hidden = true;
  replayBar.hidden = false;
  $<HTMLButtonElement>('replay-break').disabled = !world.firstBreak;
  replayTime = breakReplayTime();
  replayPlaying = true;
  updateReplayBar();
  hint.textContent = world.firstBreak ? '黄色の輪が、最初にこわれた所です。' : 'どこもこわれませんでした。揺れ方をよく見てみよう。';
}

function closeReplay(): void {
  if (phase !== 'replay' || !world) return;
  replayPlaying = false;
  applyFrame(world, frames[frames.length - 1]);
  phase = 'result';
  replayBar.hidden = true;
  resultBox.hidden = false;
  hint.textContent = '';
}

function updateReplayBar(): void {
  const span = replayEnd() - replayStart() || 1;
  replaySeek.value = String(Math.round(((replayTime - replayStart()) / span) * 1000));
  replayPlay.textContent = replayPlaying ? '一時停止' : '再生';
  $('replay-time').textContent = `${Math.max(0, replayTime - SETTLE_TIME).toFixed(1)}秒`;
}

replayPlay.addEventListener('click', () => {
  if (replayTime >= replayEnd()) replayTime = replayStart();
  replayPlaying = !replayPlaying;
  updateReplayBar();
});
replaySeek.addEventListener('input', () => {
  replayTime = replayStart() + (Number(replaySeek.value) / 1000) * (replayEnd() - replayStart());
  replayPlaying = false;
  updateReplayBar();
});
$('replay-break').addEventListener('click', () => {
  replayTime = breakReplayTime();
  replayPlaying = true;
  updateReplayBar();
});
$('replay-close').addEventListener('click', closeReplay);

// ---------- ふりかえりシート・クラスランキング（src/ui/ にある画面） ----------

/** 画像に写す範囲（キャンバスの画素）。高いステージは空が広いので、建物のまわりを切り出す */
function shotRect(): { x: number; y: number; w: number; h: number } {
  const dpr = canvas.width / cssWidth;
  const pts = [...design.nodes, ...(world && phase !== 'build' && phase !== 'predict' ? world.nodes : [])].map((n) => toScreen(viewport, n.x, n.y));
  if (pts.length === 0) return { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const margin = 80;
  // 横長の画面に収まりやすいよう、高さの 1.4 倍以上の幅にする
  let top = Math.max(0, Math.min(...pts.map((p) => p.sy)) - margin);
  const bottom = cssHeight;
  top = Math.min(top, bottom - 240);
  const h = bottom - Math.max(0, top);
  const cx = (Math.min(...pts.map((p) => p.sx)) + Math.max(...pts.map((p) => p.sx))) / 2;
  const half = Math.min(cssWidth / 2, Math.max((Math.max(...pts.map((p) => p.sx)) - Math.min(...pts.map((p) => p.sx))) / 2 + margin, (h * 1.4) / 2));
  const left = Math.max(0, Math.min(cssWidth - half * 2, cx - half));
  const px = (v: number) => Math.round(v * dpr);
  return { x: px(left), y: px(Math.max(0, top)), w: px(Math.min(cssWidth, half * 2)), h: px(h) };
}

const sheet = setupReflectionSheet({
  canOpen: () => phase !== 'test' && stage?.chapter === 'challenge',
  beforeShot: () => selectMember(null),
  shotRect,
  canvas,
  stageTitle: () => stage?.title ?? '',
});

const classPanel = setupClassPanel({
  isChallenge: () => stage?.chapter === 'challenge',
  closeMenu: () => (menu.hidden = true),
  lastResult: () => lastResult,
  setHint: (text) => (hint.textContent = text),
});

setupAboutDialog();

// ---------- 遊び方 ----------

const howtoDialog = $<HTMLDivElement>('howto-dialog');
/** はじめて開いたときは、遊び方を閉じたらステージ一覧を出す */
let menuAfterHowto = false;

function openHowto(first = false): void {
  if (phase === 'test') return;
  menuAfterHowto = first;
  howtoDialog.hidden = false;
}

function closeHowto(): void {
  howtoDialog.hidden = true;
  if (menuAfterHowto) openMenu();
  menuAfterHowto = false;
}

$('open-howto').addEventListener('click', () => openHowto());
$('howto-close').addEventListener('click', closeHowto);
howtoDialog.addEventListener('click', (e) => {
  if (e.target === howtoDialog) closeHowto();
});

// ---------- 入力 ----------

function eventPoint(e: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return toWorld(viewport, e.clientX - rect.left, e.clientY - rect.top);
}

function snap(p: { x: number; y: number }): { x: number; y: number } {
  return {
    x: Math.max(Math.ceil(VIEW.minX), Math.min(Math.floor(VIEW.maxX), Math.round(p.x))),
    y: Math.max(0, Math.min(viewport.maxY - 1, Math.round(p.y))),
  };
}

/**
 * 指で置くときのスナップ：近くに今あるつなぎ目があれば、そこに吸いつける。
 * 指は点よりずっと太いので、方眼の半マスより広く（画面で 22px まで）吸いつけて、つなぎ損ねを防ぐ。
 */
function snapTouch(p: { x: number; y: number }): { x: number; y: number } {
  const reach = Math.max(0.5, 22 / viewport.scale);
  let best: { x: number; y: number } | null = null;
  let bestD = reach;
  for (const n of design.nodes) {
    const d = Math.hypot(n.x - p.x, n.y - p.y);
    if (d < bestD && n.y < viewport.maxY) {
      bestD = d;
      best = { x: n.x, y: n.y };
    }
  }
  return best ?? snap(p);
}

function memberAt(p: { x: number; y: number }): number | null {
  let best: number | null = null;
  // 指でもタップしやすいよう、画面で 14px 以内なら当たりにする
  let bestD = Math.max(0.45, 14 / viewport.scale);
  design.members.forEach((m, i) => {
    const d = distanceToSegment(p, design.nodes[m.a], design.nodes[m.b]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

const lengthOk = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(b.x - a.x, b.y - a.y) <= MAX_MEMBER_LENGTH && (a.x !== b.x || a.y !== b.y);

/** 指（またはペン）で触っている間の、指の画面上の位置。ルーペを出すのに使う。マウスのときは null */
let aim: { sx: number; sy: number; world: { x: number; y: number } } | null = null;
/** 画面を押している間 true（「予想」は、指をはなした所の部材に決める） */
let pressing = false;
/** 押している指が指・ペンかどうか */
let pressTouch = false;

function updateAim(e: PointerEvent): void {
  if (e.pointerType === 'mouse' || !pressing) {
    aim = null;
    return;
  }
  const rect = canvas.getBoundingClientRect();
  aim = { sx: e.clientX - rect.left, sy: e.clientY - rect.top, world: eventPoint(e) };
}

const snapFor = (p: { x: number; y: number }) => (pressTouch ? snapTouch(p) : snap(p));

function endPress(): void {
  pressing = false;
  aim = null;
  dragStart = null;
  dragEnd = null;
  pressAt = null;
}

// ---------- 置いた部材を選んで直す ----------

const selectBox = $<HTMLDivElement>('select-box');
const selectMats = $<HTMLDivElement>('select-mats');

/** 部材を選ぶ（null で選ぶのをやめる）。選んだら、材料を変える・消すの札を出す */
function selectMember(i: number | null): void {
  selectedMember = i !== null && design.members[i] ? i : null;
  updateSelectBox();
}

function updateSelectBox(): void {
  const i = selectedMember;
  selectBox.hidden = i === null || phase !== 'build';
  if (i === null) return;
  const m = design.members[i];
  const a = design.nodes[m.a];
  const b = design.nodes[m.b];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const shown = Number.isInteger(len) ? `${len}` : len.toFixed(1);
  $('select-title').textContent = `選んだ部材：${describeMember(design, i)}　長さ ${shown} m`;
  selectMats.innerHTML = '';
  for (const id of allowedMaterials()) {
    const info = MATERIALS[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.classList.toggle('active', m.material === id);
    btn.innerHTML = `<span class="swatch" style="background:${info.color}"></span>${info.name}`;
    btn.addEventListener('click', () => changeSelectedMaterial(id));
    selectMats.appendChild(btn);
  }
  // 札が選んだ部材にかぶらないよう、部材が上半分にあれば札を下に出す
  const mid = toScreen(viewport, (a.x + b.x) / 2, (a.y + b.y) / 2);
  selectBox.classList.toggle('bottom', mid.sy < cssHeight / 2);
}

function changeSelectedMaterial(id: MaterialId): void {
  const i = selectedMember;
  if (i === null || phase !== 'build' || design.members[i].material === id) return;
  remember();
  setMemberMaterial(design, i, id);
  persist();
  refreshPanel();
  updateSelectBox();
  const over = stage && designCost(design) > stage.budget;
  hint.textContent = over
    ? `${MATERIALS[id].name}に変えました。予算オーバーです。`
    : `${MATERIALS[id].name}に変えました。`;
}

function deleteSelected(): void {
  const i = selectedMember;
  if (i === null || phase !== 'build') return;
  remember();
  const hadLoad = (design.loads?.length ?? 0) > 0;
  const gone = design.members[i];
  erasedFx = reduceMotion()
    ? null
    : {
        segments: [{ a: { ...design.nodes[gone.a] }, b: { ...design.nodes[gone.b] }, color: MATERIALS[gone.material].color }],
        at: performance.now(),
      };
  removeMember(design, i);
  selectMember(null);
  persist();
  refreshPanel();
  fitView();
  hint.textContent =
    hadLoad && !design.loads?.length && stage?.load
      ? `床がなくなったので、${stage.load.name}を外しました。「${stage.load.name}を置く」で置き直そう。`
      : '部材を消しました。';
}

$('select-delete').addEventListener('click', deleteSelected);
$('select-close').addEventListener('click', () => {
  selectMember(null);
  hint.textContent = '';
});
window.addEventListener('keydown', (e) => {
  if (phase !== 'build' || selectedMember === null) return;
  if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return;
  // 遊び方・このアプリについてなどの窓が開いている間は、後ろの部材を消さない
  if (isDialogOpen()) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    deleteSelected();
  } else if (e.key === 'Escape') {
    selectMember(null);
  }
});

/**
 * キーボードで進める（Chromebook 向け）。Enter・スペースで、いまの場面のいちばん大事なボタンを押す。
 * Ctrl+Z（Mac は ⌘+Z）で1つ戻す。ボタンや入力欄にいるときは、そのボタン・欄のふつうの動きにまかせる
 */
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey) return;
  let target = e.target as HTMLElement | null;
  // 閉じた窓のボタンにフォーカスが残っていると、キーが効かなくなる。見えない所のフォーカスは外す
  if (target && target !== document.body && target.getClientRects().length === 0) {
    target.blur();
    target = null;
  }
  if (target?.closest('input, textarea, select, [contenteditable]')) return;
  if (isDialogOpen()) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    // ボタンを押したあとでも Ctrl+Z は効くようにする（ボタンは Ctrl+Z を使わない）
    if (phase !== 'build') return;
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || (e.key !== 'Enter' && e.key !== ' ')) return;
  // ボタン・リンクにいるときの Enter・スペースは、そのボタン・リンクを押す（ふつうの動き）
  if (target?.closest('button, a, summary')) return;
  e.preventDefault();
  // 押しっぱなしの連続入力や、結果が出た直後の押しまちがいで、結果を読みとばさないようにする
  if (e.repeat || performance.now() - resultShownAt < RESULT_KEY_GUARD_MS) return;
  if (phase === 'build' || phase === 'predict') {
    if (!startBtn.disabled) startBtn.click();
  } else if (phase === 'result') {
    (resultBox.querySelector<HTMLButtonElement>('button.primary') ?? resetBtn).click();
  }
});
/** 結果が出てから、Enter・スペースを受けつけるまでの時間（ミリ秒） */
const RESULT_KEY_GUARD_MS = 800;
let resultShownAt = -Infinity;

/** 押し始めた所（画面の位置と、方眼の位置）。タップ（ほとんど動かさずにはなす）かどうかを見分ける */
let pressAt: { sx: number; sy: number; world: { x: number; y: number } } | null = null;
/** これより動かさずにはなしたら「タップ」（画面の px） */
const TAP_SLOP = { mouse: 6, touch: 12 };

function choosePrediction(p: { x: number; y: number }): void {
  const i = memberAt(p);
  hoverMember = i;
  if (i !== null) {
    prediction = { kind: 'member', index: i };
    updatePredictBox();
  }
}

canvas.addEventListener('pointerdown', (e) => {
  // 2本目の指（ピンチなど）は無視する
  if (!e.isPrimary) return;
  if (phase !== 'build' && phase !== 'predict') return;
  // 建物を触ったら、前に押したボタンからフォーカスを外す（そのあとの Enter で、そのボタンがまた押されないように）
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
  canvas.setPointerCapture(e.pointerId);
  pressing = true;
  pressTouch = e.pointerType !== 'mouse';
  updateAim(e);
  const p = eventPoint(e);
  if (phase === 'predict') {
    choosePrediction(p);
    return;
  }
  if (tool === 'load') {
    placeLoad(p.y);
    endPress();
    return;
  }
  // 「タップ＝選ぶ」「ドラッグ＝置く」。どちらになるかは、指をはなしたときに決める
  const rect = canvas.getBoundingClientRect();
  pressAt = { sx: e.clientX - rect.left, sy: e.clientY - rect.top, world: p };
  dragStart = snapFor(p);
  dragEnd = dragStart;
});

canvas.addEventListener('pointermove', (e) => {
  if (!e.isPrimary) return;
  if (phase !== 'build' && phase !== 'predict') return;
  updateAim(e);
  const p = eventPoint(e);
  if (phase === 'predict') {
    if (pressing) choosePrediction(p);
    else hoverMember = memberAt(p);
    return;
  }
  hoverMember = null;
  if (dragStart) dragEnd = snapFor(p);
});

canvas.addEventListener('pointerup', (e) => {
  if (!e.isPrimary) return;
  if (dragStart && dragEnd && pressAt && isTap(e, pressAt, dragStart, dragEnd)) {
    tapAt(pressAt.world);
  } else if (dragStart && dragEnd) {
    if (lengthOk(dragStart, dragEnd)) {
      remember();
      const before = design.members.length;
      addMember(design, dragStart.x, dragStart.y, dragEnd.x, dragEnd.y, material);
      placedFx = { indices: design.members.map((_, i) => i).filter((i) => i >= before), at: performance.now() };
      // お手本の点線は、何か置いたら役目を終える
      if (guide.ghost) guide = { ...guide, ghost: undefined };
      if (pendingHelp.guide.ghost) pendingHelp = { ...pendingHelp, guide: { ...pendingHelp.guide, ghost: undefined } };
      sound.place();
      // 部材が分かれて番号が変わることがあるので、選んでいた部材は選びなおし
      selectMember(null);
      persist();
      refreshPanel();
      fitView();
      const over = stage && designCost(design) > stage.budget;
      // れんしゅうでは、次にやることは上の札に出すので、ここでは書かない
      hint.textContent = over
        ? '予算オーバーです。部材を減らすか、安い材料にしよう。'
        : isTutorial()
          ? ''
          : `部材を置きました。続けて置くか、「${startLabel()}」で試験しよう。`;
    } else if (dragStart.x !== dragEnd.x || dragStart.y !== dragEnd.y) {
      hint.textContent = `部材の長さは ${MAX_MEMBER_LENGTH} m までです。`;
    }
  }
  endPress();
  if (e.pointerType !== 'mouse' && phase === 'predict') hoverMember = null;
});

// タッチが途中で取り消されたら（画面の端に指が出た、など）、置きかけの部材・消しかけの部材を捨てる
canvas.addEventListener('pointercancel', () => {
  endPress();
  hoverMember = null;
});

canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse') hoverMember = null;
});

/** ほとんど動かさずにはなしたか（点がずれていない、または指のぶれ程度しか動いていない） */
function isTap(
  e: PointerEvent,
  at: { sx: number; sy: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): boolean {
  if (a.x === b.x && a.y === b.y) return true;
  const rect = canvas.getBoundingClientRect();
  const moved = Math.hypot(e.clientX - rect.left - at.sx, e.clientY - rect.top - at.sy);
  return moved < (e.pointerType === 'mouse' ? TAP_SLOP.mouse : TAP_SLOP.touch);
}

/** 組み立て中のタップ：部材の上なら選ぶ（同じ部材なら選ぶのをやめる）、何もない所なら選ぶのをやめる */
function tapAt(p: { x: number; y: number }): void {
  const i = memberAt(p);
  if (i === null) {
    if (selectedMember !== null) hint.textContent = '';
    selectMember(null);
    return;
  }
  if (i === selectedMember) {
    selectMember(null);
    hint.textContent = '';
    return;
  }
  selectMember(i);
  hint.textContent = '材料を変えるか、消すかを選ぼう。新しく置くときは、点から点へドラッグ。';
}

/** ルーペの下に出す一言 */
function aimLabel(): { text: string | null; ok: boolean } {
  if (phase === 'predict') {
    return { text: hoverMember !== null ? 'この部材を予想' : null, ok: true };
  }
  if (dragStart && dragEnd) {
    const len = Math.hypot(dragEnd.x - dragStart.x, dragEnd.y - dragStart.y);
    if (len === 0) return { text: '始まりの点', ok: true };
    const ok = lengthOk(dragStart, dragEnd);
    const shown = Number.isInteger(len) ? `${len}` : len.toFixed(1);
    return { text: ok ? `長さ ${shown} m` : `長すぎ（${MAX_MEMBER_LENGTH} m まで）`, ok };
  }
  return { text: null, ok: true };
}

/** 重いもの（機械など）を、タップした高さにいちばん近い床に置く */
function placeLoad(y: number): void {
  if (!stage?.load) return;
  const levels = [...new Set(design.nodes.filter((n) => n.y > 0).map((n) => n.y))];
  if (levels.length === 0) return;
  const best = levels.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a));
  remember();
  design.loads = [{ y: best, mass: stage.load.mass, name: stage.load.name }];
  persist();
  refreshPanel();
  const where =
    best >= designHeight(design) ? `屋上（高さ${best}m）` : best % 3 === 0 ? `${best / 3 + 1}階の床（高さ${best}m）` : `高さ${best}mの床`;
  hint.textContent = `${where}に${stage.load.name}を置きました。ほかの階に動かすには、その床をタップしよう。`;
}

// ---------- 描画ループ ----------

function resize(): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cssWidth = rect.width;
  cssHeight = rect.height;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  viewport = makeViewport(cssWidth, cssHeight, viewMaxY);
  lastBuildView = ''; // 大きさを変えるとキャンバスが消えるので、描き直す
}
// ヘッダーの文字数が変わると画面の高さも変わるので、キャンバスの大きさの変化を見張る
new ResizeObserver(resize).observe(canvas);

let lastFrameAt = performance.now();
/** 計算の1歩（秒） */
const SIM_STEP = 1 / 60;
/** まだ計算していない、たまった時間（秒） */
let simLag = 0;

const legend = $<HTMLDivElement>('legend');

const stageBox = document.querySelector<HTMLDivElement>('.stage')!;

function frame(now: number): void {
  // 毎コマ同じ値を書きこむと、そのたびに画面の作り直しが起き、Chromebook でカーソルが点滅して消えることがある。
  // 変わったときだけ書く
  const legendHidden = phase !== 'test' && phase !== 'replay';
  if (legend.hidden !== legendHidden) legend.hidden = legendHidden;
  stageBox.classList.toggle('replaying', phase === 'replay');
  document.body.classList.toggle('predicting', phase === 'predict');
  document.body.classList.toggle('replaying', phase === 'replay');
  const dt = Math.min(0.1, (now - lastFrameAt) / 1000);
  lastFrameAt = now;
  if (world && phase === 'test') {
    // 画面の書きかえの速さ（30回/秒の端末、120回/秒の画面など）によらず、実際の時間どおりに進める。
    // 計算はいつも 1/60 秒ずつ進めるので、スロー再生でもふつうでも結果は同じになる
    // こわれた瞬間は少しだけ止めて、どこがこわれたかを見せる（計算は止めるだけなので結果は変わらない）
    if (now < freezeUntil) simLag = 0;
    else simLag += dt * (slowCheck.checked ? 0.25 : 1) * (fast ? 2 : 1);
    const quakeEnd = testEndTime(world);
    while (simLag >= SIM_STEP && phase === 'test') {
      simLag -= SIM_STEP;
      const hadBreak = !!world.firstBreak;
      const wasCollapsed = world.collapsed;
      step(world, SIM_STEP);
      frames.push(captureFrame(world, currentShift(world)));
      if (!wasCollapsed && world.collapsed) {
        collapseFx = now;
        sound.collapse();
      }
      if (world.time > quakeEnd || (world.collapsed && world.time > (world.collapseTime ?? 0) + 1.5)) showResult(world);
      if (phase === 'test' && !hadBreak && world.firstBreak) {
        onFirstBreak(world, now);
        break;
      }
    }
  }
  updateTestTimer();
  if (world && phase === 'replay') {
    if (replayPlaying) {
      replayTime += dt * Number(replaySpeed.value);
      if (replayTime >= replayEnd()) {
        replayTime = replayEnd();
        replayPlaying = false;
      }
      updateReplayBar();
    }
    applyFrame(world, frames[frameIndexAt(frames, replayTime)]);
  }
  if (world && phase !== 'build' && phase !== 'predict') {
    const shift = phase === 'replay' ? frames[frameIndexAt(frames, replayTime)].groundShift : currentShift(world);
    const live = phase === 'test';
    // 倒れた瞬間・こわれた瞬間は、画面ごと揺らす（大きく始まって、すぐおさまる）
    let shake = 0;
    if (live && !reduceMotion()) {
      if (collapseFx !== null && now - collapseFx < COLLAPSE_FX_MS * 0.6) shake = 7 * (1 - (now - collapseFx) / (COLLAPSE_FX_MS * 0.6));
      else if (now < freezeUntil) shake = 3;
    }
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() * 2 - 1) * shake, (Math.random() * 2 - 1) * shake * 0.5);
    drawWorld(ctx, viewport, cssWidth, cssHeight, world, shift, goalHeight(), {
      predictMember: prediction?.kind === 'member' ? prediction.index : null,
      firstBreak: live ? null : world.firstBreak,
      pulse: (Math.sin(now / 150) + 1) / 2,
    });
    ctx.restore();
    if (live) drawTestFx(world, now);
  } else if (buildViewChanged(now)) {
    const preview =
      phase === 'build' && dragStart && dragEnd
        ? { x1: dragStart.x, y1: dragStart.y, x2: dragEnd.x, y2: dragEnd.y, color: MATERIALS[material].color, ok: lengthOk(dragStart, dragEnd) }
        : null;
    const pin = phase === 'predict' && prediction?.kind === 'member' ? prediction.index : null;
    const placed = placedFx ? { indices: placedFx.indices, t: (now - placedFx.at) / PLACED_FX_MS } : null;
    drawDesign(ctx, viewport, cssWidth, cssHeight, design, preview, hoverMember, goalHeight(), pin, phase === 'build' ? selectedMember : null, placed, phase === 'build' ? buildGuide() : {});
    if (erasedFx) drawErased(ctx, viewport, erasedFx.segments, (now - erasedFx.at) / ERASED_FX_MS);
    if (aim) {
      // 指の下にかくれた所を、指からはなれたルーペに映す
      const focus = phase === 'build' && tool === 'place' && dragEnd ? dragEnd : aim.world;
      const label = aimLabel();
      drawLoupe(ctx, viewport, cssWidth, cssHeight, focus, aim, label.text, label.ok);
    }
    if (phase === 'build' && dragStart && dragEnd) {
      drawAimRing(ctx, viewport, dragStart, '#1f1f1f');
      if (dragEnd.x !== dragStart.x || dragEnd.y !== dragStart.y) drawAimRing(ctx, viewport, dragEnd);
    }
  }
  stageBox.classList.toggle('aiming', !!aim);
  refreshCoach();
  requestAnimationFrame(frame);
}

/** 前に描いた時の、作る画面の状態。同じなら描き直さない */
let lastBuildView = '';

/**
 * 作る画面（作る・予想）は、何か変わったときだけ描き直す。
 * 止まっている間も毎コマ全体を描き直していると、Windows や Chromebook の一部の端末で、
 * マウスを動かしたときにカーソルが消えたり点滅したりする
 */
function buildViewChanged(now: number): boolean {
  // 置いたばかりの部材が光っている間（0.2秒ほど）だけは、毎コマ描き直す
  if (placedFx && now - placedFx.at > PLACED_FX_MS) placedFx = null;
  // 消した部材が薄れていく間（0.2秒ほど）も同じ。終わったら最後に一度描き直して消す
  if (erasedFx && now - erasedFx.at > ERASED_FX_MS) erasedFx = null;
  const key = JSON.stringify([
    placedFx || erasedFx ? now : null,
    buildGuide(),
    phase, design, dragStart, dragEnd, hoverMember, selectedMember, prediction, aim, material, tool,
    canvas.width, canvas.height, viewMaxY, goalHeight(),
  ]);
  if (key === lastBuildView) return false;
  lastBuildView = key;
  return true;
}

// 文字の形（フォント）が読みこまれたら、目盛りの文字などを描き直す
document.fonts?.ready.then(() => (lastBuildView = ''));

/** 最初に部材がこわれた瞬間：少し止めて、印と一言を出す。予想が当たっていたら、その場で「大当たり！」 */
function onFirstBreak(w: World, now: number): void {
  freezeUntil = now + BREAK_FREEZE_MS;
  const verdict = prediction ? judgePrediction(design, prediction, w.firstBreak).verdict : 'miss';
  if (verdict === 'hit') {
    breakFx = { at: now, label: '予想が大当たり！', color: '#d93a2b' };
    sound.hit();
  } else {
    breakFx = { at: now, label: 'バキッ！', color: '#1f1f1f' };
    sound.crack();
  }
}

/** 試験中の演出（地震の前ぶれ・こわれた瞬間・倒れた瞬間）を、建物の上に重ねて描く */
function drawTestFx(w: World, now: number): void {
  if (w.quake && w.time > 0.15 && w.time < SETTLE_TIME + 0.4) drawRumble(ctx, cssWidth, (w.time - 0.15) / (SETTLE_TIME + 0.25));
  if (breakFx && w.firstBreak) {
    const t = (now - breakFx.at) / BREAK_FX_MS;
    if (t <= 1) {
      // 基礎がこわれたときも印が地面にうもれないよう、少し上に出す
      const p = firstBreakScreen(viewport, w, w.firstBreak);
      drawImpact(ctx, { sx: p.sx, sy: Math.min(p.sy, viewport.groundY - 30) }, t, breakFx.label, breakFx.color);
    }
  }
  if (collapseFx !== null) drawDust(ctx, viewport, w.nodes.filter((n) => n.support).map((n) => n.x), (now - collapseFx) / COLLAPSE_FX_MS);
}

/** 試験が終わる時刻（揺れ・風が止んでから2秒、建物がおさまるのを待つ） */
function testEndTime(w: World): number {
  return SETTLE_TIME + (w.quake?.duration ?? w.wind?.duration ?? 0) + 2;
}

const testTimer = $<HTMLDivElement>('test-timer');
const testTimerFill = $<HTMLSpanElement>('test-timer-fill');
const testTimerText = $<HTMLSpanElement>('test-timer-text');
/** 前に書いた残り時間の表示。変わったときだけ書きかえる */
let lastTimerKey = '';

/** 試験中に「のこり○秒」とゲージを出す（待つ長さが分かると、待つのが苦にならない） */
function updateTestTimer(): void {
  const show = phase === 'test' && !!world;
  if (testTimer.hidden !== !show) testTimer.hidden = !show;
  if (!show || !world) return;
  const end = testEndTime(world);
  const left = Math.max(0, end - world.time);
  const shaking = world.time < end - 2;
  const text = shaking ? `${world.wind ? '風' : '揺れ'} のこり ${Math.ceil(left - 2)}秒` : 'おさまるのを待っています';
  const ratio = Math.min(1, world.time / end);
  const key = `${text}|${Math.round(ratio * 200)}`;
  if (key === lastTimerKey) return;
  lastTimerKey = key;
  testTimerText.textContent = text;
  testTimerFill.style.transform = `scaleX(${ratio})`;
}

function currentShift(w: World): number {
  return w.quake ? groundOffset(w.quake, w.time - SETTLE_TIME) : 0;
}

resize();
classPanel.loadClassLinkFromUrl();
classPanel.refreshClassStatus();
const lastId = loadLastStage();
// はじめて開いた人には説明の窓を出さず、れんしゅう（一手ずつ案内）から始める（遊び方はボタンでいつでも開ける）
firstVisit = !lastId;
const tutorialStage = stageById(TUTORIAL_ID)!;
if (lastId === FREE_ID) openStage(null);
else openStage(stageById(lastId ?? '') ?? tutorialStage);
// まずタイトル画面。後ろではもう、はじめて＝1-1、2回目から＝前のステージが開いているので、ボタン1つで遊べる
const titleScreen = setupTitleScreen({
  onStart: () => {},
  // 記録（星など）は残したまま、れんしゅうを最初の形から。続く 1-1 も最初の形にもどしておく
  onRestart: () => {
    const first = stageById('1-1');
    if (first) saveDesign(first.id, first.initial());
    openStage(tutorialStage, true);
  },
  onStageSelect: openMenu,
  onHowto: () => openHowto(),
});
titleScreen.show(titleSummary(loadProgress(), firstVisit, stage));
firstVisit = false;

/** ゲーム中からタイトルに戻る（試験中はもどれない。今のステージは開いたまま） */
function backToTitle(): void {
  if (phase === 'test') return;
  selectMember(null);
  menu.hidden = true;
  titleScreen.show(titleSummary(loadProgress(), false, stage));
}
$('to-title').addEventListener('click', backToTitle);
$('menu-title').addEventListener('click', backToTitle);
requestAnimationFrame(frame);
