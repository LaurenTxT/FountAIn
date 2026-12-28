import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectPdfRules } from '../src/backend/project-pdf-rules';

test('PDF guidance applies to projects without requiring a profile', () => {
  assert.equal(projectPdfRules(undefined), '');
  const rules = projectPdfRules('project');
  for (const requirement of ['上下标', '代码、文件名与填空', '逐页渲染', '修改生成模板或脚本', '未验证']) {
    assert.ok(rules.includes(requirement));
  }
});
