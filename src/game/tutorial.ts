// 「れんしゅう」ステージの手順。置く→梁をかける→選んで消す→クリアの条件を見て試験→予想→結果、を一手ずつ案内する。
// いまの設計図と場面から「次にやること」を決めるだけで、画面は持たない（テストあり）。
// 生徒が順番どおりにやらなくても、できていない手順のうちいちばん前のものを出す。

import { addMember, emptyDesign, type Design } from '../physics/design';

export const TUTORIAL_ID = 'tutorial';

/** れんしゅうの最初の形：左の柱と、まちがえて置いた「はみ出した部材」 */
export function tutorialInitial(): Design {
  const d = emptyDesign();
  addMember(d, 0, 0, 0, 3, 'wood');
  addMember(d, 0, 3, -2, 3, 'wood');
  return d;
}

/** 置いてほしい部材・消してほしい部材 */
export const TUTORIAL_LINES = {
  column: { x1: 4, y1: 0, x2: 4, y2: 3 },
  beam: { x1: 0, y1: 3, x2: 4, y2: 3 },
  extra: { x1: -2, y1: 3, x2: 0, y2: 3 },
} as const;

type Line = { x1: number; y1: number; x2: number; y2: number };

/** 点 p が線分の上（両端をふくむ）にあるか */
function onLine(p: { x: number; y: number }, l: Line): boolean {
  const cross = (l.x2 - l.x1) * (p.y - l.y1) - (l.y2 - l.y1) * (p.x - l.x1);
  if (cross !== 0) return false;
  return Math.min(l.x1, l.x2) <= p.x && p.x <= Math.max(l.x1, l.x2) && Math.min(l.y1, l.y2) <= p.y && p.y <= Math.max(l.y1, l.y2);
}

/**
 * 線分の端から端まで、部材でおおわれているか。
 * 長い部材を一度に引いたり、途中で分かれたりしても、同じ直線の上の部材を合わせて確かめる
 */
export function hasLine(design: Design, l: Line): boolean {
  const dx = l.x2 - l.x1;
  const dy = l.y2 - l.y1;
  const len2 = dx * dx + dy * dy;
  const collinear = (p: { x: number; y: number }) => dx * (p.y - l.y1) - dy * (p.x - l.x1) === 0;
  const t = (p: { x: number; y: number }) => ((p.x - l.x1) * dx + (p.y - l.y1) * dy) / len2;
  const spans = design.members
    .map((m) => [design.nodes[m.a], design.nodes[m.b]] as const)
    .filter(([a, b]) => collinear(a) && collinear(b))
    .map(([a, b]) => [Math.min(t(a), t(b)), Math.max(t(a), t(b))] as const)
    .sort((p, q) => p[0] - q[0]);
  let reach = 0;
  for (const [from, to] of spans) {
    if (from > reach) break;
    reach = Math.max(reach, to);
    if (reach >= 1) return true;
  }
  return false;
}

/** はみ出した部材が、まだ一部でも残っているか */
function hasExtra(design: Design): boolean {
  return design.members.some((m) => {
    const a = design.nodes[m.a];
    const b = design.nodes[m.b];
    return onLine(a, TUTORIAL_LINES.extra) && onLine(b, TUTORIAL_LINES.extra);
  });
}

export type TutorialPhase = 'build' | 'predict' | 'test' | 'result' | 'replay';

export interface TutorialStep {
  /** 何番目の手順か（1から） */
  no: number;
  total: number;
  title: string;
  text: string;
  /** 黄色の点線で示す、置いてほしい部材 */
  ghost?: Line;
  /** 黄色でかこむ、消してほしい部材 */
  focus?: Line;
  /** ここまで終われば試験してよい（③まで終わった） */
  ready: boolean;
}

export const TUTORIAL_TOTAL = 6;

export function tutorialStep(s: {
  design: Design;
  phase: TutorialPhase;
  /** 部材を選んでいるか */
  selected: boolean;
  /** 結果が出たとき、クリアしたか */
  cleared?: boolean;
  budget: number;
}): TutorialStep {
  const step = (no: number, title: string, text: string, extra: Partial<TutorialStep> = {}): TutorialStep => ({
    no,
    total: TUTORIAL_TOTAL,
    title,
    text,
    ready: no >= 4,
    ...extra,
  });
  if (s.phase === 'predict')
    return step(
      5,
      '予想しよう',
      'いちばん先にこわれそうな部材をタップしよう。こわれないと思ったら「どこもこわれないと思う」。決めたら、もう一度「地震スタート！」を押そう。',
    );
  if (s.phase === 'test') return step(6, '試験を見よう', '地震が来ました。赤くなる所が、こわれそうな所です。終わるまで見ていよう。');
  if (s.phase === 'replay') return step(6, 'スロー再生', 'こわれた所や揺れ方を、ゆっくり見られます。「結果にもどる」で結果カードにもどろう。');
  if (s.phase === 'result')
    return s.cleared
      ? step(
          6,
          'クリア！',
          '結果カードのいちばん上が○ならクリア。こわれた所が0、揺れが小さいと、星が増えます。「次のステージへ」で 1-1 に進もう。',
        )
      : step(6, 'もう一度', '倒れてしまいました。「組み立てにもどる」で直して、もう一度試そう。');

  const d = s.design;
  if (!hasLine(d, TUTORIAL_LINES.column))
    return step(
      1,
      '柱を立てよう',
      '黄色の点線のように、地面の点から3m上の点まで、点から点へドラッグしよう。たての部材を「柱（はしら）」といいます。',
      { ghost: TUTORIAL_LINES.column },
    );
  if (!hasLine(d, TUTORIAL_LINES.beam))
    return step(
      2,
      '梁をかけよう',
      '2本の柱のてっぺんどうしを、点線のように横にドラッグしてつなごう。横の部材を「梁（はり）」といい、上の階の床になります。',
      { ghost: TUTORIAL_LINES.beam },
    );
  if (hasExtra(d))
    return s.selected
      ? step(3, '部材を消そう', '選んだ部材は、材料を変えたり消したりできます。「この部材を消す」を押そう。', { focus: TUTORIAL_LINES.extra })
      : step(
          3,
          '部材を消そう',
          '左にはみ出した部材は、まちがえて置いたものです。黄色でかこんだ部材をタップ（短くクリック）して選ぼう。',
          { focus: TUTORIAL_LINES.extra },
        );
  return step(
    4,
    'クリアの条件を見て、試験しよう',
    `クリアの条件は、依頼書の下の3つ（高さ3m以上・費用${s.budget}万円以内・地震で倒れない）。高さと費用は左下の数字で確かめられます。倒れないかは試験しないとわかりません。「地震スタート！」を押そう。`,
  );
}
