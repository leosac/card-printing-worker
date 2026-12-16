const supertest = require('supertest');
const app = require('../src/app');
const { Container } = require('typedi');
const path = require('path');
const RepositoryService = require('../src/services/RepositoryService');

describe('Render Endpoint', () => {
    afterAll(async () => {
        // Stop the PIXI applications, otherwise their tickers keep the process alive.
        const pool = Container.get('render').pixiPool;
        await pool.drain();
        await pool.clear();
    });

    if (!process.env.TEMPLATE_REPOSITORY) {
        process.env.TEMPLATE_REPOSITORY = path.join(__dirname, '../repository');
    }
    const templates = RepositoryService.getTemplates(process.env.TEMPLATE_REPOSITORY);
    templates.forEach(tpl => {
        it('POST /render/image should generate a png | ' + tpl.id, async () => {
            await supertest(app).post('/render/image')
                .send({
                    ...tpl.content,
                    format: "png"
                })
                .expect(200)
                .expect(res => {
                    expect(res.type).toEqual(expect.stringContaining('image/png'));
                });
        });
    });

    // Picture values must never be fetched or opened: only base64 image data URLs are accepted.
    const pictureTemplate = (value) => ({
        layout: { size: 'cr80' },
        template: { fields: [{ type: 'picture', name: 'p', value: value, width: 80, height: 80, x: 0, y: 0 }] },
        format: 'png'
    });
    it.each([
        'a.png',
        '/etc/hostname',
        'http://127.0.0.1:9/red.png',
        'file:///etc/passwd'
    ])('POST /render/image should ignore non data URL picture value %s', async (value) => {
        await supertest(app).post('/render/image')
            .send(pictureTemplate(value))
            .expect(200)
            .expect('Content-Type', /image\/png/);
        // Give any (unwanted) asynchronous file/network loading the chance to crash the process.
        await new Promise(resolve => setTimeout(resolve, 500));
        await supertest(app).post('/render/image')
            .send(pictureTemplate('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='))
            .expect(200);
    });
});