import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// findBy / waitFor wait 1 s by default; a big render on a slow 2-core CI runner can take longer than that
configure({ asyncUtilTimeout: process.env.CI ? 10_000 : 3_000 });
