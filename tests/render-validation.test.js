const supertest = require('supertest');
const app = require('../src/app');
const { Container } = require('typedi');

// A card side template must carry a `fields` list (see @leosac/cardrendering json-schema `cardSide`).
describe('Render Endpoint side template validation', () => {
    const layout = { size: 'cr80', orientation: 'landscape' };

    afterAll(async () => {
        // Stop the PIXI applications, otherwise their tickers keep the process alive.
        const pool = Container.get('render').pixiPool;
        await pool.drain();
        await pool.clear();
    });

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

    it('POST /render/image renders a pdf', async () => {
        await supertest(app).post('/render/image')
            .send({ layout, format: 'pdf', template: { background: { color: '#ffffff' }, fields: [] } })
            .expect(200)
            .expect('Content-Type', /application\/pdf/)
            .expect(res => {
                expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
            });
    });

    it('POST /template/:templateId/render/image accepts a request without body', async () => {
        const { body } = await supertest(app).post('/template')
            .send({ layout, sides: { front: { background: { color: '#ffffff' }, fields: [] } } })
            .expect(200);
        await supertest(app).post(`/template/${body.id}/render/image`)
            .expect(200)
            .expect('Content-Type', /image\/png/);
    });
});
