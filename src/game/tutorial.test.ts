// れんしゅうの手順が、設計図に合わせて正しく進むか。最後まで進めた小屋がクリアできるか。

import { addMember, designCost, removeMember, type Design } from '../physics/design';
import { makeQuake } from '../physics/quake';
import { createWorld, step } from '../physics/world';
import { canStartTest, clearConditions, evaluate } from './evaluate';
import { stageById, STAGES } from './stages';
import { hasLine, TUTORIAL_ID, TUTORIAL_LINES, tutorialInitial, tutorialStep } from './tutorial';

const stage = stageById(TUTORIAL_ID)!;
const at = (design: Design, extra: Partial<Parameters<typeof tutorialStep>[0]> = {}) =>
  tutorialStep({ design, phase: 'build', selected: false, budget: stage.budget, ...extra });
const extraIndex = (d: Design) =>
  d.members.findIndex((m) => d.nodes[m.a].x < 0 || d.nodes[m.b].x < 0);

/** 案内どおりに①〜③を終えた小屋 */
function finished(): Design {
  const d = tutorialInitial();
  addMember(d, 4, 0, 4, 3, 'wood');
  addMember(d, 0, 3, 4, 3, 'wood');
  removeMember(d, extraIndex(d));
  return d;
}

test('れんしゅうはステージのいちばん最初にあり、次は 1-1', () => {
  expect(STAGES[0].id).toBe(TUTORIAL_ID);
  expect(STAGES[1].id).toBe('1-1');
});

test('手順：柱 → 梁 → 消す → 条件を見て試験、と進む', () => {
  const d = tutorialInitial();
  let s = at(d);
  expect(s.no).toBe(1);
  expect(s.ghost).toEqual(TUTORIAL_LINES.column);
  expect(s.ready).toBe(false);

  addMember(d, 4, 0, 4, 3, 'wood');
  s = at(d);
  expect(s.no).toBe(2);
  expect(s.ghost).toEqual(TUTORIAL_LINES.beam);

  addMember(d, 0, 3, 4, 3, 'wood');
  s = at(d);
  expect(s.no).toBe(3);
  expect(s.focus).toEqual(TUTORIAL_LINES.extra);
  expect(at(d, { selected: true }).text).toContain('この部材を消す');

  removeMember(d, extraIndex(d));
  s = at(d);
  expect(s.no).toBe(4);
  expect(s.ready).toBe(true);
  expect(s.text).toContain(`${stage.budget}万円`);
});

test('順番どおりでなくても、できていない手順のうちいちばん前を出す', () => {
  const d = tutorialInitial();
  removeMember(d, extraIndex(d)); // 先に消した
  addMember(d, 0, 3, 4, 3, 'wood'); // 柱より先に梁（宙に浮いた端がある）
  expect(at(d).no).toBe(1);
  addMember(d, 4, 0, 4, 3, 'wood');
  expect(at(d).no).toBe(4);
});

test('長い柱を一度に引いて途中で分かれても、つながっていれば柱ができたとみなす', () => {
  const d = tutorialInitial();
  addMember(d, 4, 0, 4, 6, 'wood');
  expect(hasLine(d, TUTORIAL_LINES.column)).toBe(true);
  // 1m ずれた所に立てても、柱はできていない
  const e = tutorialInitial();
  addMember(e, 5, 0, 5, 3, 'wood');
  expect(hasLine(e, TUTORIAL_LINES.column)).toBe(false);
});

test('予想・試験・結果では、その場面の案内を出す', () => {
  const d = finished();
  expect(at(d, { phase: 'predict' }).no).toBe(5);
  expect(at(d, { phase: 'test' }).no).toBe(6);
  expect(at(d, { phase: 'result', cleared: true }).text).toContain('1-1');
  expect(at(d, { phase: 'result', cleared: false }).title).toBe('もう一度');
});

test('案内どおりに作った小屋は予算内で、弱い地震なら四角のままでも星3つでクリアできる', () => {
  const d = finished();
  expect(canStartTest(stage, d).ok).toBe(true);
  expect(designCost(d)).toBeLessThanOrEqual(stage.budget);
  expect(clearConditions(stage, d).map((c) => c.ok)).toEqual([true, true, null]);
  const world = createWorld(d, makeQuake(stage.quake.level, stage.quake.type));
  for (let i = 0; i < 18 * 60; i++) step(world, 1 / 60);
  expect(evaluate(stage, d, world).stars).toBe(3);
});

test('クリアの条件：高さが足りない・予算オーバーなら ✕ になる', () => {
  const s = stageById('1-1')!;
  const c = clearConditions(s, tutorialInitial());
  expect(c[0]).toEqual({ label: '高さ 6m 以上', ok: false });
  expect(c[1].ok).toBe(true);
  const ch = clearConditions(stageById('challenge')!, finished());
  expect(ch[0].ok).toBeNull();
  expect(clearConditions(stageById('5-1')!, finished())[2].label).toContain('風');
});
