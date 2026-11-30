// The duplicate-request checks of the Trimble Connect (tc) and EUDE forms must
// pass form input to MySQL as query parameters, never inside the SQL text.
import { jest } from '@jest/globals';

jest.unstable_mockModule('node-cron', () => ({
  default: { schedule: jest.fn() }
}));

jest.unstable_mockModule('../src/config/moodle.js', () => ({
  queryMoodleUser: jest.fn(),
  createMoodleUser: jest.fn(),
  isUserInCourseAnyStatus: jest.fn(),
  extendEnrollment: jest.fn(),
  enrollMoodleuser: jest.fn(),
  getCourseInfoById: jest.fn(),
  getCourseNameById: jest.fn(),
  getCourseGroups: jest.fn(),
  getHotmartGroupId: jest.fn(),
  addUserToMoodleGroup: jest.fn(),
  getUserGroupNamesInCourse: jest.fn()
}));

jest.unstable_mockModule('../src/database.js', () => ({
  default: { query: jest.fn() }
}));

const request = (await import('supertest')).default;
const app = (await import('../src/app.js')).default;
const pool = (await import('../src/database.js')).default;

const email = 'x" OR "1"="1@example.com';

const cases = [
  { form: 'tc', path: '/tc', table: 'tc_request' },
  { form: 'eude', path: '/eude/form', table: 'eude_request' }
];

describe.each(cases)('POST $path duplicate check ($form)', ({ path, table }) => {
  beforeEach(() => {
    jest.clearAllMocks();
    // An existing request in the last 24 h: the handler stops after the check.
    pool.query.mockResolvedValue([{ id: 1 }]);
  });

  it('sends the e-mail as a parameter, not inside the SQL', async () => {
    await request(app)
      .post(path)
      .field('firstname', 'Test')
      .field('lastname', 'User')
      .field('company', 'Test Co')
      .field('email', email)
      .field('phone', '+34000000000')
      .field('position', 'Modeler');

    expect(pool.query).toHaveBeenCalledTimes(1);
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toBe(`SELECT * FROM ${table} WHERE submitted_at BETWEEN ? AND ? AND email = ?`);
    expect(sql).not.toContain(email);
    expect(params).toHaveLength(3);
    expect(params[2]).toBe(email);
  });
});
