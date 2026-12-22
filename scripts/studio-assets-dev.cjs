'use strict';
// Local preview of /studio/assets only. It never loads server.js, so it cannot
// spend a Guesty OAuth token. ?only=id,id narrows the wall while drawing a piece.
const express = require('express');
const path = require('node:path');
const { mountStudioAssets } = require('../studio-assets');
const app = express();
mountStudioAssets(app, { dev: process.env.PROD !== '1' });
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/studio', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'studio.html')));
const port = Number(process.env.PORT || 4180);
app.listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/studio/assets`));
