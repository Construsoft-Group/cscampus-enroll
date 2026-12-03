import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';

// Do not start the real cron timer in tests.
const schedule = jest.fn();
jest.unstable_mockModule('node-cron', () => ({
  default: { schedule }
}));

const job = jest.fn();
jest.unstable_mockModule('../src/job.js', () => ({ job }));

jest.unstable_mockModule('../src/config/moodle.js', () => ({
  extendEnrollment: jest.fn(),
  addUserToMoodleGroup: jest.fn(),
  createMoodleUser: jest.fn(),
  enrollMoodleuser: jest.fn(),
  queryMoodleUser: jest.fn(),
  isUserInCourseAnyStatus: jest.fn(),
  getCourseInfoById: jest.fn(),
  getCourseNameById: jest.fn(),
  getCourseGroups: jest.fn(),
  getHotmartGroupId: jest.fn(),
  getUserGroupNamesInCourse: jest.fn()
}));

jest.unstable_mockModule('../src/database.js', () => ({
  default: { query: jest.fn() }
}));

const request = (await import('supertest')).default;
const app = (await import('../src/app.js')).default;

describe('app start-up', () => {
  it('schedules the enrollment job every minute', async () => {
    expect(schedule).toHaveBeenCalledTimes(1);
    const [expression, task] = schedule.mock.calls[0];
    expect(expression).toBe('* * * * *');

    await task();
    expect(job).toHaveBeenCalledTimes(1);
  });
});

describe('swagger documentation', () => {
  const spec = readFileSync(new URL('../swagger.yaml', import.meta.url), 'utf8');
  const title = spec.match(/^\s+title:\s*(.+)$/m)[1].replace(/^['"]|['"]$/g, '');

  it('serves the UI', async () => {
    const res = await request(app).get('/api-docs/');
    expect(res.statusCode).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });

  it('serves the specification as JSON', async () => {
    const res = await request(app).get('/api-docs.json');
    expect(res.statusCode).toBe(200);
    expect(res.body.info.title).toBe(title);
    expect(Object.keys(res.body.paths).length).toBeGreaterThan(0);
  });

  it('serves the specification as YAML', async () => {
    const res = await request(app).get('/api-docs.yaml');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/yaml/);
    expect(res.text).toContain(title);
  });
});
