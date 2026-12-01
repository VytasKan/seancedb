import { defineConfig } from 'vitest/config';
import path from 'path';

const serverNodeModules = path.resolve(__dirname, 'node_modules');

export default defineConfig({
  resolve: {
    alias: [
      // When a test file outside server/ imports a bare specifier, resolve it
      // explicitly to server/node_modules so vitest finds the right CJS copy.
      {
        find: /^express$/,
        replacement: path.join(serverNodeModules, 'express', 'index.js'),
      },
      {
        find: /^better-sqlite3$/,
        replacement: path.join(serverNodeModules, 'better-sqlite3', 'lib', 'index.js'),
      },
      {
        find: /^supertest$/,
        replacement: path.join(serverNodeModules, 'supertest', 'index.js'),
      },
      {
        find: /^cookie-parser$/,
        replacement: path.join(serverNodeModules, 'cookie-parser', 'index.js'),
      },
      {
        find: /^fast-check$/,
        replacement: path.join(serverNodeModules, 'fast-check', 'lib', 'fast-check.js'),
      },
    ],
  },
  test: {
    pool: 'forks',
    include: [
      '**/*.test.ts',
      '../tests/**/*.test.ts',
    ],
  },
});
