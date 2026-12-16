const PIXI = require('@pixi/node');
const CardRenderer = require('@leosac/cardrendering').CardRenderer;
const genericPool = require("generic-pool");

class RenderService {

    app = null;
    pixiPool = null;

    constructor(container) {
        this.container = container;
        this.logger = container.get('logger');

        const poolFactory = {
            create: async function() {
                const app = new PIXI.Application();
                await app.init({
                    antialias: false, // Not supported for WebGL1 render textures: no effect on the output, only triggers warnings
                    autoDensity: true,
                    resolution: 1,
                    autoStart: false
                });
                return app;
            },
            destroy: function(app) {
                app.destroy(true, true);
            }
        };
        

        this.logger.info("Initializing PIXI.JS pool with a pool size of `"+ process.env.PIXI_APP_POOL_SIZE +"`.");
        this.pixiPool = genericPool.createPool(poolFactory, { min: process.env.PIXI_APP_POOL_SIZE, max: process.env.PIXI_APP_POOL_SIZE });
    }

    dataURItoBlob(dataURI) {
        // Decode directly: building a JS array with one number per byte of the PNG is slow and memory hungry.
        return Buffer.from(dataURI.substring(dataURI.indexOf(',') + 1), 'base64');
    }

    async generateImages(tpl, data, dpi = undefined) {
        const images = [];
        await Promise.all(Object.keys(tpl.sides).map(async side => {
            const image = await this.generateImage(tpl.layout, tpl.sides[side], data, dpi);
            images.push(image);
        }));
        return images;
    }

    async generateImage(layout, sidetpl, data, dpi = undefined) {
        this.logger.info("Generating image...");

        let originDpi = 96 * 1.373;
        if (!layout) {
            layout = {
                size: 'cr80',
                orientation: 'landscape'
            };
        }
        if (layout.dpi !== undefined) {
            originDpi = layout.dpi
        }
        const scale = (dpi !== undefined) ? (dpi / originDpi) : 1;
        const app = await this.pixiPool.acquire();
        let cr = null;
        let failed = false;
        try {
            app.start();
            app.stage.removeChildren();
            cr = new CardRenderer({
                renderer: app.renderer,
                stage: app.stage,
                grid: {
                  ruler: false,
                  scale: scale
                }
            });
            cr.data.card.border = 0;

            await cr.createCardStage(layout, sidetpl);
            if (data !== undefined) {
                await cr.setCardData(data);
            }
            cr.animateOnce();
            const container = new PIXI.Container();
            container.addChild(app.stage);
            const canvas = app.renderer.extract.canvas(container);
            const base64img = canvas.toDataURL('image/png');
            container.destroy(false);

            return this.dataURItoBlob(base64img);
        } catch (error) {
            failed = true;
            this.logger.error("Error generating image: " + error.message);
            throw error;
        } finally {
            // Always give the PIXI application back to the pool, otherwise the pool is exhausted
            // after PIXI_APP_POOL_SIZE errors and every following render waits forever.
            try {
                app.stop();
                if (cr) {
                    cr.destroy({ children: true, texture: true, baseTexture: true });
                }
            } catch (cleanupError) {
                failed = true;
                this.logger.error("Error cleaning up PIXI application: " + cleanupError.message);
            }
            if (failed) {
                // Unknown state: do not reuse it.
                this.pixiPool.destroy(app).catch(e => this.logger.error("Error destroying PIXI application: " + e.message));
            } else {
                this.pixiPool.release(app);
            }
        }
    }
}

module.exports = RenderService;