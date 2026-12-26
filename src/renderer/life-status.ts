import { routinePeriod } from '../shared/life';
import type { MemberProfile, RoutinePeriod } from '../shared/types';

/** Small things anyone might be doing when the card says nothing about this part of the day. */
const EVERYDAY: Record<RoutinePeriod, string[]> = {
  morning: [
    '泡了杯热美式', '在翻今天的新闻', '伸了个大懒腰', '在给窗台的绿植浇水',
    '刚烤好一片吐司', '在列今天的待办清单', '听着晨间电台发呆', '擦了擦眼镜准备开工',
    '在窗边吹了会儿早风', '刚泡好一壶乌龙茶', '翻开昨天留下的便签', '在等咖啡机出液',
    '顺手整理了桌面线缆', '在看今天天气预报', '慢悠悠地喝着温水', '刚合上一本早读小书',
    '在笔记本第一页画了条分割线', '听着雨声或鸟鸣醒神', '在挑今天要听的歌单', '刚给键盘清了清灰',
    '在回味昨晚梦里的灵感', '把水杯续满准备待命', '在看窗外慢慢亮起来的天', '顺手归档了几个旧文件',
  ],
  afternoon: [
    '在整理桌面', '翻着旧笔记', '起来倒了杯冰水', '在窗边发了会儿呆',
    '泡了杯下午茶提神', '在随手涂鸦草图', '活动了下肩颈', '戴上耳机听纯音乐',
    '在翻看一本专业书', '顺手擦了擦屏幕', '在等阳光移过书桌', '剥了颗橘子慢慢吃',
    '在草稿纸上写写画画', '把散落的便签重新排好', '站起来眺望了一会儿远方', '在给常听的歌单加新歌',
    '刚复盘完一段思路', '在找一支顺手的笔', '喝了口冷萃咖啡', '在研究一个有趣的小问题',
    '把书架上的书摆齐了', '在等灵感自己敲门', '顺手清理了浏览器标签页', '靠在椅背上眯了一小会儿',
  ],
  evening: [
    '在整理今天的笔记', '窝在沙发上歇会儿', '看着窗外的晚霞', '戴着耳机在听歌',
    '刚泡好一杯热花茶', '在复盘今天的进度', '打开了桌上的暖光台灯', '在想晚饭吃什么好',
    '听着傍晚的风声发呆', '在翻看收藏夹里的文章', '顺手备份了今天的工作', '在慢悠悠地散步回来',
    '把明天要做的事记了下来', '在挑一部放松的纪录片', '给植物喷了点水雾', '在阳台吹了会儿晚风',
    '刚洗完一把水果', '在听一张老黑胶风格的歌单', '把桌面调成了护眼暖色调', '在随手写两句今日小结',
    '靠在窗边看路灯一盏盏亮起', '刚喝完一杯温牛奶', '在翻看之前记下的好点子', '把耳机充上电准备待命',
  ],
  night: [
    '窝着看书', '打了个哈欠', '在台灯下写点东西', '听着白噪音发呆',
    '泡了杯无咖啡因热茶', '在安静地翻旧笔记', '看着窗外零星的灯光', '在草稿本上记下睡前灵感',
    '听着轻音乐慢慢收尾', '刚伸完懒腰准备待命', '在看一段舒缓的夜景视频', '把台灯调暗了一档',
    '在慢悠悠地整理书签', '喝了口温水润润嗓子', '在想明天先从哪一步开始', '顺手把桌面收拾干净了',
    '戴着耳机听雨声白噪音', '在重温一本很喜欢的书', '刚合上笔记本歇口气', '在等夜深人静时的好点子',
    '把明天要用的资料提前摆好', '在安静地守夜待命', '看着屏幕微光发了会儿呆', '准备随时响应召唤',
  ],
};
/** The scene changes every so often, not on every render. */
export const ACTIVITY_MINUTES = 6;
/** Fresh random salt per app session so every launch starts with a different mix. */
const SESSION_SALT = Math.floor(Math.random() * 0x7fffffff);

function hash(text: string) {
  let value = 2166136261;
  for (const char of text) {
    value ^= char.codePointAt(0)!;
    value = Math.imul(value, 16777619);
  }
  // Extra avalanche mixing so similar member IDs / slots spread evenly.
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b);
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35);
  value ^= value >>> 16;
  return value >>> 0;
}

/** What an idle member is up to right now: their own routine for this part of the day, now and then one of their quirks,
 *  otherwise an everyday activity. Stable within a time slot and different between members; never touches any account. */
export function idleActivity(card: Pick<MemberProfile, 'id' | 'routine' | 'quirks'>, at: Date) {
  const period = routinePeriod(at.getHours()), slot = Math.floor(at.getTime() / (ACTIVITY_MINUTES * 60_000));
  const pick = hash(`${card.id}:${slot}:${SESSION_SALT}`), quirks = card.quirks ?? [];
  if (quirks.length && pick % 4 === 0) return { period, text: quirks[(pick >>> 2) % quirks.length], source: 'quirk' as const };
  const routine = card.routine?.[period];
  if (routine && pick % 3 === 0) return { period, text: routine, source: 'routine' as const };
  const everyday = EVERYDAY[period];
  return { period, text: everyday[(pick >>> 3) % everyday.length], source: 'everyday' as const };
}
