// uuid >= 12 is ESM only and cannot be required under Jest without transform
jest.mock('uuid', () => ({ v4: () => require('crypto').randomUUID() }));

const QueueService = require('../src/services/QueueService');

function createQueue() {
    const logger = { info: () => {}, warn: () => {}, error: () => {} };
    return new QueueService({ get: () => logger });
}

describe('QueueService', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('get returns the item only for its template', () => {
        const queue = createQueue();
        const id = queue.add('tpl1', { data: {} }, null);
        expect(queue.get('tpl1', id)).toBeDefined();
        expect(queue.get('tpl2', id)).toBeUndefined();
        expect(queue.get('tpl1', 'unknown')).toBeUndefined();
    });

    it('remove deletes only the targeted item', () => {
        const queue = createQueue();
        const id1 = queue.add('tpl', { n: 1 }, null);
        const id2 = queue.add('tpl', { n: 2 }, null);
        const id3 = queue.add('tpl', { n: 3 }, null);

        queue.remove('tpl', id2);

        expect(queue.size).toBe(2);
        expect(queue.get('tpl', id1)).toBeDefined();
        expect(queue.get('tpl', id2)).toBeUndefined();
        expect(queue.get('tpl', id3)).toBeDefined();
    });

    it('remove ignores an item of another template', () => {
        const queue = createQueue();
        const id = queue.add('tpl1', {}, null);
        queue.remove('tpl2', id);
        expect(queue.size).toBe(1);
    });

    it('scheduleRemove removes the item after the timeout', () => {
        jest.useFakeTimers();
        const queue = createQueue();
        const id = queue.add('tpl', {}, null);

        queue.scheduleRemove('tpl', id, 30000);
        expect(queue.get('tpl', id).removing).toBe(true);
        jest.advanceTimersByTime(30001);

        expect(queue.size).toBe(0);
    });

    it('scheduleRemove ignores unknown items', () => {
        const queue = createQueue();
        expect(() => queue.scheduleRemove('tpl', 'unknown', 10)).not.toThrow();
    });

    it('purgeExpired removes items never rendered after the TTL', () => {
        const queue = createQueue();
        const old = queue.add('tpl', {}, null);
        const recent = queue.add('tpl', {}, null);
        queue.get('tpl', old).created -= queue.itemTtl + 1000;

        expect(queue.purgeExpired()).toBe(1);
        expect(queue.get('tpl', old)).toBeUndefined();
        expect(queue.get('tpl', recent)).toBeDefined();
    });
});
