export interface SwarmMemberInfo {
  id: string;
  name: string;
  motto?: string;
}

export interface SwarmTaskAssignment {
  memberId: string;
  role: string;
  task: string;
}

const DEFAULT_ROLES: Record<string, string> = {
  gemini: '资料核对与框架梳理',
  dsh: '逻辑推演与核心分析',
  deepseek: '逻辑推演与核心分析',
  claude: '架构设计与主稿起草',
  codex: '边界检查与验证实测',
};

function defaultRoleFor(member: SwarmMemberInfo, index: number): string {
  const key = member.id.toLowerCase();
  if (DEFAULT_ROLES[key]) return DEFAULT_ROLES[key];
  const fallbacks = ['主线拆解与起草', '细节核对与补漏', '反例边界与校验', '结构整理与归纳'];
  return fallbacks[index % fallbacks.length];
}

export function buildCoordinatorPlanPrompt(
  goal: string,
  coordinator: SwarmMemberInfo,
  members: SwarmMemberInfo[],
  notebook?: string,
): string {
  const roster = members
    .map((m, idx) => `- ${m.id} (${m.name})：建议方向「${defaultRoleFor(m, idx)}」`)
    .join('\n');
  const noteBlock = notebook?.trim()
    ? `\n\n【当前项目共享笔记本】\n${notebook.trim().slice(0, 2000)}\n`
    : '';
  return [
    `你是本次多 Agent 蜂群（Swarm）的 Coordinator（${coordinator.name}）。`,
    `用户目标：${goal}`,
    noteBlock,
    `可用成员：\n${roster}`,
    `请把用户目标拆解成 2~${Math.min(4, Math.max(2, members.length))} 个互补、互不重叠的并行子任务，分别派给上述成员（仅从上面列出的 memberId 中选择，每个 memberId 最多出现一次）。`,
    `只输出一个合法 JSON 对象，不要输出任何额外解释或 Markdown 前后缀，格式如下：`,
    `{"workers":[{"memberId":"成员ID","role":"2-6字分工角色","task":"该成员需要独立完成的具体子任务与交付要求"}]}`,
  ].join('\n');
}

export function parseSwarmPlan(
  raw: string,
  members: SwarmMemberInfo[],
  goal: string,
): SwarmTaskAssignment[] {
  const byId = new Map<string, SwarmMemberInfo>();
  const byName = new Map<string, SwarmMemberInfo>();
  for (const m of members) {
    byId.set(m.id.toLowerCase(), m);
    byName.set(m.name.toLowerCase(), m);
  }

  const resolveMember = (token: string): SwarmMemberInfo | undefined => {
    const key = token.trim().toLowerCase();
    return byId.get(key) ?? byName.get(key);
  };

  const candidates: string[] = [];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) candidates.push(fence[1].trim());
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(raw.slice(firstBrace, lastBrace + 1));
  }

  for (const text of candidates) {
    try {
      const parsed = JSON.parse(text) as { workers?: Array<{ memberId?: string; member?: string; role?: string; task?: string }> };
      if (!Array.isArray(parsed?.workers)) continue;
      const seen = new Set<string>();
      const valid: SwarmTaskAssignment[] = [];
      for (const item of parsed.workers) {
        const ref = String(item?.memberId ?? item?.member ?? '').trim();
        const found = resolveMember(ref);
        const task = String(item?.task ?? '').trim();
        if (!found || !task || seen.has(found.id)) continue;
        seen.add(found.id);
        valid.push({
          memberId: found.id,
          role: String(item?.role ?? '').trim().slice(0, 24) || defaultRoleFor(found, valid.length),
          task,
        });
      }
      if (valid.length > 0) return valid.slice(0, 4);
    } catch {
      // Try next candidate
    }
  }

  // Fallback: assign complementary parallel slices across available members
  return members.slice(0, 4).map((m, idx) => {
    const role = defaultRoleFor(m, idx);
    return {
      memberId: m.id,
      role,
      task: `围绕「${goal}」，从你的专长「${role}」切入，独立给出高密度、可直接采纳的结论与关键依据。`,
    };
  });
}

export function buildWorkerPrompt(
  goal: string,
  worker: SwarmTaskAssignment & { memberName: string },
  coordinatorName: string,
  allWorkers: Array<SwarmTaskAssignment & { memberName: string }>,
  notebook?: string,
): string {
  const siblings = allWorkers
    .filter((w) => w.memberId !== worker.memberId)
    .map((w) => `- ${w.memberName}（${w.role}）：${w.task}`)
    .join('\n');
  const noteBlock = notebook?.trim()
    ? `\n【项目共享笔记本】\n${notebook.trim().slice(0, 2000)}\n`
    : '';
  return [
    `【Swarm 并行子任务】你（${worker.memberName}）正在参与由 ${coordinatorName} 协调的多 Agent 蜂群并行协作。`,
    `总目标：${goal}`,
    `你的分工角色：${worker.role}`,
    `你的专属子任务：${worker.task}`,
    siblings ? `其他并行成员负责的部分（请勿重复他们的工作）：\n${siblings}` : '',
    noteBlock,
    `请直接输出你的核心产出、关键依据与可核验结论（简洁、高信息密度，不要套话，不要返回 JSON 壳）。`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildSynthesisPrompt(
  goal: string,
  coordinatorName: string,
  outputs: Array<{ memberName: string; role: string; status: string; text: string }>,
): string {
  const reports = outputs
    .map((o) => {
      const body = o.text.trim()
        ? o.text.trim().slice(0, 4000)
        : `（本节点状态：${o.status}，未返回有效内容）`;
      return `### ${o.memberName} · ${o.role}\n${body}`;
    })
    .join('\n\n');
  return [
    `【Swarm 汇总收口】你是本次蜂群的 Coordinator（${coordinatorName}）。所有并行成员已完成各自子任务。`,
    `用户总目标：${goal}`,
    `各成员并行产出如下：\n\n${reports}`,
    `请你对以上并行结果进行交叉核对、去重整合、指出并解决分歧，直接输出一份结构清晰、可直接使用的最终收口方案（不要返回 JSON 壳，不要重复废话）。`,
  ].join('\n\n');
}
