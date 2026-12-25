'use strict';

// Audio, image, document uploads and MCP resource envelopes carry base64 data.
const uploads = /^\/api\/v1\/console\/(?:vision\/analyze|voice\/transcribe|memory\/(?:upload|documents))\/?$/i;
module.exports = function jsonBudget(method, pathname) {
    return method === 'POST' && (uploads.test(pathname) || /^\/mcp\/?$/i.test(pathname)) ? '25mb' : '2mb';
};
