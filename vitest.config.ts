import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          globalSetup: ['test/integration/require-stack.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          // 每套测试自己的 Ontop 最多占 20 个数据库连接，上限是 100，全部一起跑不够用。单元测试先跑完
          maxWorkers: 8,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
