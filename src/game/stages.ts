// ステージ（依頼）の定義。最初のれんしゅう、授業で使う第1・2章と最高タワーチャレンジ、発展の第3〜6章。
// 数値を変えたら stages.test.ts で「解ける」「工夫しないと解けない」が保たれているか確かめる。

import { addMember, emptyDesign, frameDesign, type Design } from '../physics/design';
import type { MaterialId } from '../physics/materials';
import type { QuakeLevel, QuakeType } from '../physics/quake';
import { TUTORIAL_ID, tutorialInitial } from './tutorial';

export interface Stage {
  id: string;
  /** 0 は「れんしゅう」（操作を覚える。星の合計には入れない） */
  chapter: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 'challenge';
  title: string;
  /** 依頼主からの依頼文 */
  request: string;
  /** 目標の高さ（m）。最高タワーでは 0（高いほどよい） */
  goalHeight: number;
  /** 予算（万円）。超えると地震の試験ができない */
  budget: number;
  quake: { level: QuakeLevel; type: QuakeType };
  materials: MaterialId[];
  /** 最初から建っている部分 */
  initial: () => Design;
  /** 行き詰まったときのヒント */
  hint: string;
  /** クリアしたときの「なぜ？」カード */
  lesson: string;
  /** 「なぜ？」カードの最初に太字で出す、ひとことまとめ（40字以内） */
  point: string;
  /** 生徒が置き場所を決める重いもの（第3章） */
  load?: { name: string; mass: number };
  /** 地震のかわりに風で試験する（平均の風速 m/s、第5章） */
  wind?: number;
  /** 星3つの「揺れ幅」の基準（高さに対する割合）。ないときは 2% */
  driftLimit?: number;
  /** 免震ゴムを使える（第6章） */
  isolation?: boolean;
}

/** 幅を bays 区画に分けた、筋交い入りの枠（幅 bays × bay m） */
export function wideTower(floors: number, bays: number, material: MaterialId = 'wood', bay = 4): Design {
  const d = emptyDesign();
  for (let f = 0; f < floors; f++) {
    const y0 = f * 3;
    const y1 = y0 + 3;
    for (let b = 0; b <= bays; b++) addMember(d, b * bay, y0, b * bay, y1, material);
    for (let b = 0; b < bays; b++) {
      addMember(d, b * bay, y1, (b + 1) * bay, y1, material);
      if ((f + b) % 2 === 0) addMember(d, b * bay, y0, (b + 1) * bay, y1, material);
      else addMember(d, (b + 1) * bay, y0, b * bay, y1, material);
    }
  }
  return d;
}

/** 階ごとに材料を指定した、筋交い入りの枠 */
export function bracedTower(materials: MaterialId[], width = 4): Design {
  return frameDesign({ floors: materials.length, floorMaterials: materials, width, braced: true });
}

export const STAGES: Stage[] = [
  {
    // 置く・選んで消す・試験・クリアの条件を、一手ずつ案内する（手順は tutorial.ts）。
    // 弱い地震なので四角い枠のままでも耐える。三角形の発見は 1-1 に残す
    id: TUTORIAL_ID,
    chapter: 0,
    title: '部材の置き方',
    request: '1階建ての小屋を建てます。右の柱と、てっぺんの梁を置いて、弱い地震で試験してください。',
    goalHeight: 3,
    budget: 20,
    quake: { level: 'weak', type: 'mixed' },
    materials: ['wood'],
    initial: tutorialInitial,
    hint: '画面の上の「れんしゅう」の札に、次にやることが書いてあります。黄色の点線のとおりに、点から点へドラッグしよう。',
    point: '弱い地震なら四角でも耐えた。次は強い地震だ！',
    lesson:
      'これで、部材を置く・選んで消す・予想して試験する・結果を見る、ができるようになりました。この小屋は四角いままでも、弱い地震には耐えました。次の 1-1 は2階建てで、強い地震が来ます。四角いままで大丈夫かな？',
  },
  {
    id: '1-1',
    chapter: 1,
    title: 'ななめの1本',
    request: 'この2階建ての枠は、強い地震で倒れてしまいます。部材を足して、倒れないようにしてください。',
    goalHeight: 6,
    budget: 30,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood'],
    initial: () => frameDesign({ floors: 2 }),
    hint: '四角の角から角へ、ななめに1本ずつ部材を入れてみよう。',
    point: '四角は角が曲がると形がくずれる。三角形は形がくずれない。',
    lesson:
      '四角い枠は、角（つなぎ目）が曲がるだけで形がくずれます。ななめの部材（筋交い・すじかい）を入れると四角が2つの三角形に分かれます。三角形は辺の長さが変わらない限り形が変わらないので、横からの力に強くなります。この作りを、教科書では「三角構造」といいます。',
  },
  {
    id: '1-2',
    chapter: 1,
    title: '3階建ての家',
    request: '高さ9mの3階建てを建ててください。中くらいの地震に耐えること。',
    goalHeight: 9,
    budget: 50,
    quake: { level: 'medium', type: 'mixed' },
    materials: ['wood'],
    initial: emptyDesign,
    hint: '柱（はしら・たての部材）と梁（はり・横の部材）で四角い枠を作ったら、各階に筋交い（すじかい・ななめの部材）を入れよう。予算に注意。',
    point: 'どの階にも三角形を。四角のままの階から先にくずれる。',
    lesson:
      '各階に三角形があると、それぞれの階が形をくずさずに力を下へ伝えられます。四角のままの階は、その階だけが大きく曲がりやすくなります。とくに下の階は上の階の重さと地震の力を多く受けるので、三角形が欠かせません。',
  },
  {
    id: '1-3',
    chapter: 1,
    title: '強い地震に備える',
    request: '高さ12mの4階建てを、強い地震に耐えるように建ててください。予算は少なめです。',
    goalHeight: 12,
    budget: 70,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood'],
    initial: emptyDesign,
    hint: '予算内に収めるには、必要な所にだけ部材を使おう。各階に筋交いを1本ずつ入れるのが近道。',
    point: '大切なのは部材の数より、入れる場所。',
    lesson:
      '部材をたくさん使えば強くなるとは限りません。三角形を正しい所に作れば、少ない材料でも強い建物になります。これが「構造を工夫する」ということです。ななめの部材のかわりに、四角を板や壁でふさいでも、形がくずれにくくなります（面構造）。木造の家も、筋交いや壁を正しく入れれば、強い地震に耐えられます。',
  },
  {
    id: '2-1',
    chapter: 2,
    title: '6階建てのビル',
    request: '高さ18mの6階建てを、強い地震に耐えるように建ててください。鉄骨と鉄筋コンクリートも使えます。',
    goalHeight: 18,
    budget: 200,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood', 'steel', 'concrete'],
    initial: emptyDesign,
    hint: '全部を鉄骨にすると予算オーバー。下の階ほど大きな力がかかるので、下の階だけ強い材料にしてみよう。鉄骨のほかに、安くて押す力に強い鉄筋コンクリートも候補だよ。',
    point: '強い材料は、力の大きい下の階に。上の階は軽くて安い材料に。',
    lesson:
      '建物の下の階ほど、上の階の重さと地震の力を多く受けます。強い材料（鉄骨や鉄筋コンクリート）は力の大きい所だけに使い、上の階は軽くて安い材料にすると、費用をおさえながら強い建物になります。鉄骨と鉄筋コンクリート、どちらが安く建てられたか比べてみよう。木材は弱く見えますが、軽いわりに強い材料です。また、本物のビルは筋交いだけでなく、柱と梁のつなぎ目をがっちり固めたり（ラーメン構造）、丈夫な壁（耐震壁）を入れたりして、形がくずれないようにしています。',
  },
  {
    id: '2-2',
    chapter: 2,
    title: '頭が重いビル',
    request: 'この4階建ては、下の2階が木材、上の2階が鉄筋コンクリートです。強い地震で倒れてしまいます。材料を変えて、倒れないようにしてください。',
    goalHeight: 12,
    budget: 130,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood', 'steel', 'concrete'],
    initial: () => bracedTower(['wood', 'wood', 'concrete', 'concrete']),
    hint: '部材をタップ（クリック）して選ぶと、材料を変えられます。重い鉄筋コンクリートは、上の階と下の階のどちらに使うとよいか考えよう。',
    point: '重い材料は下の階に。上が重いと、地震の力が大きくなる。',
    lesson:
      '鉄筋コンクリートは、押す力に強いコンクリートの中に、引っぱる力に強い鉄筋を入れた材料です。2つの材料が弱点をおぎない合うので、安くて強く、火にも強くなります。ただし重いので、上の階に使うと、その重さが下の階をおしつぶし、地震の力も大きくします（地震の力は「重さ × 揺れの強さ」）。重さを支える下の階に使い、上の階は軽い材料にすると、同じ材料・同じ値段でも倒れにくくなります。学校やマンションに鉄筋コンクリートが多いのは、この強さと安さ、燃えにくさのためです。',
  },
  {
    id: '2-3',
    chapter: 2,
    title: '8階建てに挑戦',
    request: '高さ24mの8階建てを、強い地震に耐えるように建ててください。',
    goalHeight: 24,
    budget: 320,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood', 'steel', 'concrete'],
    initial: emptyDesign,
    hint: '材料の使い分けに加えて、筋交いを両方向（×の形）に入れる方法もあるよ。鉄骨を増やして倒れたら、材料が切りかわる階に注目しよう。',
    point: '強さは下から上へ少しずつ変える。急に変わる所に力が集まる。',
    lesson:
      '高い建物ほど、地震のときに上の方が大きく揺れます。材料の使い分けと三角形の組み方の両方を工夫すると、限られた予算でも高い建物を建てられます。ただし、下の階だけを急に強くすると、すぐ上の階に力が集まることがあります。強さは下から上へ少しずつ変えるのがコツです。',
    // 8階建ては揺れ幅が大きくなりやすいので、星3つの基準を少しゆるめる（鉄骨を多めにすると届く）
    driftLimit: 0.03,
  },
  {
    id: 'challenge',
    chapter: 'challenge',
    title: '最高タワーチャレンジ',
    request: '予算300万円で、強い地震に耐える、できるだけ高いタワーを建ててください。高さが記録になります。',
    goalHeight: 0,
    budget: 300,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood', 'steel', 'concrete'],
    initial: emptyDesign,
    hint: 'これまでの章で見つけた工夫（三角形・材料の使い分け）を全部使ってみよう。',
    point: '本物の建物は「ぎりぎり」では建てない。余裕（星3つ）が大切。',
    lesson:
      '記録は高さですが、本物の地震は毎回揺れ方がちがいます。だから本物の建物は、こわれた所が0で揺れも小さい（星3つ）くらいの余裕をもって設計します。星3つのままで、どこまで高くできるかな？ 班のみんなの記録と比べて、工夫を説明し合ってみよう。',
  },
  {
    id: '3-1',
    chapter: 3,
    title: '重い機械をどこに置く？',
    request: 'この4階建てに、重い機械を1台置きます。強い地震に耐えられる階に置いてください。',
    goalHeight: 12,
    budget: 70,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood'],
    initial: () => bracedTower(['wood', 'wood', 'wood', 'wood']),
    hint: '「機械を置く」を選んで床をタップすると、その階に機械を置けます。高い階と低い階で試して比べよう。',
    point: '重いものは低い所に。高い所に置くと大きく振られる。',
    lesson:
      '重いものが高い所にあると、建物全体の重心（重さの中心）が高くなり、地震のときに上の方が大きく振られて倒れやすくなります。重いものはなるべく低い階に置くと、重心が下がって安定します。',
    load: { name: '機械', mass: 50 },
  },
  {
    id: '3-2',
    chapter: 3,
    title: '細長いタワー',
    request: '木材だけで、高さ21mの7階建てを、強い地震に耐えるように建ててください。',
    goalHeight: 21,
    budget: 200,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['wood'],
    initial: emptyDesign,
    hint: '幅4mの細いタワーは倒れやすいよ。柱を3本にして、幅を8mに広げてみよう。',
    point: '高さに対して幅が大切。細長いほど根元に力が集まる。',
    lesson:
      '細長い建物は、揺れると根元の柱に大きな力がかかり、倒れやすくなります。幅を広げると、同じ揺れでも根元にかかる力が小さくなり、どっしり安定します。高さに対して幅が大切です。',
  },
  {
    id: '4-1',
    chapter: 4,
    title: '小刻みな揺れの町',
    request: 'この町の地震は、小刻みに速く揺れます。この3階建ては倒れてしまうので、倒れないようにしてください。',
    goalHeight: 9,
    budget: 100,
    quake: { level: 'strong', type: 'short' },
    materials: ['wood', 'steel'],
    initial: () => bracedTower(['wood', 'wood', 'wood']),
    hint: 'この建物は、ふつうの揺れなら倒れません。1つの階だけ鉄骨に変えて、建物の揺れ方を変えてみよう。',
    point: '地震と建物の「揺れやすい速さ」が合うと、大きく揺れる（共振）。',
    lesson:
      '建物には、それぞれ揺れやすい速さ（固有周期）があります。地震の揺れの速さと建物の揺れやすい速さが合うと、揺れがどんどん大きくなります。これを「共振」といいます。材料や形を変えて揺れやすい速さをずらすと、共振を避けられます。',
  },
  {
    id: '4-2',
    chapter: 4,
    title: 'ゆったりした揺れ（長周期地震動）',
    request: '遠くの大地震で、ゆったりと大きく揺れる地震が来ます。高さ21mの7階建てを、倒れないように建ててください。',
    goalHeight: 21,
    budget: 250,
    quake: { level: 'strong', type: 'long' },
    materials: ['wood', 'steel', 'concrete'],
    initial: emptyDesign,
    hint: '下の2階だけ鉄骨では足りないよ。鉄骨を何階分にすれば共振しなくなるか、1階ずつ増やして試そう。',
    point: '高い建物ほどゆっくり揺れ、ゆったりした地震と共振しやすい。',
    lesson:
      '高い建物ほど、ゆっくり揺れやすい（固有周期が長い）ので、ゆったりした揺れ（長周期地震動）と共振しやすくなります。実際に、遠くの大地震で高層ビルが長い時間大きく揺れたことがあります。このステージでは建物を硬くして揺れやすい速さを変えました。ただし本物の高層ビルを硬くするのはむずかしいので、制震ダンパー（第6章）で揺れを吸収する対策が多く使われています。',
  },
  {
    id: '5-1',
    chapter: 5,
    title: '台風に耐える5階建て',
    request: '台風の通り道に、高さ15mの5階建てを建てます。風速30m/sの強い風に耐えるようにしてください。',
    goalHeight: 15,
    budget: 140,
    quake: { level: 'strong', type: 'mixed' },
    wind: 30,
    materials: ['wood', 'steel', 'concrete'],
    initial: () => bracedTower(['wood', 'wood', 'wood', 'wood', 'wood']),
    hint: '風は高い所ほど強く、ずっと同じ向きに押し続けます。根元の柱が引っぱられて抜けないよう、下の階を強くするか、幅を広げてみよう。',
    point: '風は高い所ほど強く、同じ向きに押し続ける。',
    lesson:
      '風の力は、高い所ほど強くなります（地面の近くは建物や木で風が弱まるため）。地震とちがって同じ向きに押し続けるので、建物全体を倒そうとする力が根元に集まります。下の階を強い材料にしたり、幅を広げたりすると、風に強くなります。',
  },
  {
    id: '6-1',
    chapter: 6,
    title: '制震ダンパーで揺れを吸収',
    request: 'この木造6階建ては、強い地震で倒れてしまいます。制震ダンパーを入れて、倒れないようにしてください。',
    goalHeight: 18,
    budget: 120,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['damper'],
    initial: () => bracedTower(['wood', 'wood', 'wood', 'wood', 'wood', 'wood']),
    hint: 'ダンパーは、四角の角から角へ、筋交いと反対向きに入れよう。下の階に入れると効きやすいよ。',
    point: '制震は「固めて耐える」ではなく「揺れを吸収する」。',
    lesson:
      '制震ダンパーは、建物が揺れて伸び縮みするときに、揺れのエネルギーを熱に変えて吸収する部材です。筋交いのように「固めて耐える」のではなく、「揺れを早くおさめる」ことで建物を守ります。実際のビルにも、油やゴムを使ったダンパーが入っています。',
  },
  {
    id: '6-2',
    chapter: 6,
    title: '免震ゴムで病院を守る',
    request: '鉄筋コンクリートの6階建ての病院です。地震のあとも使えるよう、強い地震でもこわれないようにしてください。',
    goalHeight: 18,
    budget: 205,
    quake: { level: 'strong', type: 'mixed' },
    materials: ['concrete'],
    initial: () => bracedTower(['concrete', 'concrete', 'concrete', 'concrete', 'concrete', 'concrete']),
    isolation: true,
    hint: '「免震ゴム」を入れると、建物の下にやわらかいゴムが入ります。地面が揺れても建物はゆっくりとしか動かなくなるよ。',
    point: '免震は、地面の揺れを建物に伝えにくくする。',
    lesson:
      '免震は、建物と地面の間にやわらかいゴム（免震ゴム）を入れて、地面の速い揺れを建物に伝えにくくする方法です。建物はゆっくり大きく動きますが、中は揺れが小さく、こわれにくくなります。病院や役所など、地震のあとも使いたい建物に使われています。ただし、ゆったりした揺れ（長周期地震動）とは合いやすいので注意が必要です。',
  },
];

export const CHAPTER_NAMES: Record<string, string> = {
  '0': 'はじめに',
  '1': '第1章 四角と三角',
  '2': '第2章 材料を選ぶ',
  '3': '発展 第3章 重さと重心',
  '4': '発展 第4章 揺れ方と共振',
  '5': '発展 第5章 風',
  '6': '発展 第6章 制震と免震',
  challenge: 'チャレンジ',
};

/** ステージの番号の表示（例：1-2、チャレンジ） */
export const stageLabel = (s: Stage) => (s.chapter === 'challenge' ? 'チャレンジ' : s.chapter === 0 ? 'れんしゅう' : s.id);
/** 星を集めるステージ（れんしゅうとチャレンジはのぞく） */
export const starStages = () => STAGES.filter((s) => s.chapter !== 'challenge' && s.chapter !== 0);
/** 番号つきの名前（例：1-2 3階建ての家） */
export const stageFullTitle = (s: Stage) => `${stageLabel(s)} ${s.title}`;

export function stageById(id: string): Stage | undefined {
  return STAGES.find((s) => s.id === id);
}

export function nextStage(id: string): Stage | undefined {
  const i = STAGES.findIndex((s) => s.id === id);
  return i >= 0 ? STAGES[i + 1] : undefined;
}
