import cron from 'node-cron';

describe('node-cron', () => {
  it('accepts the job schedule expression', () => {
    expect(cron.validate('* * * * *')).toBe(true);
  });

  it('creates a task that can be stopped', async () => {
    const task = cron.schedule('* * * * *', () => {});
    expect(typeof task.stop).toBe('function');
    await task.stop();
  });
});
