// earcut >= 3 (required by pixi.js) is published as ESM only. Node runs it through require(esm),
// but Jest's CommonJS runtime cannot parse it: map it to the UMD bundle shipped in the same package.
module.exports = {
    moduleNameMapper: {
        '^earcut$': '<rootDir>/node_modules/earcut/dist/earcut.dev.js'
    }
};
