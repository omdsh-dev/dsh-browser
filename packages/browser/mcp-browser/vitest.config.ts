import { defineConfig } from 'vitest/config'

/** Unit tests for the stdio process. No Chrome and no running DSH host. */
export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts'],
  },
})
