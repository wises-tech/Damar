"use strict";

/**
 * Entry plugin legacy untuk tool waktu.
 *
 * Implementasi kanonik ada di `./system.time` (registry plugin memuat
 * direktori per plugin lewat `pluginLoader`). Modul ini dipertahankan
 * sebagai alias agar `require("./src/plugins")` tidak gagal karena
 * berkas lama (`BasePlugin`, `./tools/TimeTool`, `./manifest.json`)
 * sudah tidak ada.
 */

module.exports = require("./system.time");
