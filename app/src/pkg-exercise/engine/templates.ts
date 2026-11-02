/**
 * 内置计划模版 —— 「加训练计划」的第一条来路:挑一套现成的,看完再拍板。
 *
 * ## 模版和生成器是什么关系
 *
 * 生成器(胶囊屏「帮我排」)按四个参数现算;模版是**人工策展**的固定安排 ——
 * 关键动作全部显式钉死。为什么必须钉:探针(engine 的 candidates 排序)显示,
 * 槽位自动解析会挑出「下斜俯卧撑当新手推」「卷腹当有氧收尾」这类排不出手的组合 ——
 * 打分管得住「可用」,管不住「这套课给人的感觉」。模版的价值恰恰是那层手感,
 * 所以每个动作都点名,组次用 buildItem 按目标推、个别覆写。
 *
 * ## 数据从哪来
 *
 * 全部引用动作库的稳定 id(openGym catalogue 四位数字)。改库的时候这套 id
 * 有 smoke-templates 盯着:哪条没了,冒烟先红,不会静默变成缺动作的课。
 *
 * ## 为什么只做 9 套
 *
 * 模版的成本不在写这份 JSON,在筛选体验和后续保养(哪套没人挑、哪套的休息排得不合理,
 * 都要靠埋点和用户反馈养)。首批每个细分场景一套,先求「每套都拿得出手」。
 */
import { buildItem, estMinutes, findExercise, START_NOTE } from './generator';
import { buildWeek } from './propose';
import type { EquipAccess, Goal, Level, PlanDay, PlannedExercise, TrainingPlan } from './types';

/** 模版里一个动作槽:钉死的动作 + 可选的处方覆写 */
interface TplSlot {
  /** 动作模式(决定它在编辑器里归哪个「换动作」池) */
  pid: string;
  /** 动作库 id —— 模版的核心,全部点名 */
  ex: string;
  /** 覆写组数(不写就用 buildItem 按目标推的) */
  sets?: number;
  /** 覆写成计时处方(秒)。有氧收尾类动作(原地跑/跳绳)按次数记没有意义,必须写时长 */
  hold?: [number, number];
  /** 覆写组间休息(秒) */
  rest?: number;
}

interface TplDaySpec {
  key: string;
  title: string;
  focus: string;
  slots: TplSlot[];
}

export type TemplateType = 'strength' | 'cardio' | 'mix';

export interface PlanTemplate {
  id: string;
  name: string;
  /** 一句话:这套课长什么样 */
  oneLine: string;
  /** 一句话:什么人适合挑它(列表卡第二行) */
  suit: string;
  type: TemplateType;
  goal: Goal;
  level: Level;
  access: EquipAccess;
  sessionMin: number;
  days: TplDaySpec[];
}

/* ============================ 首批 9 套 ============================ */

const T: PlanTemplate[] = [
  {
    id: 'body-begin',
    name: '徒手减脂入门',
    oneLine: '两个全身日,全用最友好的动作,每次 30 分钟内',
    suit: '刚起步、在家练、一个器械都没有',
    type: 'mix', goal: 'fatloss', level: 'beginner', access: 'body', sessionMin: 30,
    days: [
      {
        key: 'a', title: '全身 A', focus: '蹲 + 推 + 拉',
        slots: [
          { pid: 'squat', ex: '2368' },            // 分腿蹲(自重)
          { pid: 'hpush', ex: '0493' },            // 上斜俯卧撑 —— 做不动标准俯卧撑的第一站
          { pid: 'hpull', ex: '2300' },            // 屈膝反向划船
          { pid: 'core', ex: '0006' },             // 交替脚跟触地卷腹
          // 有氧收尾一律排成 ≤90 秒的间歇:计时处方进阶封顶 120 秒(HOLD_PROGRESS_CAP_SEC),
          // 一上来就排「跑 10 分钟」会把「撑到就 +5 秒」那条渐进线焊死
          { pid: 'finisher', ex: '0685', sets: 4, hold: [60, 90], rest: 60 } // 原地跑 4×1-1.5 分
        ]
      },
      {
        key: 'b', title: '全身 B', focus: '髋 + 推 + 核心',
        slots: [
          { pid: 'hinge', ex: '3561' },            // 臀桥抬膝
          { pid: 'lunge', ex: '2368' },            // 分腿蹲(两侧都练到)
          { pid: 'hpush', ex: '0659' },            // 靠墙俯卧撑 —— 比 A 的更轻,交替练不重样
          { pid: 'core', ex: '0267' },             // 双手过头卷腹
          { pid: 'finisher', ex: '0685', sets: 4, hold: [60, 90], rest: 60 }
        ]
      }
    ]
  },
  {
    id: 'body-hiit',
    name: '居家有氧间歇',
    oneLine: '短间歇循环:跳绳、开合跳、登山者,一轮 20 分钟出头',
    suit: '想掉体重、时间碎、心跳上来才算数的人',
    type: 'cardio', goal: 'fatloss', level: 'beginner', access: 'body', sessionMin: 25,
    days: [
      {
        key: 'a', title: '间歇 A', focus: '全身 + 心肺',
        slots: [
          { pid: 'finisher', ex: '2612', sets: 5, hold: [60, 90], rest: 60 },   // 跳绳 5×1-1.5 分
          { pid: 'finisher', ex: '3224', sets: 4, hold: [45, 60], rest: 45 },   // 开合跳
          { pid: 'finisher', ex: '0630', sets: 4, hold: [30, 45], rest: 45 },   // 登山者
          { pid: 'core', ex: '0006' }
        ]
      },
      {
        key: 'b', title: '间歇 B', focus: '下肢爆发 + 心肺',
        slots: [
          { pid: 'finisher', ex: '0685', sets: 6, hold: [60, 90], rest: 60 },   // 原地跑
          { pid: 'finisher', ex: '3222', sets: 4, hold: [30, 45], rest: 60 },   // 半蹲跳
          { pid: 'finisher', ex: '1160', sets: 3, hold: [30, 45], rest: 75 },   // 波比跳 —— 做不动就换成开合跳
          { pid: 'core', ex: '0267' }
        ]
      }
    ]
  },
  {
    id: 'body-adv',
    name: '徒手进阶全身',
    oneLine: '标准俯卧撑、引体、悬垂举腿 —— 用自重把难度吃满',
    suit: '徒手练了一阵、俯卧撑 15 个不费劲的人',
    type: 'strength', goal: 'muscle', level: 'intermediate', access: 'body', sessionMin: 40,
    days: [
      {
        key: 'a', title: '推 + 腿', focus: '水平推 + 单腿',
        slots: [
          { pid: 'hpush', ex: '0662', sets: 4 },   // 俯卧撑
          { pid: 'hpush', ex: '0279' },            // 下斜俯卧撑(脚垫高,肩上胸)
          { pid: 'squat', ex: '2368', sets: 4 },   // 分腿蹲
          { pid: 'tri', ex: '0137' },              // 撑体臂屈伸
          { pid: 'core', ex: '0472' }              // 悬垂举腿
        ]
      },
      {
        key: 'b', title: '拉 + 髋', focus: '垂直拉 + 臀腿后侧',
        slots: [
          { pid: 'vpull', ex: '0652', sets: 4 },   // 引体向上
          { pid: 'hpull', ex: '0499', sets: 4 },   // 反向划船
          { pid: 'hinge', ex: '3193' },            // 山羊挺身
          { pid: 'calf', ex: '1373', sets: 4 },    // 自重站姿提踵
          { pid: 'core', ex: '0705', hold: [30, 45] } // 侧桥(变式2)—— 静力,按秒
        ]
      },
      {
        key: 'c', title: '全身 C', focus: '上下都照顾到',
        slots: [
          { pid: 'squat', ex: '2368', sets: 4 },
          { pid: 'hpush', ex: '0662', sets: 4 },
          { pid: 'vpull', ex: '0652', sets: 4 },
          { pid: 'hinge', ex: '3561' },
          { pid: 'core', ex: '0472' }
        ]
      }
    ]
  },
  {
    id: 'dumb-full',
    name: '哑铃全身 3 练',
    oneLine: '一对哑铃,三个全身日,推拉蹲全覆盖',
    suit: '家里有一对可调哑铃的人',
    type: 'strength', goal: 'muscle', level: 'beginner', access: 'dumbbell', sessionMin: 40,
    days: [
      {
        key: 'a', title: '全身 A', focus: '蹲 + 推 + 拉',
        slots: [
          { pid: 'squat', ex: '0413', sets: 4 },   // 哑铃深蹲
          { pid: 'hpush', ex: '0289' },            // 哑铃卧推
          { pid: 'hpull', ex: '0293' },            // 哑铃俯身划船
          { pid: 'core', ex: '0006' }
        ]
      },
      {
        key: 'b', title: '全身 B', focus: '弓步 + 肩 + 背',
        slots: [
          { pid: 'lunge', ex: '0381', sets: 4 },   // 哑铃后撤步弓步
          { pid: 'vpush', ex: '0405' },            // 哑铃坐姿肩推举
          { pid: 'hpull', ex: '0327' },            // 哑铃上斜划船
          { pid: 'tri', ex: '1740' }               // 哑铃站姿俯身单臂肱三头肌屈伸
        ]
      },
      {
        key: 'c', title: '全身 C', focus: '臀 + 胸 + 手臂',
        slots: [
          { pid: 'hinge', ex: '3561' },            // 臀桥抬膝
          { pid: 'hpush', ex: '0289' },
          { pid: 'fly', ex: '0308' },              // 哑铃飞鸟
          { pid: 'curl', ex: '0294' },             // 哑铃弯举
          { pid: 'core', ex: '0267' }
        ]
      }
    ]
  },
  {
    id: 'kb-burn',
    name: '壶铃燃脂',
    oneLine: '摆荡 + 高脚杯深蹲打主力,每次以跳绳收尾',
    suit: '有壶铃(或愿意买一只)、想练得喘的人',
    type: 'mix', goal: 'fatloss', level: 'intermediate', access: 'home', sessionMin: 35,
    days: [
      {
        key: 'a', title: '壶铃 A', focus: '摆荡 + 推',
        slots: [
          { pid: 'swing', ex: '0549', sets: 5 },   // 壶铃摆荡
          { pid: 'squat', ex: '0534' },            // 壶铃高脚杯深蹲
          { pid: 'hpush', ex: '0493' },            // 上斜俯卧撑
          { pid: 'finisher', ex: '2612', sets: 3, hold: [60, 90], rest: 60 } // 跳绳
        ]
      },
      {
        key: 'b', title: '壶铃 B', focus: '拉 + 蹲',
        slots: [
          { pid: 'hpull', ex: '0522', sets: 4 },   // 壶铃交替划船
          { pid: 'squat', ex: '0534', sets: 4 },
          { pid: 'hinge', ex: '0549', sets: 4 },   // 摆荡当髋铰链练
          { pid: 'core', ex: '0267' },
          { pid: 'finisher', ex: '0630', sets: 3, hold: [30, 45], rest: 45 } // 登山者
        ]
      },
      {
        key: 'c', title: '壶铃 C', focus: '全身循环',
        slots: [
          { pid: 'swing', ex: '0549', sets: 5 },
          { pid: 'lunge', ex: '0381' },
          { pid: 'hpush', ex: '0662', sets: 4 },   // 俯卧撑
          { pid: 'curl', ex: '0294' },
          { pid: 'finisher', ex: '3224', sets: 3, hold: [45, 60], rest: 45 } // 开合跳
        ]
      }
    ]
  },
  {
    id: 'gym-novice',
    name: '健身房入门 3 练',
    oneLine: '腿举、器械、哑铃打底 —— 头一个月不用碰杠铃自由重',
    suit: '第一次办卡、看自由重区发怵的人',
    type: 'strength', goal: 'muscle', level: 'beginner', access: 'gym', sessionMin: 45,
    days: [
      {
        key: 'a', title: '全身 A', focus: '腿 + 胸 + 背',
        slots: [
          { pid: 'squat', ex: '0739', sets: 3 },   // 倒蹬机 45° 腿举
          { pid: 'hpush', ex: '0289' },            // 哑铃卧推
          { pid: 'vpull', ex: '2330' },            // 绳索全程高位下拉
          { pid: 'core', ex: '0006' }
        ]
      },
      {
        key: 'b', title: '全身 B', focus: '髋 + 肩 + 划船',
        slots: [
          { pid: 'hinge', ex: '0085', sets: 3 },   // 杠铃罗马尼亚硬拉(轻重量学动作)
          { pid: 'vpush', ex: '0405' },            // 哑铃坐姿肩推举
          { pid: 'hpull', ex: '1350' },            // 器械坐姿划船
          { pid: 'core', ex: '0267' }
        ]
      },
      {
        key: 'c', title: '全身 C', focus: '单腿 + 推 + 拉',
        slots: [
          { pid: 'lunge', ex: '0381', sets: 3 },   // 哑铃后撤步弓步
          { pid: 'hpush', ex: '0047' },            // 杠铃上斜卧推(先空杆)
          { pid: 'hpull', ex: '0327' },            // 哑铃上斜划船
          { pid: 'tri', ex: '1740' }
        ]
      }
    ]
  },
  {
    id: 'gym-plp',
    name: '推拉腿 3 练',
    oneLine: '经典分化:一天推、一天拉、一天腿,杠铃复合动作打头',
    suit: '练过几个月、想去自由重区了的人',
    type: 'strength', goal: 'muscle', level: 'intermediate', access: 'gym', sessionMin: 60,
    days: [
      {
        key: 'push', title: '推日', focus: '胸 + 肩 + 手臂后侧',
        slots: [
          { pid: 'hpush', ex: '0025', sets: 4 },   // 杠铃卧推
          { pid: 'vpush', ex: '0091' },            // 杠铃坐姿推举
          { pid: 'hpush', ex: '0251' },            // 胸部双杠臂屈伸
          { pid: 'fly', ex: '0308' },              // 哑铃飞鸟
          { pid: 'tri', ex: '0173' }               // 绳索上斜肱三头肌屈伸
        ]
      },
      {
        key: 'pull', title: '拉日', focus: '背 + 手臂前侧',
        slots: [
          { pid: 'vpull', ex: '0652', sets: 4 },   // 引体向上
          { pid: 'hpull', ex: '0027', sets: 4 },   // 杠铃俯身划船
          { pid: 'hpull', ex: '1350' },            // 器械坐姿划船
          { pid: 'rfly', ex: '0326' },             // 哑铃上斜反向侧平举(后束)
          { pid: 'curl', ex: '0031' }              // 杠铃弯举
        ]
      },
      {
        key: 'legs', title: '腿日', focus: '下肢 + 核心',
        slots: [
          { pid: 'squat', ex: '0043', sets: 4 },   // 杠铃深蹲
          { pid: 'hinge', ex: '0085', sets: 4 },   // 杠铃罗马尼亚硬拉
          { pid: 'lunge', ex: '0054' },            // 杠铃弓步
          { pid: 'calf', ex: '1372', sets: 4 },    // 杠铃站姿提踵
          { pid: 'core', ex: '0472' }              // 悬垂举腿
        ]
      }
    ]
  },
  {
    id: 'gym-ul4',
    name: '上下肢分化 4 练',
    oneLine: '上肢两天下肢两天,每块肌肉一周两遍',
    suit: '一周能进 4 次健身房、想让每块都多练点的人',
    type: 'strength', goal: 'muscle', level: 'intermediate', access: 'gym', sessionMin: 60,
    days: [
      {
        key: 'ua', title: '上肢 A', focus: '力量为主:卧推 + 划船',
        slots: [
          { pid: 'hpush', ex: '0025', sets: 4 },
          { pid: 'hpull', ex: '0027', sets: 4 },
          { pid: 'vpush', ex: '0091' },
          { pid: 'vpull', ex: '2330' },
          { pid: 'curl', ex: '0294' }
        ]
      },
      {
        key: 'la', title: '下肢 A', focus: '深蹲日',
        slots: [
          { pid: 'squat', ex: '0043', sets: 4 },
          { pid: 'hinge', ex: '0085' },
          { pid: 'calf', ex: '1372', sets: 4 },
          { pid: 'core', ex: '0472' }
        ]
      },
      {
        key: 'ub', title: '上肢 B', focus: '细节为主:上胸 + 后束 + 手臂',
        slots: [
          { pid: 'hpush', ex: '0047', sets: 4 },   // 杠铃上斜卧推
          { pid: 'hpull', ex: '1350' },            // 器械坐姿划船
          { pid: 'vpush', ex: '0405' },            // 哑铃坐姿肩推举
          { pid: 'rfly', ex: '0326' },
          { pid: 'tri', ex: '0173' }
        ]
      },
      {
        key: 'lb', title: '下肢 B', focus: '腿举 + 单腿',
        slots: [
          { pid: 'squat', ex: '0739', sets: 4 },   // 倒蹬机
          { pid: 'lunge', ex: '0381', sets: 3 },
          { pid: 'hinge', ex: '0117' },            // 杠铃相扑硬拉
          { pid: 'calf', ex: '0400', sets: 4 },    // 哑铃坐姿单腿提踵
          { pid: 'core', ex: '0267' }
        ]
      }
    ]
  },
  {
    id: 'gym-fatloss',
    name: '健身房减脂 4 练',
    oneLine: '全身力量两天 + 器械有氧两天,力量保肌肉、有氧烧热量',
    suit: '目标明确是掉体重、也能进健身房的人',
    type: 'mix', goal: 'fatloss', level: 'beginner', access: 'gym', sessionMin: 45,
    days: [
      {
        key: 'sa', title: '力量 A', focus: '大动作 + 短休息',
        slots: [
          { pid: 'squat', ex: '0413', sets: 3 },   // 哑铃深蹲
          { pid: 'hpush', ex: '0289' },
          { pid: 'hpull', ex: '0293' },
          { pid: 'vpull', ex: '2330' },
          { pid: 'finisher', ex: '2612', sets: 3, hold: [60, 90], rest: 60 }
        ]
      },
      {
        key: 'cardio-a', title: '有氧 A', focus: '单车间歇',
        slots: [
          { pid: 'finisher', ex: '0798', sets: 6, hold: [75, 90], rest: 75 }, // 固定单车 6×75-90 秒快骑
          { pid: 'core', ex: '0006' },
          { pid: 'core', ex: '0267' }
        ]
      },
      {
        key: 'sb', title: '力量 B', focus: '髋 + 推 + 拉',
        slots: [
          { pid: 'hinge', ex: '0085', sets: 3 },
          { pid: 'lunge', ex: '0381' },
          { pid: 'vpush', ex: '0405' },
          { pid: 'hpull', ex: '1350' },
          { pid: 'finisher', ex: '0630', sets: 3, hold: [30, 45], rest: 45 }
        ]
      },
      {
        key: 'cardio-b', title: '有氧 B', focus: '椭圆机匀速 + 核心',
        slots: [
          { pid: 'finisher', ex: '2141', sets: 5, hold: [75, 90], rest: 60 },   // 椭圆机 5×75-90 秒快段
          { pid: 'core', ex: '0006' },
          { pid: 'core', ex: '0705', hold: [30, 45] }
        ]
      }
    ]
  }
];

export const TEMPLATES: readonly PlanTemplate[] = T;

/* ============================ 解析 ============================ */

/**
 * 一个槽位 → 计划项。动作不在库里(库改版、id 失效)返回 null,
 * 整槽跳过 —— 宁可这套课少一个动作,也不塞一个空壳进去。
 */
function slotToItem(t: PlanTemplate, s: TplSlot): PlannedExercise | null {
  const ex = findExercise(s.ex);
  if (!ex) return null;
  const base = buildItem(s.pid, ex, t.goal, t.level);
  return {
    ...base,
    ...(s.sets != null ? { sets: s.sets } : {}),
    ...(s.rest != null ? { restSec: s.rest } : {}),
    ...(s.hold
      ? {
          holdSec: { min: s.hold[0], max: s.hold[1] },
          // 计时项的 reps 是占位 0(见 generator.holdScheme 的口径),次数对它没有意义
          repsMin: 0,
          repsMax: 0,
          sided: undefined
        }
      : {})
  };
}

/** 模版 → 一份完整的 TrainingPlan(导入即用)。每次调用都是新对象,互不影响 */
export function templateToPlan(t: PlanTemplate): TrainingPlan {
  const days: PlanDay[] = t.days.map((d) => {
    const items = d.slots
      .map((s) => slotToItem(t, s))
      .filter((x): x is PlannedExercise => x != null);
    return {
      key: `${t.id}-${d.key}`,
      title: d.title,
      focus: d.focus,
      estMin: estMinutes(items),
      items
    };
  }).filter((d) => d.items.length > 0);
  const keys = days.map((d) => d.key);
  return {
    // 随机尾巴:连着导入两套时 Date.now() 在同一毫秒,裸时间戳会撞 id(日志按 planId 挂)
    id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    goal: t.goal,
    level: t.level,
    access: t.access,
    daysPerWeek: days.length,
    sessionMin: t.sessionMin,
    days,
    doneCount: 0,
    lastNote: `${START_NOTE}这套来自「${t.name}」,哪不顺手就改 —— 换动作、调组次都可以。`,
    schedule: { mode: 'week', week: buildWeek(keys, []), rotation: keys }
  };
}

/** 模版列表页那几行标签(不动结构,动文案只改这里) */
export function templateBadges(t: PlanTemplate): string[] {
  const type = t.type === 'strength' ? '力量' : t.type === 'cardio' ? '有氧' : '力量+有氧';
  const access = { body: '徒手', dumbbell: '哑铃', home: '居家', gym: '健身房' }[t.access];
  return [type, access, `每周 ${t.days.length} 练`, `单次约 ${t.sessionMin} 分钟`];
}
