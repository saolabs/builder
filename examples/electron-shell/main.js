const path = require('node:path');
const { startSaolaApp } = require('@saolabs/electron');

// The built site (`sao-dist` output): examples/electron-shell/dist, or SAOLA_DIST=<path>.
startSaolaApp({ dist: path.resolve(process.env.SAOLA_DIST || path.join(__dirname, 'dist')) });
