const supertest = require('supertest');
const app = require('../src/app');

// A card side template must carry a `fields` list (see @leosac/cardrendering json-schema `cardSide`).
describe('Render Endpoint side template validation', () => {
    const layout = { size: 'cr80', orientation: 'landscape' };

    it.each([
        ['unknown properties only', { template: { foo: 'bar' } }],
        ['fields not a list', { template: { fields: 'not-a-list' } }],
        ['side template not an object', { template: 'front' }],
        ['sides without any usable side', { sides: { front: { foo: 'bar' } } }]
    ])('POST /render/image rejects %s with a generic error', async (_, body) => {
        await supertest(app).post('/render/image')
            .send({ layout, format: 'png', ...body })
            .expect(500)
            .expect(res => {
                expect(res.body).toEqual({ error: 'Internal server error' });
            });
    });

    it('POST /render/image still renders a side with an empty field list', async () => {
        await supertest(app).post('/render/image')
            .send({ layout, format: 'png', template: { background: { color: '#ffffff' }, fields: [] } })
            .expect(200)
            .expect('Content-Type', /image\/png/);
    });
});
