/** Shared across project chats, assignments and independent reviews, even without a workspace profile. */
export function projectPdfRules(projectId?: string): string {
  if (!projectId) return '';
  return [
    '[PDF 交付规范，仅在涉及制作、更新或验收 PDF 时适用，不改变当前权限与审批流程]',
    '派工写明纸张、页数、可读性与公式验收要求。制作时从可编辑源稿排版，数学表达式用 LaTeX、KaTeX/MathJax 或等效数学排版，正确处理上下标、补集横线、根式、分段及特殊符号。保留代码、文件名与填空原文，禁止全局正则替换。使用覆盖中文与数学符号的可嵌入字体。网页打印前等待公式、字体和图片加载完成。',
    '生成者交付前和复核人验收时检查最终 PDF 本身：核对页数与纸张，逐页渲染检查裁切、重叠、缺字、空图和过小字号，放大核对公式与密集表格，排查未解析的公式源码。空间不足先调整布局，不擅自删内容或改变指定页数。发现问题修改生成模板或脚本后重新导出并复查。简报实际检查范围和未解决项，无法查看成品时明确标注未验证，不能仅凭导出成功声称通过。'
  ].join('\n');
}
