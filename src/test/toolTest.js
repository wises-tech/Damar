"use strict";

/**
 * Smoke test manual: jalankan tool waktu kanonik langsung.
 *
 * Jalankan: node src/test/toolTest.js
 */

const { tools } = require("../plugins/system.time");

async function run() {
    const tool = tools[0];
    const result = await tool.execute({}, {});
    console.log(tool.name, result);
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
