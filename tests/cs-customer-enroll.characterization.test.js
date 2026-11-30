// Characterization tests for the Tekla customer self-enrollment form (/cs/customer-enroll).
import { jest } from '@jest/globals';
import { readFileSync } from 'fs';
import vm from 'vm';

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
const enrollmentGroups = (await import('../src/config/courses.js')).default;

// Runs the browser script with a minimal jQuery stub and returns the options
// it appends to the course dropdown (#courseName).
function courseOptionsFromFormScript() {
  const appended = {};
  const makeEl = (selector) => {
    const el = {
      selector,
      on: () => el,
      ready: (cb) => { cb(); return el; },
      attr: (name, value) => { el[name] = value; return el; },
      text: (value) => { el.label = value; return el; },
      append: (child) => {
        (appended[selector] ??= []).push({ value: child.value, label: child.label });
        return el;
      }
    };
    return el;
  };
  const $ = (selector) => makeEl(selector);
  $.each = (obj, fn) => Object.entries(obj).forEach(([k, v]) => fn(k, v));

  const context = {
    $,
    jQuery: $,
    document: { querySelector: () => ({}), getElementById: () => ({}) },
    window: { intlTelInput: () => ({}) }
  };
  vm.runInNewContext(readFileSync('src/public/js/formcs.js', 'utf8'), context);
  return appended['#courseName'] ?? [];
}

describe('formcs.js course dropdown', () => {
  const options = courseOptionsFromFormScript();

  it('offers exactly these courses, in this order', () => {
    expect(options.map(o => o.label)).toEqual([
      'Fundamentos Tekla Structures Acero',
      'Fundamentos Tekla Structures Hormigón',
      'Detallado de Elementos Prefabricados en Tekla Structures',
      'Componentes Personalizados en Tekla Structures',
      'Editor de cuadros en Tekla Structures',
      'Gestión de la numeración de Tekla Structures',
      'Macros de Construsoft para Tekla Structures',
      'CDE | Gestión y coordinación de proyectos BIM con Trimble Connect',
      'Optimización de flujos BIM con Trimble Connect'
    ]);
  });

  it('posts the course name as the option value', () => {
    options.forEach(o => expect(o.value).toBe(o.label));
  });

  // customerEnrollmentReq looks the posted courseName up in courses.js and
  // fails when it is missing, so every offered course must exist there.
  it('only offers courses that exist in courses.js', () => {
    const known = new Set(enrollmentGroups.map(c => c.courseName));
    const missing = options.map(o => o.value).filter(name => !known.has(name));
    expect(missing).toEqual([]);
  });
});

describe('GET /cs/customer-enroll', () => {
  it('renders the form page that loads formcs.js', async () => {
    const res = await request(app).get('/cs/customer-enroll');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<script src="/js/formcs.js"></script>');
    expect(res.text).toContain('id="courseName"');
  });
});
